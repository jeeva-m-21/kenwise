import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  getCardRecordByPath,
  listCardRecords,
  validateAgentReport,
  applyCardUpdate,
  createSkeletonCard,
  fingerprintPath,
  agentColorFor,
  upsertCardRecord,
  saveCardToDisk,
  PathMutex,
  AuditLogger,
  rebuildDatabaseCache,
  computeCardFreshness,
  summarizeRepoMap,
  formatAgentMap,
  initFtsIndex,
  searchTask,
  type OrientDatabase,
  normalizeReportPath,
  isDataPath
} from '@kenwise/core';
import { ReportSchema, type Report, type AuthoredData, type Card } from '@kenwise/schema';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { FileIndex, type FileEntry } from './fileIndex.js';

const execFileAsync = promisify(execFile);

export interface McpServerOptions {
  orientDb: OrientDatabase;
  repoRoot: string;
  auditLogger?: AuditLogger;
  /** Sent to the agent when it connects; clients add it to the system prompt (see buildSessionInstructions). */
  instructions?: string;
}

/**
 * Tracked and untracked (not ignored) files, from one git call. The full scanner also
 * hashes every untracked file in its own process, which made each read take seconds.
 */
async function listWorkingTreeFiles(repoRoot: string): Promise<string[]> {
  try {
    const { stdout } = await execFileAsync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: repoRoot,
      maxBuffer: 64 * 1024 * 1024
    });
    return [...new Set(stdout.split('\0').filter((f) => f !== '' && !isDataPath(f)))];
  } catch {
    return [];
  }
}

/**
 * What the agent gets before its first turn: the compact repository map (two levels)
 * and how to use the tools. Clients put MCP server instructions into the system prompt,
 * so the agent starts oriented instead of listing folders and reading files.
 */
export async function buildSessionInstructions(
  orientDb: OrientDatabase,
  repoRoot: string,
  options: { maxLines?: number; depth?: number } = {}
): Promise<string> {
  const maxLines = options.maxLines ?? 150;
  await rebuildDatabaseCache(orientDb, repoRoot);
  const cards = await computeCardFreshness(repoRoot, listCardRecords(orientDb));
  const files = await listWorkingTreeFiles(repoRoot);
  const summary = summarizeRepoMap(path.basename(path.resolve(repoRoot)), files, cards, { maxDepth: options.depth ?? 2 });
  let lines = formatAgentMap(summary).split('\n');
  if (lines.length > maxLines) {
    lines = [...lines.slice(0, maxLines), '…(map truncated; call get_map with path to see the rest)'];
  }
  return [
    'Kenwise keeps a short note on what each folder of this repository is for. The map below is from session start: ' +
      'folders with their purpose, "+N" = deeper subfolders not shown, [tags] = notes that are out of date or missing.',
    '',
    ...lines,
    '',
    'Use the map to orient before exploring. get_map with path zooms into a folder; get_folder returns folder or file notes with the files inside (pass paths to get several in one call). ' +
      'To find a specific file or symbol, search directly. After changing code, call report for each folder you created or changed.'
  ].join('\n');
}

export interface McpToolResponse {
  [key: string]: unknown;
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

export interface OrientMcpServerInstance {
  server: McpServer;
  executeTool: (
    name: string,
    args: Record<string, unknown>
  ) => Promise<McpToolResponse>;
  startStdio: () => Promise<void>;
}

export function createOrientMcpServer(options: McpServerOptions): OrientMcpServerInstance {
  const { orientDb, repoRoot, auditLogger = new AuditLogger(), instructions } = options;
  const mutex = new PathMutex();
  initFtsIndex(orientDb);

  const server = new McpServer(
    {
      name: 'kenwise',
      version: '0.1.2'
    },
    instructions ? { instructions } : undefined
  );

  /**
   * Cards can be written by another Kenwise process (each agent session runs its
   * own `kenwise mcp`), so reload them from the data folder before answering, and
   * recompute freshness against the files as they are now.
   */
  const liveCards = async (): Promise<Card[]> => {
    await rebuildDatabaseCache(orientDb, repoRoot);
    return computeCardFreshness(repoRoot, listCardRecords(orientDb));
  };
  const liveCard = async (cardPath: string): Promise<Card | null> => {
    await rebuildDatabaseCache(orientDb, repoRoot);
    const card = getCardRecordByPath(orientDb, cardPath);
    if (!card) return null;
    const [fresh] = await computeCardFreshness(repoRoot, [card]);
    return fresh ?? card;
  };
  const listRepoFiles = (): Promise<string[]> => listWorkingTreeFiles(repoRoot);
  const pathExists = (p: string): boolean => {
    const full = path.resolve(repoRoot, p);
    return (full === path.resolve(repoRoot) || full.startsWith(path.resolve(repoRoot) + path.sep)) && fs.existsSync(full);
  };

  const toolHandlers = new Map<
    string,
    (args: Record<string, unknown>) => Promise<McpToolResponse>
  >();

  // Tool: get_folder (any folder or file note)
  const compact = (o: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(
      Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0))
    );
  const fileIndex = new FileIndex(repoRoot);
  const entryLine = (e: FileEntry, relativeTo = ''): string => {
    const name = relativeTo ? e.path.slice(relativeTo.length + 1) : e.path;
    return e.exports.length ? `${name}: ${e.exports.join(', ')}` : name;
  };
  /** What is inside a path, from the code: a folder's files with their exports, or a file's exports. */
  const contentsOf = async (p: string): Promise<Record<string, unknown>> => {
    const full = path.resolve(repoRoot, p);
    if (!fs.existsSync(full)) return {};
    if (fs.statSync(full).isDirectory()) {
      const entries = fileIndex.folderFiles(await listRepoFiles(), p);
      return entries.length ? { files: entries.map((e) => entryLine(e, p)) } : {};
    }
    const { exports } = fileIndex.entry(p);
    return exports.length ? { exports } : {};
  };

  /** One folder or file: its note (or "undescribed" with a hint) plus what is inside it. */
  const folderNote = async (rawPath: string): Promise<{ found: boolean; body: Record<string, unknown> }> => {
    const notePath = normalizeReportPath(rawPath);
    const card = await liveCard(notePath);
    if (!card) {
      if (!pathExists(notePath)) return { found: false, body: { path: notePath, error: `No such folder or file: ${notePath}` } };
      const kind = fs.statSync(path.resolve(repoRoot, notePath)).isDirectory() ? 'folder' : 'file';
      return {
        found: true,
        body: {
          path: notePath,
          status: 'undescribed',
          ...(await contentsOf(notePath)),
          hint: `No one has described this ${kind} yet. Read its code; after you change it, call report with what it is for and why it exists.`
        }
      };
    }
    return {
      found: true,
      body: compact({
        path: card.path,
        level: card.level,
        status: card.state,
        purpose: card.authored.purpose,
        why: card.authored.why,
        role: card.authored.role,
        oneThing: card.authored.oneThing,
        conventions: card.authored.conventions,
        decisions: card.authored.decisions,
        keyFiles: card.derived.keyFiles,
        ...(await contentsOf(notePath))
      })
    };
  };

  const getFolderHandler = async (args: Record<string, unknown>): Promise<McpToolResponse> => {
    if (Array.isArray(args.paths) && args.paths.length > 0) {
      const notes = [];
      for (const p of args.paths.slice(0, 20)) notes.push((await folderNote(String(p))).body);
      return { content: [{ type: 'text' as const, text: JSON.stringify(notes) }] };
    }
    const { found, body } = await folderNote(String(args.path ?? ''));
    return {
      ...(found ? {} : { isError: true }),
      content: [{ type: 'text' as const, text: JSON.stringify(found ? body : { error: body.error }) }]
    };
  };

  server.tool(
    'get_folder',
    'The note for a folder or file (purpose, why, conventions, up to date or not) plus what is inside: files with their exports. ' +
      'Pass paths to get several at once.',
    {
      path: z.string().optional().describe('Path relative to the repository root'),
      paths: z.array(z.string()).max(20).optional().describe('Several paths at once (up to 20)')
    },
    async (args) => {
      return getFolderHandler(args as Record<string, unknown>);
    }
  );
  toolHandlers.set('get_folder', getFolderHandler);

  // 4. Tool: find_for_task
  const findForTaskHandler = async (args: Record<string, unknown>): Promise<McpToolResponse> => {
    const rawQuery = String(args.text || '');
    await rebuildDatabaseCache(orientDb, repoRoot);

    const fts = searchTask(orientDb, rawQuery, { limit: 5, expandOneHop: false });
    let matches = fts.matches.map((m) => ({
      path: m.card.path || '_root',
      purpose: m.card.authored.purpose,
      score: m.score,
      conventions: m.card.authored.conventions
    }));

    if (matches.length === 0) {
      const queryTokens = rawQuery.toLowerCase().split(/\W+/).filter((t) => t.length > 2);
      const allCards = listCardRecords(orientDb);
      const scored: Array<{ path: string; purpose: string; score: number; conventions: string[] }> = [];
      for (const card of allCards) {
        let score = 0;
        const searchable = [
          card.path,
          card.authored.purpose,
          card.authored.why,
          card.authored.oneThing,
          ...card.authored.conventions,
          ...card.authored.decisions.map((d) => `${d.choice} ${d.reason || ''}`)
        ]
          .join(' ')
          .toLowerCase();
        for (const token of queryTokens) {
          if (searchable.includes(token)) score += 1;
        }
        if (score > 0) {
          scored.push({
            path: card.path || '_root',
            purpose: card.authored.purpose,
            score,
            conventions: card.authored.conventions
          });
        }
      }
      scored.sort((a, b) => b.score - a.score);
      matches = scored.slice(0, 5);
    }

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify({
            matches: matches.map((m) => compact(m)),
            files: fileIndex.search(await listRepoFiles(), rawQuery, 5).map((e) => entryLine(e))
          })
        }
      ]
    };
  };

  server.tool(
    'find_for_task',
    'Find folders (by their notes) and files (by name and exported symbols) related to a task.',
    { text: z.string().describe('Task or search terms') },
    async (args) => {
      return findForTaskHandler(args as Record<string, unknown>);
    }
  );
  toolHandlers.set('find_for_task', findForTaskHandler);

  // Tool: get_map (the whole repository at a glance, replaces the web UI)
  const getMapHandler = async (args: Record<string, unknown>): Promise<McpToolResponse> => {
    const depth = Number(args.depth);
    const rootPath = normalizeReportPath(String(args.path ?? ''));
    if (rootPath && !pathExists(rootPath)) {
      return { isError: true, content: [{ type: 'text' as const, text: `No such folder: ${rootPath}` }] };
    }
    const [files, cards] = await Promise.all([listRepoFiles(), liveCards()]);
    const summary = summarizeRepoMap(path.basename(path.resolve(repoRoot)), files, cards, {
      maxDepth: Number.isFinite(depth) && depth > 0 ? Math.min(depth, 6) : rootPath ? 3 : 2,
      rootPath
    });
    return { content: [{ type: 'text' as const, text: formatAgentMap(summary) }] };
  };

  server.tool(
    'get_map',
    'Compact folder map with one-line purposes and out-of-date tags. Call first for broad orientation.',
    {
      path: z.string().optional().describe('Zoom into this folder'),
      depth: z.number().int().min(1).max(6).optional().describe('Folder levels (default 2 at root, 3 under path)')
    },
    async (args) => {
      return getMapHandler(args as Record<string, unknown>);
    }
  );
  toolHandlers.set('get_map', getMapHandler);

  // 7. Tool: report
  const reportHandler = async (args: Record<string, unknown>): Promise<McpToolResponse> => {
    const parsedReport = ReportSchema.parse(args.report as Report);

    // Known files: git's view of the repo (tracked + untracked, honouring
    // .gitignore). Fall back to a filesystem walk outside a git repository.
    const knownFiles = new Set<string>();
    try {
      await execFileAsync('git', ['rev-parse', '--git-dir'], { cwd: repoRoot });
      for (const f of await listWorkingTreeFiles(repoRoot)) knownFiles.add(f);
    } catch {
      const walkDir = (dir: string, base: string): void => {
        if (!fs.existsSync(dir)) return;
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          if (e.name === 'node_modules' || e.name === '.git' || isDataPath(e.name)) continue;
          const rel = path.join(base, e.name).replace(/\\/g, '/');
          if (e.isDirectory()) walkDir(path.join(dir, e.name), rel);
          else knownFiles.add(rel);
        }
      };
      walkDir(repoRoot, '');
    }

    const outcome = validateAgentReport(parsedReport, {
      repoRoot,
      knownFiles
    });

    if (outcome.result.acceptedItems.length === 0) {
      auditLogger.log({
        timestamp: new Date().toISOString(),
        eventType: 'validation_failure',
        agent: parsedReport.agent,
        projectPath: repoRoot,
        details: { rejectedReasons: outcome.result.rejectedItems }
      });

      return {
        isError: true,
        content: [{ type: 'text' as const, text: JSON.stringify(outcome.result) }]
      };
    }

    // Apply updates for each accepted item. A path with no card yet gets a
    // skeleton card first, so an agent's first report is recorded, not dropped.
    for (const item of outcome.sanitizedReport.items) {
      if (item.kind === 'removed') continue;
      const itemPath = normalizeReportPath(item.path);
      let existing = getCardRecordByPath(orientDb, itemPath);
      if (!existing) {
        const skeleton = createSkeletonCard({
          path: itemPath,
          level: itemPath === '' ? 'repo' : knownFiles.has(itemPath) ? 'file' : 'folder',
          commit: parsedReport.anchor.commit,
          files: knownFiles,
          agent: parsedReport.agent
        });
        upsertCardRecord(orientDb, skeleton);
        saveCardToDisk(repoRoot, skeleton);
        existing = skeleton;
      }

      const authoredUpdates: Partial<AuthoredData> = {};
      if (item.purpose !== undefined) authoredUpdates.purpose = item.purpose;
      if (item.why !== undefined) authoredUpdates.why = item.why;
      if (item.role !== undefined) authoredUpdates.role = item.role;
      if (item.decisions !== undefined) authoredUpdates.decisions = item.decisions;

      const update = await applyCardUpdate({
        orientDb,
        repoRoot,
        mutex,
        path: itemPath,
        expectedVersion: existing.version,
        authoredUpdates,
        agent: parsedReport.agent
      });

      if (update.status === 'conflict') continue;

      // The agent just described this path: anchor the card to the current
      // content so it reads Fresh until the files under it change again.
      let fingerprint: string | undefined;
      try {
        fingerprint = await fingerprintPath(repoRoot, itemPath);
      } catch {
        fingerprint = undefined;
      }
      const anchored: Card = {
        ...update.card,
        state: 'Fresh',
        meta: {
          ...update.card.meta,
          source: 'agent-reported',
          agent: {
            name: parsedReport.agent.name,
            sessionId: parsedReport.agent.sessionId,
            color: update.card.meta.agent?.color ?? agentColorFor(parsedReport.agent.name)
          },
          confidence: item.confidence ?? update.card.meta.confidence,
          anchor: { ...update.card.meta.anchor, commit: parsedReport.anchor.commit, tree: fingerprint },
          origin: { commit: parsedReport.anchor.commit, promptSummary: outcome.sanitizedReport.taskSummary }
        }
      };
      upsertCardRecord(orientDb, anchored);
      saveCardToDisk(repoRoot, anchored);
    }

    auditLogger.log({
      timestamp: new Date().toISOString(),
      eventType: 'report_ingestion',
      agent: parsedReport.agent,
      projectPath: repoRoot,
      details: { acceptedItems: outcome.result.acceptedItems }
    });

    return {
      content: [{ type: 'text' as const, text: JSON.stringify(outcome.result) }]
    };
  };

  server.tool(
    'report',
    'Record folder/file notes after changes. Item: path, kind (created|modified|removed|moved), purpose (<=140c), ' +
      'why (<=200c), role (routes|services|models|ui-components|utils|config|tests|scripts|docs|entrypoint|other). ' +
      'Nonexistent paths rejected.',
    {
      report: z
        .object({
          agent: z.object({ name: z.string(), sessionId: z.string().optional() }),
          taskSummary: z.string().max(140).describe('One-line summary'),
          anchor: z.object({ commit: z.string().describe('git rev-parse HEAD') }),
          items: z.array(z.object({ path: z.string() }).passthrough()).min(1)
        })
        .passthrough()
        .describe('Agent report')
    },
    async (args) => {
      return reportHandler(args as Record<string, unknown>);
    }
  );
  toolHandlers.set('report', reportHandler);

  const executeTool = async (name: string, args: Record<string, unknown>): Promise<McpToolResponse> => {
    const handler = toolHandlers.get(name);
    if (!handler) {
      throw new Error(`Unknown MCP tool: ${name}`);
    }
    return handler(args);
  };

  const startStdio = async (): Promise<void> => {
    const transport = new StdioServerTransport();
    await server.connect(transport);
  };

  return {
    server,
    executeTool,
    startStdio
  };
}
