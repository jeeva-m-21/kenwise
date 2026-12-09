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
  /** Folders below this one that the depth limit left out. */
  hiddenFolders?: number;
  /** Names of the files directly inside, so a folder without a note still says what it holds. */
  files?: string[];
  /** Names of the folders directly inside. */
  subfolders?: string[];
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
  /** Summarize only this folder and what is under it (default: the whole repository). */
  rootPath?: string;
}

function countFolders(node: RepoTreeNode): number {
  return (node.children ?? []).filter((c) => c.isFolder).reduce((n, c) => n + 1 + countFolders(c), 0);
}

function findNode(node: RepoTreeNode, target: string): RepoTreeNode | undefined {
  if (node.path === target) return node;
  for (const child of node.children ?? []) {
    if (child.isFolder && (target === child.path || target.startsWith(child.path + '/'))) return findNode(child, target);
  }
  return undefined;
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
  const fullTree = buildRepoTree(repoName, files, cards);
  const rootPath = (options.rootPath ?? '').replace(/^\.?\/+/, '').replace(/\/+$/, '');
  const tree = rootPath ? findNode(fullTree, rootPath) ?? { ...fullTree, path: rootPath, children: [], fileCount: 0 } : fullTree;
  const cardByPath = new Map(cards.map((c) => [c.path, c]));

  const summarize = (node: RepoTreeNode): FolderSummary => {
    const card = cardByPath.get(node.path);
    const status = statusOf(card);
    const purpose = card?.authored.purpose.trim();
    const kids = node.children ?? [];
    const files = kids.filter((c) => !c.isFolder).map((c) => c.name).sort();
    const subfolders = kids.filter((c) => c.isFolder).map((c) => c.name).sort();
    return {
      path: node.path,
      status,
      ...(purpose ? { purpose } : {}),
      fileCount: node.fileCount ?? 0,
      ...(files.length ? { files } : {}),
      ...(subfolders.length ? { subfolders } : {})
    };
  };

  const folders: FolderSummary[] = [];
  const walk = (node: RepoTreeNode, depth: number): void => {
    for (const child of node.children ?? []) {
      if (!child.isFolder) continue;
      const entry = summarize(child);
      if (depth + 1 < maxDepth) walk(child, depth + 1);
      else {
        const hidden = countFolders(child);
        if (hidden > 0) entry.hiddenFolders = hidden;
      }
      folders.push(entry);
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

const TAG: Record<FolderStatus, string> = {
  fresh: '',
  outdated: ' [out of date]',
  empty: ' [no description]',
  undescribed: ' [not described]',
  unknown: ' [cannot check]'
};

const PEEK_NAMES = 6;

/** What a folder without a note holds, from its file and folder names: "12 files: a, b, c, …". */
function peek(f: FolderSummary, showFolders: boolean): string {
  const list = (names: string[]) => names.slice(0, PEEK_NAMES).join(', ') + (names.length > PEEK_NAMES ? ', …' : '');
  const stems = [...new Set((f.files ?? []).map((n) => n.replace(/(\.(test|spec|d|types|handler))?\.[a-z]+$/i, '')))];
  const parts: string[] = [];
  if (stems.length) parts.push(`${f.files!.length} file${f.files!.length === 1 ? '' : 's'}: ${list(stems)}`);
  if (showFolders && f.subfolders?.length) parts.push(`folders: ${list(f.subfolders.map((n) => n + '/'))}`);
  return parts.length ? ` ${parts.join('; ')}` : '';
}

/**
 * Compact text map for coding agents (what get_map returns). Every folder appears
 * once, indented under its parent, with its purpose; a tag only when its note is
 * not up to date. A folder tree without any notes collapses into one line.
 */
export function formatAgentMap(summary: RepoSummary): string {
  const base = summary.root.path;
  const rel = (p: string): string => (base ? p.slice(base.length + 1) : p);
  const lines: string[] = [];
  const rootName = base ? `${base}/` : summary.name;
  lines.push(`${rootName}: ${summary.root.purpose ?? '(not described)'}${summary.root.status === 'fresh' || summary.root.status === 'undescribed' ? '' : TAG[summary.root.status]}`);

  const { counts } = summary;
  const parts = [
    counts.fresh && `${counts.fresh} up to date`,
    counts.outdated && `${counts.outdated} out of date`,
    counts.empty + counts.undescribed && `${counts.empty + counts.undescribed} not described`
  ].filter(Boolean);
  lines.push(`${counts.folders} folders: ${parts.join(', ')}`);

  const under = (p: string) => summary.folders.filter((f) => f.path.startsWith(p + '/'));
  let skipUnder: string | null = null;
  let anyHidden = false;
  for (const f of summary.folders) {
    if (skipUnder && f.path.startsWith(skipUnder + '/')) continue;
    skipUnder = null;
    const r = rel(f.path);
    const indent = '  '.repeat(r.split('/').length - 1);
    const name = `${r.split('/').pop()}/`;
    const below = under(f.path);
    const hiddenBelow = below.length + below.reduce((s, d) => s + (d.hiddenFolders ?? 0), 0) + (f.hiddenFolders ?? 0);
    if (f.status === 'undescribed' && below.every((d) => d.status === 'undescribed')) {
      lines.push(`${indent}${name} [not described${hiddenBelow ? `, ${hiddenBelow} subfolder${hiddenBelow === 1 ? '' : 's'}` : ''}]${peek(f, hiddenBelow > 0)}`);
      skipUnder = f.path;
      continue;
    }
    if (!base && !r.includes('/') && r.startsWith('.') && hiddenBelow > 0 && below.every((d) => d.status !== 'outdated')) {
      anyHidden = true;
      lines.push(`${indent}${name}${f.purpose ? `  ${f.purpose}` : ''}${TAG[f.status]} +${hiddenBelow}`);
      skipUnder = f.path;
      continue;
    }
    const hidden = f.hiddenFolders ? ` +${f.hiddenFolders}` : '';
    if (hidden) anyHidden = true;
    const look = f.status === 'undescribed' || f.status === 'empty' ? peek(f, false) : '';
    lines.push(`${indent}${name}${f.purpose ? `  ${f.purpose}` : ''}${TAG[f.status]}${look}${hidden}`);
  }

  const attention = summary.needsAttention.filter((f) => f.status !== 'undescribed');
  if (attention.length > 0) {
    const shown = attention.slice(0, 8).map((f) => `${f.path}/ (${LABEL[f.status]})`);
    lines.push(`Needs a look: ${shown.join(', ')}${attention.length > 8 ? `, and ${attention.length - 8} more` : ''}`);
  }
  if (anyHidden) lines.push('+N: deeper subfolders not shown; call get_map with path (and depth) to see them.');
  return lines.join('\n');
}
