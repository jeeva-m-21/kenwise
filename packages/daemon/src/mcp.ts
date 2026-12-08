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
  type OrientDatabase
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
        text: JSON.stringify(
          {
            path: p,
            status: 'undescribed',
            hint: `No one has described this ${kind} yet. Read its code; after you change it, call report with what it is for and why it exists.`
          },
          null,
          2
        )
      }
    ]
  });

  const toolHandlers = new Map<
    string,
    (args: Record<string, unknown>) => Promise<McpToolResponse>
  >();

  // 1. Tool: get_overview
  const getOverviewHandler = async (): Promise<McpToolResponse> => {
    const rootCard = (await liveCard('')) || (await liveCard('.'));
    if (!rootCard) {
      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify({
              purpose: 'Repository overview (not yet indexed)',
              status: 'Unknown',
              conventions: []
            })
          }
        ]
      };
    }

    const payload = {
      purpose: rootCard.authored.purpose,
      role: rootCard.authored.role,
      why: rootCard.authored.why,
      oneThing: rootCard.authored.oneThing,
      conventions: rootCard.authored.conventions,
      decisions: rootCard.authored.decisions,
      keyFiles: rootCard.derived.keyFiles,
      status: rootCard.state,
      fileCount: rootCard.derived.fileCount,
      languages: rootCard.derived.languages
    };

    return {
      content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }]
    };
  };

  server.tool('get_overview', 'Returns the compact repository map (~300 tokens)', {}, async () => {
    return getOverviewHandler();
  });
  toolHandlers.set('get_overview', getOverviewHandler);

  // 2. Tool: get_folder
  const getFolderHandler = async (args: Record<string, unknown>): Promise<McpToolResponse> => {
    const folderPath = String(args.path || '').replace(/\\/g, '/').replace(/^\.?\/+/, '').replace(/\/+$/, '');
    const card = await liveCard(folderPath);

    if (!card) {
      if (pathExists(folderPath)) return notDescribed(folderPath, 'folder');
      return {
        isError: true,
        content: [{ type: 'text' as const, text: JSON.stringify({ error: `Folder card not found for: ${folderPath}` }) }]
      };
    }

    const payload = {
      path: card.path,
      level: card.level,
      status: card.state,
      version: card.version,
      purpose: card.authored.purpose,
      why: card.authored.why,
      oneThing: card.authored.oneThing,
      conventions: card.authored.conventions,
      decisions: card.authored.decisions,
      keyFiles: card.derived.keyFiles,
      surface: card.derived.surface
    };

    return {
      content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }]
    };
  };

  server.tool(
    'get_folder',
    'Returns the card for a directory with purpose, conventions, and status',
    { path: z.string().describe('Folder path relative to repository root') },
    async (args) => {
      return getFolderHandler(args as Record<string, unknown>);
    }
  );
  toolHandlers.set('get_folder', getFolderHandler);

  // 3. Tool: get_file
  const getFileHandler = async (args: Record<string, unknown>): Promise<McpToolResponse> => {
    const filePath = String(args.path || '').replace(/\\/g, '/').replace(/^\.?\/+/, '');
    const card = await liveCard(filePath);

    if (!card) {
      if (pathExists(filePath)) return notDescribed(filePath, 'file');
      return {
        isError: true,
        content: [{ type: 'text' as const, text: JSON.stringify({ error: `File card not found for: ${filePath}` }) }]
      };
    }

    return {
      content: [{ type: 'text' as const, text: JSON.stringify(card, null, 2) }]
    };
  };

  server.tool(
    'get_file',
    'Returns the card for an individual file with exports and dependencies',
    { path: z.string().describe('File path relative to repository root') },
    async (args) => {
      return getFileHandler(args as Record<string, unknown>);
    }
  );
  toolHandlers.set('get_file', getFileHandler);

  // 4. Tool: find_for_task
  const findForTaskHandler = async (args: Record<string, unknown>): Promise<McpToolResponse> => {
    const query = String(args.text || '').toLowerCase();
    const queryTokens = query.split(/\W+/).filter((t) => t.length > 2);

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
        if (searchable.includes(token)) {
          score += 1;
        }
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

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify({ matches: scored.slice(0, 5) }, null, 2)
        }
      ]
    };
  };

  server.tool(
    'find_for_task',
    'Lexical search matching cards and conventions relevant to a coding task',
    { text: z.string().describe('Task description or search terms') },
    async (args) => {
      return findForTaskHandler(args as Record<string, unknown>);
    }
  );
  toolHandlers.set('find_for_task', findForTaskHandler);

  // 5. Tool: get_conventions
  const getConventionsHandler = async (args: Record<string, unknown>): Promise<McpToolResponse> => {
    const area = String(args.area || '').replace(/\\/g, '/');
    const allCards = listCardRecords(orientDb);
    const conventionsSet = new Set<string>();

    for (const card of allCards) {
      if (!area || card.path.startsWith(area) || card.path === area || card.path === '') {
        for (const conv of card.authored.conventions) {
          conventionsSet.add(conv);
        }
      }
    }

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify({ area: area || 'global', conventions: Array.from(conventionsSet) }, null, 2)
        }
      ]
    };
  };

  server.tool(
    'get_conventions',
    'Returns conventions and architectural rules for a specific project area',
    { area: z.string().optional().describe('Area or folder prefix') },
    async (args) => {
      return getConventionsHandler(args as Record<string, unknown>);
    }
  );
  toolHandlers.set('get_conventions', getConventionsHandler);

  // 6. Tool: get_impact
  const getImpactHandler = async (args: Record<string, unknown>): Promise<McpToolResponse> => {
    const targetPath = String(args.path || '').replace(/\\/g, '/');

    const edges = orientDb.raw
      .prepare('SELECT from_path FROM import_edges WHERE to_path = ?')
      .all(targetPath) as Array<{ from_path: string }>;

    const dependents = edges.map((e) => e.from_path);

    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(
            {
              path: targetPath,
              dependents,
              impactLevel: dependents.length > 5 ? 'high' : dependents.length > 0 ? 'medium' : 'low'
            },
            null,
            2
          )
        }
      ]
    };
  };

  server.tool(
    'get_impact',
    'Evaluates reverse dependencies and blast radius for a given path',
    { path: z.string().describe('File or folder path') },
    async (args) => {
      return getImpactHandler(args as Record<string, unknown>);
    }
  );
  toolHandlers.set('get_impact', getImpactHandler);

  // Tool: get_map (the whole repository at a glance, replaces the web UI)
  const getMapHandler = async (args: Record<string, unknown>): Promise<McpToolResponse> => {
    const depth = Number(args.depth);
    const [files, cards] = await Promise.all([listRepoFiles(), liveCards()]);
    const summary = summarizeRepoMap(path.basename(path.resolve(repoRoot)), files, cards, {
      maxDepth: Number.isFinite(depth) && depth > 0 ? Math.min(depth, 6) : 3
    });
    return { content: [{ type: 'text' as const, text: JSON.stringify(summary, null, 2) }] };
  };

  server.tool(
    'get_map',
    'Map of the repository: every folder with its status (fresh, outdated, empty, undescribed) and one-line purpose, ' +
      'plus the folders that need attention. Call this first when you start work in an unfamiliar repository.',
    { depth: z.number().int().min(1).max(6).optional().describe('Folder levels to include (default 3)') },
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
          if (e.name === 'node_modules' || e.name === '.git' || e.name === '.project') continue;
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
        content: [{ type: 'text' as const, text: JSON.stringify(outcome.result, null, 2) }]
      };
    }

    // Apply updates for each accepted item. A path with no card yet gets a
    // skeleton card first, so an agent's first report is recorded, not dropped.
    for (const item of outcome.sanitizedReport.items) {
      if (item.kind === 'removed') continue;
      const itemPath = item.path.replace(/\\/g, '/').replace(/^\.?\/+/, '').replace(/\/+$/, '');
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
      content: [{ type: 'text' as const, text: JSON.stringify(outcome.result, null, 2) }]
    };
  };

  server.tool(
    'report',
    'Describe folders or files you created or changed so the developer (and future agents) understand them. ' +
      'Call after finishing a change. Each item: path (relative to repo root), kind (created|modified|removed|moved), ' +
      'purpose (<=140 chars: what it is for), why (<=200 chars: why it exists / design reason), role ' +
      '(e.g. routes, services, models, ui-components, utils, config, tests, scripts, docs, entrypoint, other). ' +
      'Paths that do not exist are rejected; the rest are recorded.',
    {
      report: z
        .object({
          agent: z.object({ name: z.string(), sessionId: z.string().optional() }),
          taskSummary: z.string().max(140).describe('One line: what you just did'),
          anchor: z.object({ commit: z.string().describe('Output of git rev-parse HEAD') }),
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
