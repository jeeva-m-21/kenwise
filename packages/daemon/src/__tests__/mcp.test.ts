import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync } from 'node:child_process';
import { createOrientMcpServer } from '../mcp.js';
import { openDatabase, initDatabase, upsertCardRecord, type OrientDatabase } from '@kenwise/core';
import { nextjsGoldenCard } from '@kenwise/fixtures';
import type { Card } from '@kenwise/schema';

describe('Model Context Protocol (MCP) Tools (SPRINT-4.4)', () => {
  let tempDir: string;
  let dbPath: string;
  let orientDb: OrientDatabase;

  const repoCard: Card = {
    ...nextjsGoldenCard,
    id: 'orient:repo',
    path: '',
    level: 'repo',
    authored: {
      ...nextjsGoldenCard.authored,
      purpose: 'Next.js App Router e-commerce application',
      conventions: ['Server components by default', 'Edge API routes in app/api']
    }
  };

  const authFolderCard: Card = {
    ...nextjsGoldenCard,
    id: 'orient:app-api-auth',
    path: 'app/api/auth',
    level: 'folder',
    authored: {
      ...nextjsGoldenCard.authored,
      purpose: 'Authentication and session management routes',
      conventions: ['Verify JWT token on every route']
    }
  };

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orient-mcp-test-'));
    dbPath = path.join(tempDir, 'orient.db');
    orientDb = openDatabase(dbPath);
    initDatabase(orientDb.raw);

    upsertCardRecord(orientDb, repoCard);
    upsertCardRecord(orientDb, authFolderCard);
  });

  afterEach(() => {
    if (orientDb && orientDb.raw.open) {
      orientDb.raw.close();
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('provides get_overview returning compact repo-level card and stack details', async () => {
    const mcp = createOrientMcpServer({
      orientDb,
      repoRoot: tempDir
    });

    const result = await mcp.executeTool('get_overview', {});
    expect(result.isError).toBeFalsy();
    const content = JSON.parse(result.content[0]?.text || '{}');
    expect(content.purpose).toBe('Next.js App Router e-commerce application');
    expect(content.conventions).toContain('Server components by default');
  });

  it('provides get_folder returning folder-level card with staleness status', async () => {
    const mcp = createOrientMcpServer({
      orientDb,
      repoRoot: tempDir
    });

    const result = await mcp.executeTool('get_folder', { path: 'app/api/auth' });
    expect(result.isError).toBeFalsy();
    const content = JSON.parse(result.content[0]?.text || '{}');
    expect(content.path).toBe('app/api/auth');
    // Status is checked live: this fixture card's anchor commit is not in the
    // (non-git) temp repo, so Orient cannot vouch for it.
    expect(content.status).toBe('Unknown');
    expect(content.purpose).toContain('Authentication');
  });

  it('provides find_for_task performing lexical retrieval of relevant cards and conventions', async () => {
    const mcp = createOrientMcpServer({
      orientDb,
      repoRoot: tempDir
    });

    const result = await mcp.executeTool('find_for_task', { text: 'How do I authenticate JWT session?' });
    expect(result.isError).toBeFalsy();
    const content = JSON.parse(result.content[0]?.text || '{}');
    expect(content.matches.length).toBeGreaterThan(0);
    expect(content.matches[0]?.path).toBe('app/api/auth');
  });

  it('provides get_conventions retrieving area-specific coding conventions', async () => {
    const mcp = createOrientMcpServer({
      orientDb,
      repoRoot: tempDir
    });

    const result = await mcp.executeTool('get_conventions', { area: 'app/api' });
    expect(result.isError).toBeFalsy();
    const content = JSON.parse(result.content[0]?.text || '{}');
    expect(content.conventions).toContain('Verify JWT token on every route');
  });

  it('provides report tool allowing agents to submit verified updates through hard-gate validation', async () => {
    // Create physical file in temp repo so path passes existence check
    const authDir = path.join(tempDir, 'app', 'api', 'auth');
    fs.mkdirSync(authDir, { recursive: true });
    fs.writeFileSync(path.join(authDir, 'route.ts'), 'export async function GET() {}');

    const mcp = createOrientMcpServer({
      orientDb,
      repoRoot: tempDir
    });

    const reportPayload = {
      agent: { name: 'Claude Code', sessionId: 'sess-mcp' },
      taskSummary: 'Added session token refresh logic',
      anchor: { commit: '1111222233334444555566667777888899990000' },
      items: [
        {
          path: 'app/api/auth',
          kind: 'modified',
          role: 'routes',
          why: 'Added session token refresh route handler'
        }
      ]
    };

    const result = await mcp.executeTool('report', { report: reportPayload });
    expect(result.isError).toBeFalsy();
    const content = JSON.parse(result.content[0]?.text || '{}');
    expect(content.accepted).toBe(true);
    expect(content.acceptedItems).toContain('app/api/auth');
  });

  it('creates a card on the first report for a path that has no card yet', async () => {
    execSync('git init -q -b main', { cwd: tempDir });
    const billingDir = path.join(tempDir, 'src', 'billing');
    fs.mkdirSync(billingDir, { recursive: true });
    fs.writeFileSync(path.join(billingDir, 'stripe.ts'), 'export const charge = () => 1;');

    const mcp = createOrientMcpServer({ orientDb, repoRoot: tempDir });
    const result = await mcp.executeTool('report', {
      report: {
        agent: { name: 'Claude Code' },
        taskSummary: 'Added Stripe billing',
        anchor: { commit: '1111222233334444555566667777888899990000' },
        items: [
          {
            path: 'src/billing',
            kind: 'created',
            role: 'services',
            purpose: 'Charges customers through Stripe',
            why: 'Billing is isolated from HTTP routes'
          }
        ]
      }
    });
    expect(result.isError).toBeFalsy();

    const folder = await mcp.executeTool('get_folder', { path: 'src/billing' });
    expect(folder.isError).toBeFalsy();
    const card = JSON.parse(folder.content[0]?.text || '{}');
    expect(card.purpose).toBe('Charges customers through Stripe');
    expect(card.why).toBe('Billing is isolated from HTTP routes');
    expect(card.level).toBe('folder');
    expect(card.status).toBe('Fresh');
    expect(fs.existsSync(path.join(tempDir, '.kenwise', 'cards'))).toBe(true);
  });

  it('applies verified items even when another item in the same report is rejected', async () => {
    fs.mkdirSync(path.join(tempDir, 'lib'), { recursive: true });
    fs.writeFileSync(path.join(tempDir, 'lib', 'util.ts'), 'export {};');
    const mcp = createOrientMcpServer({ orientDb, repoRoot: tempDir });
    const result = await mcp.executeTool('report', {
      report: {
        agent: { name: 'Claude Code' },
        taskSummary: 'Mixed report',
        anchor: { commit: '1111222233334444555566667777888899990000' },
        items: [
          { path: 'lib', kind: 'modified', purpose: 'Shared helpers' },
          { path: 'ghost/folder', kind: 'modified', purpose: 'Does not exist' }
        ]
      }
    });
    const content = JSON.parse(result.content[0]?.text || '{}');
    expect(content.acceptedItems).toEqual(['lib']);
    expect(content.rejectedItems[0].path).toBe('ghost/folder');
    const lib = JSON.parse((await mcp.executeTool('get_folder', { path: 'lib' })).content[0]?.text || '{}');
    expect(lib.purpose).toBe('Shared helpers');
  });

  describe('agent-only map (no UI)', () => {
    const report = (mcp: ReturnType<typeof createOrientMcpServer>, p: string, purpose: string) =>
      mcp.executeTool('report', {
        report: {
          agent: { name: 'Claude Code' },
          taskSummary: 'Described ' + p,
          anchor: { commit: execSync('git rev-parse HEAD', { cwd: tempDir }).toString().trim() },
          items: [{ path: p, kind: 'created', role: 'services', purpose, why: 'test' }]
        }
      });

    beforeEach(() => {
      execSync('git init -q -b main && git config user.email t@t && git config user.name t', { cwd: tempDir });
      fs.mkdirSync(path.join(tempDir, 'src', 'billing'), { recursive: true });
      fs.mkdirSync(path.join(tempDir, 'src', 'search'), { recursive: true });
      fs.writeFileSync(path.join(tempDir, 'src', 'billing', 'checkout.ts'), 'export const a = 1;');
      fs.writeFileSync(path.join(tempDir, 'src', 'search', 'index.ts'), 'export const b = 1;');
      fs.writeFileSync(path.join(tempDir, '.gitignore'), 'orient.db*\n');
      execSync('git add -A && git commit -qm init', { cwd: tempDir });
    });

    it('get_folder reports a card as Outdated once the code under it changes', async () => {
      const mcp = createOrientMcpServer({ orientDb, repoRoot: tempDir });
      expect((await report(mcp, 'src/billing', 'Takes payments')).isError).toBeFalsy();

      fs.writeFileSync(path.join(tempDir, 'src', 'billing', 'checkout.ts'), 'export const a = 2;');
      const folder = JSON.parse((await mcp.executeTool('get_folder', { path: 'src/billing' })).content[0]?.text || '{}');
      expect(folder.status).toBe('Outdated');
    });

    it('get_folder tells the agent when an existing folder is not described yet', async () => {
      const mcp = createOrientMcpServer({ orientDb, repoRoot: tempDir });
      const result = await mcp.executeTool('get_folder', { path: 'src/search' });
      expect(result.isError).toBeFalsy();
      const body = JSON.parse(result.content[0]?.text || '{}');
      expect(body.status).toBe('undescribed');
      expect(body.hint).toMatch(/report/);
    });

    it('get_map lists folders with their status and what needs attention', async () => {
      const mcp = createOrientMcpServer({ orientDb, repoRoot: tempDir });
      await report(mcp, 'src/billing', 'Takes payments');
      fs.writeFileSync(path.join(tempDir, 'src', 'billing', 'checkout.ts'), 'export const a = 3;');

      const map = JSON.parse((await mcp.executeTool('get_map', {})).content[0]?.text || '{}');
      const byPath = new Map(map.folders.map((f: { path: string; status: string }) => [f.path, f.status]));
      expect(byPath.get('src/billing')).toBe('outdated');
      expect(byPath.get('src/search')).toBe('undescribed');
      expect(map.needsAttention[0].path).toBe('src/billing');
      expect(map.counts.outdated).toBe(1);
    });

    it.each(['.', '', './'])('lets the agent describe the repository root with path %j', async (rootPath) => {
      const mcp = createOrientMcpServer({ orientDb, repoRoot: tempDir });
      const result = await report(mcp, rootPath, 'Online store');
      expect(result.isError).toBeFalsy();

      const map = JSON.parse((await mcp.executeTool('get_map', {})).content[0]?.text || '{}');
      expect(map.root.purpose).toBe('Online store');
      expect(map.root.status).toBe('fresh');
      const overview = JSON.parse((await mcp.executeTool('get_overview', {})).content[0]?.text || '{}');
      expect(JSON.stringify(overview)).toContain('Online store');
      // The root note is stored once, not once per spelling of the root path
      expect(fs.readdirSync(path.join(tempDir, '.kenwise', 'cards')).filter((f) => f.endsWith('.json'))).toEqual(['_root.json']);
    });

    it('sees cards written by another orient process', async () => {
      const writer = createOrientMcpServer({ orientDb, repoRoot: tempDir });
      await report(writer, 'src/search', 'Product search');

      const otherDb = openDatabase(path.join(tempDir, 'other.db'));
      initDatabase(otherDb.raw);
      const reader = createOrientMcpServer({ orientDb: otherDb, repoRoot: tempDir });
      const folder = JSON.parse((await reader.executeTool('get_folder', { path: 'src/search' })).content[0]?.text || '{}');
      expect(folder.purpose).toBe('Product search');
      expect(folder.status).toBe('Fresh');
      otherDb.raw.close();
    });
  });
});
