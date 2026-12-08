import type { Card } from '@kenwise/schema';
import { buildRepoTree, type RepoTreeNode } from './repoMap.js';

/**
 * fresh: described and the code has not changed since.
 * outdated: described, but the code under it changed afterwards.
 * empty: a card exists but nobody wrote what the folder is for.
 * undescribed: no card at all.
 * unknown: described, but the card's anchor could not be checked.
 */
export type FolderStatus = 'fresh' | 'outdated' | 'empty' | 'undescribed' | 'unknown';

export interface FolderSummary {
  path: string;
  status: FolderStatus;
  purpose?: string;
  fileCount: number;
}

export interface RepoSummary {
  name: string;
  root: FolderSummary;
  folders: FolderSummary[];
  needsAttention: FolderSummary[];
  counts: { folders: number; fresh: number; outdated: number; empty: number; undescribed: number };
}

export interface SummaryOptions {
  /** How many folder levels below the root to include (default 3). */
  maxDepth?: number;
}

function statusOf(card: Card | undefined): FolderStatus {
  if (!card) return 'undescribed';
  if (card.authored.purpose.trim() === '') return 'empty';
  if (card.state === 'Outdated') return 'outdated';
  if (card.state === 'Fresh') return 'fresh';
  return 'unknown';
}

const ATTENTION_ORDER: FolderStatus[] = ['outdated', 'unknown', 'empty', 'undescribed'];

/**
 * Summarizes the repository's folders and the state of their cards. Cards are
 * expected to already carry live freshness (see computeCardFreshness).
 */
export function summarizeRepoMap(
  repoName: string,
  files: Iterable<string>,
  cards: Card[],
  options: SummaryOptions = {}
): RepoSummary {
  const maxDepth = options.maxDepth ?? 3;
  const tree = buildRepoTree(repoName, files, cards);
  const cardByPath = new Map(cards.map((c) => [c.path, c]));

  const summarize = (node: RepoTreeNode): FolderSummary => {
    const card = cardByPath.get(node.path);
    const status = statusOf(card);
    const purpose = card?.authored.purpose.trim();
    return { path: node.path, status, ...(purpose ? { purpose } : {}), fileCount: node.fileCount ?? 0 };
  };

  const folders: FolderSummary[] = [];
  const walk = (node: RepoTreeNode, depth: number): void => {
    for (const child of node.children ?? []) {
      if (!child.isFolder) continue;
      folders.push(summarize(child));
      if (depth + 1 < maxDepth) walk(child, depth + 1);
    }
  };
  walk(tree, 0);
  folders.sort((a, b) => a.path.localeCompare(b.path));

  const needsAttention = ATTENTION_ORDER.flatMap((s) => folders.filter((f) => f.status === s));
  const count = (s: FolderStatus): number => folders.filter((f) => f.status === s).length;

  return {
    name: repoName,
    root: summarize(tree),
    folders,
    needsAttention,
    counts: {
      folders: folders.length,
      fresh: count('fresh'),
      outdated: count('outdated'),
      empty: count('empty'),
      undescribed: count('undescribed')
    }
  };
}

const LABEL: Record<FolderStatus, string> = {
  fresh: 'up to date',
  outdated: 'out of date',
  empty: 'no description',
  undescribed: 'not described',
  unknown: 'cannot check'
};

/** Plain-text report for `kenwise status`. */
export function formatRepoSummary(summary: RepoSummary): string {
  const lines: string[] = [];
  const { counts } = summary;
  lines.push(`${summary.name}: ${summary.root.purpose ?? '(the repository itself is not described)'}`);
  lines.push(
    `${counts.folders} folders · ${counts.fresh} up to date · ${counts.outdated} out of date · ` +
      `${counts.empty + counts.undescribed} not described`
  );
  lines.push('');
  const width = Math.min(48, Math.max(8, ...summary.folders.map((f) => f.path.length)));
  for (const f of summary.folders) {
    const depth = f.path.split('/').length - 1;
    const label = `${'  '.repeat(depth)}${f.path.split('/').pop()}/`;
    const detail = f.purpose ? `  ${f.purpose}` : '';
    lines.push(`${label.padEnd(width + 2)}  ${LABEL[f.status].padEnd(13)}${detail}`);
  }
  if (summary.needsAttention.length > 0) {
    lines.push('');
    lines.push('Needs a look:');
    for (const f of summary.needsAttention.slice(0, 15)) {
      lines.push(`  ${f.path}/ (${LABEL[f.status]})`);
    }
    if (summary.needsAttention.length > 15) lines.push(`  …and ${summary.needsAttention.length - 15} more`);
  }
  return lines.join('\n');
}
