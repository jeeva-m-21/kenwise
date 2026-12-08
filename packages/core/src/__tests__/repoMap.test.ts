import { describe, it, expect } from 'vitest';
import { CardSchema, type Card } from '@kenwise/schema';
import { buildRepoTree, createSkeletonCard, getRepoDatabasePath } from '../repoMap.js';

describe('Repository map (real tree + skeleton cards)', () => {
  const files = [
    'README.md',
    'src/index.ts',
    'src/auth/jwt.ts',
    'src/auth/routes.ts',
    'node_modules/x/index.js',
    'pnpm-lock.yaml',
    '.project/cards/src-auth-1234.json',
    '.kenwise/cards/src-auth-1234.json'
  ];

  it('builds a nested tree with folder file counts and collapses noise', () => {
    const tree = buildRepoTree('my-app', files, []);
    expect(tree.name).toBe('my-app');
    expect(tree.path).toBe('');
    const src = tree.children!.find((c) => c.name === 'src')!;
    expect(src.isFolder).toBe(true);
    expect(src.fileCount).toBe(3);
    const auth = src.children!.find((c) => c.name === 'auth')!;
    expect(auth.path).toBe('src/auth');
    expect(auth.children!.map((c) => c.name)).toEqual(['jwt.ts', 'routes.ts']);
    // folders sort before files
    expect(tree.children!.map((c) => c.name)).toEqual(['src', 'README.md']);
    expect(tree.noiseCount).toBe(2);
    expect(tree.children!.some((c) => c.name === '.project' || c.name === '.kenwise')).toBe(false);
  });

  it('marks folders without a card as Unknown and attaches card state/role', () => {
    const card = createSkeletonCard({ path: 'src/auth', level: 'folder', commit: 'abc', files });
    const fresh: Card = { ...card, state: 'Fresh', authored: { ...card.authored, role: 'routes' } };
    const tree = buildRepoTree('my-app', files, [fresh]);
    const src = tree.children!.find((c) => c.name === 'src')!;
    expect(src.status).toBe('Unknown');
    const auth = src.children!.find((c) => c.name === 'auth')!;
    expect(auth.status).toBe('Fresh');
    expect(auth.role).toBe('routes');
    expect(auth.hasCard).toBe(true);
  });

  it('creates a schema-valid skeleton card with derived stats', () => {
    const card = createSkeletonCard({
      path: 'src/auth',
      level: 'folder',
      commit: 'abc',
      files,
      agent: { name: 'claude' }
    });
    expect(() => CardSchema.parse(card)).not.toThrow();
    expect(card.derived.fileCount).toBe(2);
    expect(card.derived.languages).toEqual(['TypeScript']);
    expect(card.meta.source).toBe('agent-reported');
    expect(card.meta.agent?.name).toBe('claude');
    expect(card.state).toBe('Unknown');
  });

  it('gives each repository its own database file', () => {
    const a = getRepoDatabasePath('/cfg', '/home/u/repo-a');
    const b = getRepoDatabasePath('/cfg', '/home/u/repo-b');
    expect(a).not.toBe(b);
    expect(a.startsWith('/cfg/repos/')).toBe(true);
    expect(a.endsWith('kenwise.db')).toBe(true);
    expect(getRepoDatabasePath('/cfg', '/home/u/repo-a/')).toBe(a);
  });

  it('detects test files under a path when creating a skeleton card', () => {
    const card = createSkeletonCard({
      path: 'api',
      level: 'folder',
      commit: 'abc',
      files: ['api/main.py', 'api/tests/test_main.py', 'api/util.spec.ts', 'web/app.test.ts']
    });
    expect(card.derived.tests.present).toBe(true);
    expect(card.derived.tests.paths).toEqual(['api/tests/test_main.py', 'api/util.spec.ts']);
    expect(card.derived.health.hasTests).toBe(true);
  });
});
