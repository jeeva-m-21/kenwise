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
  scanGitRepository,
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

export interface McpServerOptions {
  orientDb: OrientDatabase;
  repoRoot: string;
  auditLogger?: AuditLogger;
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
  const { orientDb, repoRoot, auditLogger = new AuditLogger() } = options;
  const mutex = new PathMutex();
  initFtsIndex(orientDb);

  const server = new McpServer({
    name: 'kenwise',
    version: '0.1.0'
  });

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
  const listRepoFiles = async (): Promise<string[]> => {
    try {
      return [...(await scanGitRepository(repoRoot)).files.keys()];
    } catch {
      return [];
    }
  };
  const pathExists = (p: string): boolean => {
    const full = path.resolve(repoRoot, p);
    return (full === path.resolve(repoRoot) || full.startsWith(path.resolve(repoRoot) + path.sep)) && fs.existsSync(full);
  };
  const notDescribed = (p: string, kind: 'folder' | 'file'): McpToolResponse => ({
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify({
          path: p,
          status: 'undescribed',
          hint: `No one has described this ${kind} yet. Read its code; after you change it, call report with what it is for and why it exists.`
        })
      }
    ]
  });

  const toolHandlers = new Map<
    string,
    (args: Record<string, unknown>) => Promise<McpToolResponse>
  >();

  // Tool: get_folder (any folder or file note)
  const compact = (o: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(
      Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0))
    );
  const getFolderHandler = async (args: Record<string, unknown>): Promise<McpToolResponse> => {
    const notePath = String(args.path || '').replace(/\\/g, '/').replace(/^\.?\/+/, '').replace(/\/+$/, '');
    const card = await liveCard(notePath);

    if (!card) {
      if (pathExists(notePath)) return notDescribed(notePath, fs.statSync(path.resolve(repoRoot, notePath)).isDirectory() ? 'folder' : 'file');
      return {
        isError: true,
        content: [{ type: 'text' as const, text: JSON.stringify({ error: `No such folder or file: ${notePath}` }) }]
      };
    }

    const payload = compact({
      path: card.path,
      level: card.level,
      status: card.state,
      purpose: card.authored.purpose,
      why: card.authored.why,
      role: card.authored.role,
      oneThing: card.authored.oneThing,
      conventions: card.authored.conventions,
      decisions: card.authored.decisions,
      keyFiles: card.derived.keyFiles
    });

    return { content: [{ type: 'text' as const, text: JSON.stringify(payload) }] };
  };

  server.tool(
    'get_folder',
    'The note for one folder or file: purpose, why, conventions, and whether it is up to date.',
    { path: z.string().describe('Path relative to the repository root') },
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
          text: JSON.stringify({ matches: matches.map((m) => compact(m)) })
        }
      ]
    };
  };

  server.tool(
    'find_for_task',
    'Find folders whose notes match a task.',
    { text: z.string().describe('Task or search terms') },
    async (args) => {
      return findForTaskHandler(args as Record<string, unknown>);
    }
  );
  toolHandlers.set('find_for_task', findForTaskHandler);

  // Tool: get_map (the whole repository at a glance, replaces the web UI)
  const getMapHandler = async (args: Record<string, unknown>): Promise<McpToolResponse> => {
    const depth = Number(args.depth);
    const rootPath = String(args.path || '').replace(/\\/g, '/').replace(/^\.?\/+/, '').replace(/\/+$/, '');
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
      const scan = await scanGitRepository(repoRoot);
      for (const f of scan.files.keys()) knownFiles.add(f);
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
