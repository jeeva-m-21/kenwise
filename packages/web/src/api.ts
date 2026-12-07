import type { Card, StalenessState } from '@orient/schema';

/** Mirrors `RepoTreeNode` served by the daemon's /api/tree. */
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

export interface RepoTree extends RepoTreeNode {
  commit: string;
  branch: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

function sessionToken(): string {
  return document.querySelector<HTMLMetaElement>('meta[name="orient-token"]')?.content ?? '';
}

async function get<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${sessionToken()}` } });
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      message = ((await res.json()) as { error?: string }).error ?? message;
    } catch {
      // Not JSON
    }
    throw new ApiError(message, res.status);
  }
  return (await res.json()) as T;
}

export const api = {
  hasToken: (): boolean => sessionToken() !== '',
  health: (): Promise<{ repoRoot: string; port: number }> => get('/api/health'),
  tree: (): Promise<RepoTree> => get<RepoTree>('/api/tree'),
  cards: (): Promise<Card[]> => get<Card[]>('/api/cards'),
  /** Resolves to null when the path has no card yet. */
  card: async (path: string): Promise<Card | null> => {
    try {
      return await get<Card>(`/api/card?path=${encodeURIComponent(path)}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  },
  code: (path: string): Promise<{ path: string; content: string }> =>
    get(`/api/code?path=${encodeURIComponent(path)}`),
  /** Server-sent events; the token travels as a query parameter because EventSource cannot set headers. */
  events: (): EventSource => new EventSource(`/events?token=${encodeURIComponent(sessionToken())}`)
};

/** Depth-first list of folder nodes, excluding the root. */
export function listFolders(root: RepoTreeNode): RepoTreeNode[] {
  const out: RepoTreeNode[] = [];
  const walk = (n: RepoTreeNode): void => {
    for (const c of n.children ?? []) {
      if (c.isFolder) {
        out.push(c);
        walk(c);
      }
    }
  };
  walk(root);
  return out;
}

export function findNode(root: RepoTreeNode, path: string): RepoTreeNode | undefined {
  if (root.path === path) return root;
  for (const c of root.children ?? []) {
    if (path === c.path || path.startsWith(c.path + '/')) {
      const hit = findNode(c, path);
      if (hit) return hit;
    }
  }
  return undefined;
}

const AGENT_PALETTE = ['var(--agent-coral)', 'var(--agent-green)', 'var(--agent-violet)', 'var(--agent-amber)', 'var(--agent-cyan)', 'var(--agent-magenta)'];

export function agentColor(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AGENT_PALETTE[h % AGENT_PALETTE.length] ?? 'var(--agent-coral)';
}

/** A card the agent has not yet described in words. */
export function isUndescribed(card: Card): boolean {
  return !card.authored.purpose && !card.authored.why && !card.authored.oneThing;
}
