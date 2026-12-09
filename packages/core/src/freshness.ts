import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import crypto from 'node:crypto';
import type { Card } from '@kenwise/schema';
import { classifyNoisePath } from './scanner.js';
import { isDataPath } from './dataDir.js';

const execFileAsync = promisify(execFile);

async function git(repoRoot: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd: repoRoot, maxBuffer: 20 * 1024 * 1024 });
  return stdout;
}

async function listFiles(repoRoot: string, pathspec: string): Promise<string[]> {
  const listed = await git(repoRoot, ['ls-files', '--cached', '--others', '--exclude-standard', '--', pathspec]);
  return [...new Set(listed.split('\n').map((f) => f.trim()))]
    .filter((f) => f !== '' && !isDataPath(f) && !classifyNoisePath(f))
    .sort();
}

/** Git blob hash of each file in the working tree, in one git process ('deleted' if a file vanished). */
async function hashFiles(repoRoot: string, files: string[]): Promise<string[]> {
  if (files.length === 0) return [];
  const blobs = await new Promise<string>((resolve, reject) => {
    const child = execFile('git', ['hash-object', '--stdin-paths'], { cwd: repoRoot, maxBuffer: 64 * 1024 * 1024 }, (err, stdout) =>
      err ? reject(err) : resolve(stdout)
    );
    child.stdin?.end(files.join('\n') + '\n');
  }).catch(async () => {
    // A listed file vanished (deleted but still indexed): hash one by one.
    const out: string[] = [];
    for (const f of files) {
      try {
        out.push((await git(repoRoot, ['hash-object', '--', f])).trim());
      } catch {
        out.push('deleted');
      }
    }
    return out.join('\n');
  });
  const list = blobs.trim().split('\n');
  return files.map((_, i) => list[i] ?? '');
}

function digest(files: string[], blobs: string[]): string {
  const hash = crypto.createHash('sha256');
  files.forEach((f, i) => hash.update(`${f} ${blobs[i] ?? ''}\n`));
  return hash.digest('hex');
}

/**
 * Content fingerprint of every non-noise file under a path, taken from the
 * working tree (tracked and untracked, honouring .gitignore). Unlike a commit
 * anchor it does not change when the same content is later committed.
 */
export async function fingerprintPath(repoRoot: string, cardPath: string): Promise<string> {
  const files = await listFiles(repoRoot, cardPath === '' ? '.' : cardPath);
  return digest(files, await hashFiles(repoRoot, files));
}

/**
 * Same fingerprints as fingerprintPath, for many paths at once: the working tree
 * is listed and hashed a single time instead of once per path.
 */
export async function fingerprintPaths(repoRoot: string, cardPaths: string[]): Promise<Map<string, string>> {
  const all = await listFiles(repoRoot, '.');
  const blobs = await hashFiles(repoRoot, all);
  const blobOf = new Map(all.map((f, i) => [f, blobs[i] ?? '']));
  const result = new Map<string, string>();
  for (const p of new Set(cardPaths)) {
    const files = p === '' ? all : all.filter((f) => f === p || f.startsWith(p + '/'));
    result.set(p, digest(files, files.map((f) => blobOf.get(f) ?? '')));
  }
  return result;
}

/**
 * Recomputes each card's state. Cards with a content fingerprint
 * (`anchor.tree`) are `Fresh` while the files under their path still match it.
 * Otherwise a card is `Outdated` when any file under its path changed (committed, uncommitted, or newly added) since the
 * commit the card was written against, `Fresh` when nothing changed, and
 * `Unknown` when its anchor commit is not in this repository's history.
 */
export async function computeCardFreshness(repoRoot: string, cards: Card[]): Promise<Card[]> {
  const knownCommits = new Map<string, boolean>();
  const commitExists = async (commit: string): Promise<boolean> => {
    const cached = knownCommits.get(commit);
    if (cached !== undefined) return cached;
    let ok = false;
    try {
      await git(repoRoot, ['cat-file', '-e', `${commit}^{commit}`]);
      ok = true;
    } catch {
      ok = false;
    }
    knownCommits.set(commit, ok);
    return ok;
  };

  const anchored = cards.filter((c) => c.meta.anchor.tree).map((c) => c.path);
  let fingerprints: Map<string, string> | null = null;
  if (anchored.length > 0) {
    try {
      // One note: fingerprint just its path. Many: list and hash the repository once.
      fingerprints =
        anchored.length === 1
          ? new Map([[anchored[0]!, await fingerprintPath(repoRoot, anchored[0]!)]])
          : await fingerprintPaths(repoRoot, anchored);
    } catch {
      fingerprints = null;
    }
  }

  return Promise.all(
    cards.map(async (card): Promise<Card> => {
      if (card.meta.anchor.tree) {
        const current = fingerprints?.get(card.path);
        if (current === undefined) return { ...card, state: 'Unknown' };
        return { ...card, state: current === card.meta.anchor.tree ? 'Fresh' : 'Outdated' };
      }
      const commit = card.meta.anchor.commit;
      if (!(await commitExists(commit))) return { ...card, state: 'Unknown' };
      const pathspec = card.path === '' ? '.' : card.path;
      try {
        const [changed, untracked] = await Promise.all([
          git(repoRoot, ['diff', '--name-only', commit, '--', pathspec]),
          git(repoRoot, ['ls-files', '--others', '--exclude-standard', '--', pathspec])
        ]);
        const isChanged = changed
          .split('\n')
          .concat(untracked.split('\n'))
          .some((f) => f.trim() !== '' && !isDataPath(f.trim()));
        return { ...card, state: isChanged ? 'Outdated' : 'Fresh' };
      } catch {
        return { ...card, state: 'Unknown' };
      }
    })
  );
}
