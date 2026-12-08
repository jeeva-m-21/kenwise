import { describe, it, expect } from 'vitest';
import type { Card } from '@kenwise/schema';
import { createSkeletonCard } from '../repoMap.js';
import { summarizeRepoMap, formatRepoSummary } from '../repoSummary.js';

describe('Repository summary (what agents and the terminal see instead of a UI)', () => {
  const files = [
    'README.md',
    'src/index.ts',
    'src/auth/login.ts',
    'src/auth/session.ts',
    'src/billing/checkout.ts',
    'scripts/deploy.sh',
    'node_modules/x/index.js'
  ];

  const described = (p: string, state: Card['state'], purpose: string): Card => {
    const card = createSkeletonCard({ path: p, level: p === '' ? 'repo' : 'folder', commit: 'abc', files });
    return { ...card, state, authored: { ...card.authored, purpose } };
  };

  it('classifies folders as fresh, outdated, empty, or undescribed', () => {
    const cards = [
      described('', 'Fresh', 'A shop'),
      described('src/auth', 'Fresh', 'Login and sessions'),
      described('src/billing', 'Outdated', 'Checkout'),
      described('scripts', 'Fresh', '')
    ];
    const summary = summarizeRepoMap('shop', files, cards);

    expect(summary.root).toEqual({ path: '', status: 'fresh', purpose: 'A shop', fileCount: 6 });
    const byPath = new Map(summary.folders.map((f) => [f.path, f]));
    expect(byPath.get('src/auth')?.status).toBe('fresh');
    expect(byPath.get('src/billing')?.status).toBe('outdated');
    expect(byPath.get('scripts')?.status).toBe('empty');
    expect(byPath.get('src')?.status).toBe('undescribed');
    expect(byPath.has('node_modules')).toBe(false);

    expect(summary.needsAttention.map((f) => f.path)).toEqual(['src/billing', 'scripts', 'src']);
    expect(summary.counts).toEqual({ folders: 4, fresh: 1, outdated: 1, empty: 1, undescribed: 1 });
  });

  it('limits folder depth', () => {
    const summary = summarizeRepoMap('shop', files, [], { maxDepth: 1 });
    expect(summary.folders.map((f) => f.path)).toEqual(['scripts', 'src']);
  });

  it('formats a plain-text report for the terminal', () => {
    const summary = summarizeRepoMap('shop', files, [described('src/billing', 'Outdated', 'Checkout')]);
    const text = formatRepoSummary(summary);
    expect(text).toContain('shop');
    expect(text).toContain('src/billing');
    expect(text).toContain('out of date');
    expect(text).toContain('not described');
  });
});
