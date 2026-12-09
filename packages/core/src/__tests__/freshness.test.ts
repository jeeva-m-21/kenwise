import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync } from 'node:child_process';
import { createSkeletonCard } from '../repoMap.js';
import { computeCardFreshness, fingerprintPath, fingerprintPaths } from '../freshness.js';

describe('Card freshness from git changes since the card anchor', () => {
  let repo: string;
  let head: string;
  const git = (cmd: string) => execSync(`git -c user.name=t -c user.email=t@t ${cmd}`, { cwd: repo }).toString().trim();

  beforeEach(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'orient-fresh-'));
    fs.mkdirSync(path.join(repo, 'src', 'auth'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'src', 'billing'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'auth', 'jwt.ts'), 'a\n');
    fs.writeFileSync(path.join(repo, 'src', 'billing', 'stripe.ts'), 'b\n');
    execSync('git init -q -b main', { cwd: repo });
    git('add .');
    git('commit -qm init');
    head = git('rev-parse HEAD');
  });

  afterEach(() => fs.rmSync(repo, { recursive: true, force: true }));

  const card = (p: string, commit = head) =>
    ({ ...createSkeletonCard({ path: p, level: 'folder', commit, files: [] }), state: 'Fresh' as const });

  it('keeps cards Fresh when nothing under their path changed', async () => {
    const [auth] = await computeCardFreshness(repo, [card('src/auth')]);
    expect(auth!.state).toBe('Fresh');
  });

  it('marks a card Outdated when a committed change touches its path', async () => {
    fs.writeFileSync(path.join(repo, 'src', 'auth', 'jwt.ts'), 'changed\n');
    git('commit -qam change');
    const [auth, billing] = await computeCardFreshness(repo, [card('src/auth'), card('src/billing')]);
    expect(auth!.state).toBe('Outdated');
    expect(billing!.state).toBe('Fresh');
  });

  it('marks a card Outdated for uncommitted edits too', async () => {
    fs.writeFileSync(path.join(repo, 'src', 'billing', 'stripe.ts'), 'wip\n');
    const [billing] = await computeCardFreshness(repo, [card('src/billing')]);
    expect(billing!.state).toBe('Outdated');
  });

  it('marks a card Unknown when its anchor commit is not in history', async () => {
    const [auth] = await computeCardFreshness(repo, [card('src/auth', 'deadbeef'.repeat(5))]);
    expect(auth!.state).toBe('Unknown');
  });

  it('stays Fresh when the agent reports before the user commits (content fingerprint)', async () => {
    fs.writeFileSync(path.join(repo, 'src', 'auth', 'jwt.ts'), 'agent edit\n');
    fs.writeFileSync(path.join(repo, 'src', 'auth', 'new.ts'), 'new file\n');
    const reported = card('src/auth');
    reported.meta.anchor.tree = await fingerprintPath(repo, 'src/auth');

    git('add .');
    git('commit -qm "agent work"');
    const [afterCommit] = await computeCardFreshness(repo, [reported]);
    expect(afterCommit!.state).toBe('Fresh');

    fs.writeFileSync(path.join(repo, 'src', 'auth', 'jwt.ts'), 'human edit\n');
    const [afterEdit] = await computeCardFreshness(repo, [reported]);
    expect(afterEdit!.state).toBe('Outdated');
  });

  it('fingerprints many paths in one pass with the same result as one at a time', async () => {
    fs.writeFileSync(path.join(repo, 'src', 'auth', 'untracked.ts'), 'u\n');
    fs.writeFileSync(path.join(repo, 'src', 'authz.ts'), 'not under src/auth\n');
    const paths = ['', 'src', 'src/auth', 'src/billing', 'src/billing/stripe.ts', 'src/missing'];
    const many = await fingerprintPaths(repo, paths);
    for (const p of paths) {
      expect(many.get(p), p).toBe(await fingerprintPath(repo, p));
    }
  });
});
