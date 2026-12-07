import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { execSync } from 'node:child_process';
import { startDaemon, type DaemonInstance } from '../lifecycle.js';
import { createSkeletonCard, fingerprintPath, saveCardToDisk } from '@orient/core';

function rawGet(port: number, urlPath: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, path: urlPath, method: 'GET', headers: { host: `127.0.0.1:${port}`, ...headers }, agent: false },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ status: res.statusCode || 0, body: data }));
      }
    );
    req.on('error', reject);
    req.end();
  });
}

describe('Daemon repository API (real data for the web UI)', () => {
  let cfg: string;
  let repo: string;
  let daemon: DaemonInstance;
  let auth: Record<string, string>;

  beforeAll(async () => {
    cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'orient-api-cfg-'));
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'orient-api-repo-'));
    fs.mkdirSync(path.join(repo, 'src', 'auth'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'auth', 'jwt.ts'), 'export const sign = () => 1;\n');
    fs.writeFileSync(path.join(repo, 'README.md'), '# demo\n');
    execSync('git init -q -b main && git add . && git -c user.name=t -c user.email=t@t commit -qm init', { cwd: repo });
    daemon = await startDaemon({ port: 47900, configDir: cfg, repoRoot: repo });
    auth = { authorization: `Bearer ${daemon.token}` };
  });

  afterAll(async () => {
    await daemon.stop();
    fs.rmSync(cfg, { recursive: true, force: true });
    fs.rmSync(repo, { recursive: true, force: true });
  });

  it('blocks path traversal through the unauthenticated asset route', async () => {
    const up = (sep: string) => Array.from({ length: 16 }, () => '..').join(sep);
    for (const p of [`/assets/${up('/')}/etc/hostname`, `/assets/${up('%2f')}%2fetc%2fhostname`, `/assets/${up('/').replace(/\.\./g, '%2e%2e')}/etc/hostname`]) {
      const res = await rawGet(daemon.port, p);
      expect(res.status, p).toBe(404);
    }
  });

  it('serves the real repository tree with unreported folders marked Unknown', async () => {
    const res = await rawGet(daemon.port, '/api/tree', auth);
    expect(res.status).toBe(200);
    const tree = JSON.parse(res.body);
    expect(tree.name).toBe(path.basename(repo));
    const src = tree.children.find((c: { name: string }) => c.name === 'src');
    expect(src.status).toBe('Unknown');
    expect(src.children[0].path).toBe('src/auth');
    expect(src.children[0].fileCount).toBe(1);
  });

  it('requires the token for the tree API', async () => {
    const res = await rawGet(daemon.port, '/api/tree');
    expect(res.status).toBe(401);
  });

  it('returns 404 for a card that does not exist and lists cards', async () => {
    const missing = await rawGet(daemon.port, '/api/card?path=src/auth', auth);
    expect(missing.status).toBe(404);
    const list = await rawGet(daemon.port, '/api/cards', auth);
    expect(list.status).toBe(200);
    expect(JSON.parse(list.body)).toEqual([]);
  });

  it('hands the session token to the served web page', async () => {
    const res = await rawGet(daemon.port, '/');
    expect(res.status).toBe(200);
    expect(res.body).toContain(`<meta name="orient-token" content="${daemon.token}">`);
  });

  it('picks up cards written by a separate MCP process and tracks their freshness', async () => {
    const files = ['src/auth/jwt.ts', 'README.md'];
    const card = createSkeletonCard({ path: 'src/auth', level: 'folder', commit: 'HEAD', files, agent: { name: 'Claude Code' } });
    card.authored.purpose = 'Signs session tokens';
    card.meta.anchor.tree = await fingerprintPath(repo, 'src/auth');
    saveCardToDisk(repo, card);

    const fresh = JSON.parse((await rawGet(daemon.port, '/api/card?path=src/auth', auth)).body);
    expect(fresh.authored.purpose).toBe('Signs session tokens');
    expect(fresh.state).toBe('Fresh');

    fs.writeFileSync(path.join(repo, 'src', 'auth', 'jwt.ts'), 'export const sign = () => 2;\n');
    const tree = JSON.parse((await rawGet(daemon.port, '/api/tree', auth)).body);
    const authNode = tree.children.find((c: { name: string }) => c.name === 'src').children[0];
    expect(authNode.status).toBe('Outdated');
    expect(authNode.hasCard).toBe(true);
    expect(tree.branch).toBe('main');
  });
});
