import { describe, it, expect } from 'vitest';
import type { Card } from '@kenwise/schema';
import { createSkeletonCard } from '../repoMap.js';
import { summarizeRepoMap, formatRepoSummary, formatAgentMap } from '../repoSummary.js';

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

    expect(summary.root).toMatchObject({ path: '', status: 'fresh', purpose: 'A shop', fileCount: 6 });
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

  describe('compact map for agents', () => {
    const deep = [
      ...files,
      'src/auth/providers/google.ts',
      'src/auth/providers/oauth/pkce.ts',
      'vendor/a/b/c.ts',
      'vendor/d/e.ts'
    ];

    it('lists each folder once, indented, with its purpose and a tag only when it is not up to date', () => {
      const cards = [
        described('', 'Fresh', 'A shop'),
        described('src', 'Fresh', 'Application code'),
        described('src/auth', 'Fresh', 'Login and sessions'),
        described('src/billing', 'Outdated', 'Checkout')
      ];
      const text = formatAgentMap(summarizeRepoMap('shop', deep, cards, { maxDepth: 2 }));
      const lines = text.split('\n');
      expect(lines[0]).toBe('shop: A shop');
      expect(lines).toContain('src/  Application code');
      expect(lines).toContain('  auth/  Login and sessions +2');
      expect(lines).toContain('  billing/  Checkout [out of date]');
      expect(text).not.toContain('up to date]');
      // each folder appears once: no second copy in a needs-attention list
      expect(text.match(/billing/g)).toHaveLength(2); // its line + the needs-a-look entry
      expect(text).toMatch(/Needs a look: src\/billing\/ \(out of date\)/);
      expect(text).toMatch(/\+N.*get_map with path/);
    });

    it('collapses a folder tree with no notes into one line', () => {
      const text = formatAgentMap(summarizeRepoMap('shop', deep, [described('', 'Fresh', 'A shop')]));
      expect(text).toContain('vendor/ [not described, 3 subfolders] folders: a/, d/');
      // A folder without a note still says what it holds.
      expect(text).toContain('scripts/ [not described] 1 file: deploy');
      expect(text).not.toContain('  a/');
    });

    it('can start from a subfolder', () => {
      const cards = [described('src/auth', 'Fresh', 'Login and sessions')];
      const summary = summarizeRepoMap('shop', deep, cards, { rootPath: 'src/auth', maxDepth: 1 });
      expect(summary.root.path).toBe('src/auth');
      expect(summary.folders.map((f) => f.path)).toEqual(['src/auth/providers']);
      const text = formatAgentMap(summary);
      expect(text.split('\n')[0]).toBe('src/auth/: Login and sessions');
      expect(text).toContain('providers/ [not described, 1 subfolder] 1 file: google; folders: oauth/');
    });

    it('is much smaller than the JSON summary', () => {
      const cards = [described('', 'Fresh', 'A shop'), described('src/auth', 'Fresh', 'Login and sessions')];
      const summary = summarizeRepoMap('shop', deep, cards);
      expect(formatAgentMap(summary).length).toBeLessThan(JSON.stringify(summary, null, 2).length / 3);
    });

    it('collapses top-level dotfolders at root unless zoomed in or outdated', () => {
      const withDots = [
        ...files,
        '.github/workflows/ci.yml',
        '.github/actions/setup/action.yml',
        '.agents/skills/test/SKILL.md'
      ];
      const cards = [
        described('', 'Fresh', 'A shop'),
        described('.github', 'Fresh', 'CI workflows and actions'),
        described('.github/workflows', 'Fresh', 'CI pipelines'),
        described('.github/actions', 'Fresh', 'Reusable actions'),
        described('.agents', 'Fresh', 'Agent config'),
        described('.agents/skills', 'Fresh', 'Skill definitions')
      ];
      const rootMap = formatAgentMap(summarizeRepoMap('shop', withDots, cards, { maxDepth: 2 }));
      expect(rootMap).toContain('.github/  CI workflows and actions +3');
      expect(rootMap).not.toContain('  workflows/');
      expect(rootMap).toContain('.agents/  Agent config +2');
      expect(rootMap).not.toContain('  skills/');

      const zoomed = formatAgentMap(summarizeRepoMap('shop', withDots, cards, { rootPath: '.github', maxDepth: 2 }));
      expect(zoomed).toContain('workflows/  CI pipelines');
    });
  });
});

