import path from 'node:path';
import crypto from 'node:crypto';
import { CardSchema, type Card, type CardLevel, type StalenessState } from '@kenwise/schema';
import { classifyNoisePath } from './scanner.js';
import { isDataPath } from './dataDir.js';

/** A node of the real repository tree served to the web UI. */
export interface RepoTreeNode {
  id: string;
  name: string;
  path: string;
  isFolder: boolean;
  fileCount?: number;
  role?: string;
  status?: StalenessState;
  hasCard?: boolean;
  agentName?: string;
  noiseCount?: number;
  children?: RepoTreeNode[];
}

const LANGUAGE_BY_EXT: Record<string, string> = {
  '.ts': 'TypeScript',
  '.tsx': 'TypeScript',
  '.mts': 'TypeScript',
  '.cts': 'TypeScript',
  '.js': 'JavaScript',
  '.jsx': 'JavaScript',
  '.mjs': 'JavaScript',
  '.cjs': 'JavaScript',
  '.py': 'Python',
  '.go': 'Go',
  '.rs': 'Rust',
  '.java': 'Java',
  '.kt': 'Kotlin',
  '.rb': 'Ruby',
  '.php': 'PHP',
  '.cs': 'C#',
  '.swift': 'Swift',
  '.dart': 'Dart',
  '.c': 'C',
  '.h': 'C',
  '.cpp': 'C++',
  '.hpp': 'C++',
  '.css': 'CSS',
  '.scss': 'CSS',
  '.html': 'HTML',
  '.sql': 'SQL',
  '.sh': 'Shell'
};

const AGENT_COLORS = [
  'var(--agent-coral)',
  'var(--agent-green)',
  'var(--agent-violet)',
  'var(--agent-amber)',
  'var(--agent-cyan)',
  'var(--agent-magenta)'
];

const TEST_FILE = /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.[a-z]+$|_test\.(py|go)$|(^|\/)test_[^/]+\.py$/i;

export function isTestFile(filePath: string): boolean {
  return TEST_FILE.test(filePath);
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.?\/+/, '').replace(/\/+$/, '');
}

function isUnder(filePath: string, folder: string): boolean {
  return folder === '' || filePath === folder || filePath.startsWith(folder + '/');
}

/** Detects languages present in a set of files, most common first. */
export function detectLanguages(files: Iterable<string>): string[] {
  const counts = new Map<string, number>();
  for (const f of files) {
    const lang = LANGUAGE_BY_EXT[path.extname(f).toLowerCase()];
    if (lang) counts.set(lang, (counts.get(lang) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([lang]) => lang);
}

export function agentColorFor(name: string): string {
  const h = crypto.createHash('sha256').update(name).digest();
  return AGENT_COLORS[(h[0] ?? 0) % AGENT_COLORS.length] ?? 'var(--agent-coral)';
}

/**
 * Builds a nested folder/file tree from a flat file list, excluding noise
 * (dependencies, build output, caches, lockfiles) and attaching card state.
 * Folders and files without a card are marked `Unknown`.
 */
export function buildRepoTree(repoName: string, files: Iterable<string>, cards: Card[]): RepoTreeNode {
  const cardByPath = new Map(cards.map((c) => [normalizePath(c.path), c]));
  const root: RepoTreeNode = { id: '', name: repoName, path: '', isFolder: true, children: [], fileCount: 0, noiseCount: 0 };
  const folders = new Map<string, RepoTreeNode>([['', root]]);

  for (const raw of files) {
    const filePath = normalizePath(raw);
    // Kenwise's own data folder is not part of the project being mapped.
    if (!filePath || isDataPath(filePath)) continue;
    if (classifyNoisePath(filePath)) {
      root.noiseCount! += 1;
      continue;
    }
    const parts = filePath.split('/');
    let parent = root;
    parent.fileCount! += 1;
    for (let i = 0; i < parts.length - 1; i++) {
      const folderPath = parts.slice(0, i + 1).join('/');
      let folder = folders.get(folderPath);
      if (!folder) {
        folder = { id: folderPath, name: parts[i] ?? folderPath, path: folderPath, isFolder: true, children: [], fileCount: 0 };
        folders.set(folderPath, folder);
        parent.children!.push(folder);
      }
      folder.fileCount! += 1;
      parent = folder;
    }
    parent.children!.push({ id: filePath, name: parts[parts.length - 1] ?? filePath, path: filePath, isFolder: false });
  }

  const decorate = (node: RepoTreeNode): void => {
    const card = cardByPath.get(node.path);
    node.hasCard = Boolean(card);
    node.status = card ? card.state : 'Unknown';
    if (card) {
      node.role = card.authored.role;
      if (card.meta.agent) node.agentName = card.meta.agent.name;
    }
    if (node.children) {
      node.children.sort((a, b) =>
        a.isFolder === b.isFolder ? a.name.localeCompare(b.name) : a.isFolder ? -1 : 1
      );
      node.children.forEach(decorate);
    }
  };
  decorate(root);
  return root;
}

export interface SkeletonCardOptions {
  path: string;
  level: CardLevel;
  commit: string;
  files: Iterable<string>;
  agent?: { name: string; sessionId?: string };
}

/**
 * Creates a minimal, schema-valid card for a path that has no card yet,
 * so that a first agent report can be recorded instead of discarded.
 */
export function createSkeletonCard(options: SkeletonCardOptions): Card {
  const cardPath = normalizePath(options.path);
  const covered = [...options.files]
    .map(normalizePath)
    .filter((f) => !classifyNoisePath(f) && isUnder(f, cardPath));
  const now = new Date().toISOString();
  const testPaths = covered.filter(isTestFile);
  return CardSchema.parse({
    id: `orient:${cardPath || '_root'}`,
    level: options.level,
    path: cardPath,
    version: 1,
    state: 'Unknown',
    derived: {
      fileCount: covered.length,
      loc: 0,
      languages: detectLanguages(covered),
      keyFiles: [],
      dependsOn: [],
      usedBy: [],
      surface: { routes: [], exports: [], envVars: [], tables: [], ports: [] },
      tests: { present: testPaths.length > 0, paths: testPaths.slice(0, 20) },
      health: { lastChanged: now, todoCount: 0, hasTests: testPaths.length > 0 }
    },
    authored: {
      purpose: '',
      role: 'other',
      why: '',
      oneThing: '',
      conventions: [],
      doNot: [],
      decisions: []
    },
    meta: {
      source: options.agent ? 'agent-reported' : 'generated',
      agent: options.agent
        ? { name: options.agent.name, sessionId: options.agent.sessionId, color: agentColorFor(options.agent.name) }
        : undefined,
      confidence: options.agent ? 'medium' : 'low',
      evidence: [],
      anchor: { commit: options.commit },
      pinned: false,
      createdAt: now,
      updatedAt: now
    }
  });
}

/** Each repository gets its own cache database so card paths never collide across repos. */
export function getRepoDatabasePath(configDir: string, repoRoot: string): string {
  const resolved = path.resolve(repoRoot);
  const key = crypto.createHash('sha256').update(resolved).digest('hex').slice(0, 16);
  return path.join(configDir, 'repos', `${path.basename(resolved) || 'root'}-${key}`, 'kenwise.db');
}
