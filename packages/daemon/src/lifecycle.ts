import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import fastify, { type FastifyInstance, type FastifyRequest, type FastifyReply } from 'fastify';
import cors from '@fastify/cors';
import { validateSafePath, isBlacklistedPath } from '@orient/schema';
import {
  openDatabase,
  initDatabase,
  rebuildDatabaseCache,
  getRepoDatabasePath,
  listCardRecords,
  scanGitRepository,
  buildRepoTree,
  computeCardFreshness,
  type OrientDatabase
} from '@orient/core';
import { EventBus } from './eventBus.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Card } from '@orient/schema';

const execFileAsync = promisify(execFile);

export interface DaemonConfig {
  port?: number;
  host?: string;
  configDir?: string;
  repoRoot?: string;
  token?: string;
  eventBus?: EventBus;
  /** Card cache for this repository. Defaults to a per-repo database under configDir. */
  orientDb?: OrientDatabase;
}

const MIME_TYPES: Record<string, string> = {
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.json': 'application/json',
  '.ico': 'image/x-icon'
};

/** Directories that may hold the built web UI, in priority order. */
function webDistDirs(): string[] {
  return [
    path.join(import.meta.dirname, '..', '..', 'web', 'dist'),
    path.join(process.cwd(), 'packages', 'web', 'dist')
  ];
}

/**
 * Resolves a requested asset strictly inside `<dist>/assets`. Returns null for
 * anything that escapes that directory (e.g. `..` or encoded traversal).
 */
export function resolveAssetPath(distDir: string, requested: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(requested);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const assetsDir = path.resolve(distDir, 'assets');
  const full = path.resolve(assetsDir, decoded);
  if (!full.startsWith(assetsDir + path.sep)) return null;
  try {
    return fs.statSync(full).isFile() ? full : null;
  } catch {
    return null;
  }
}

export interface LockfileData {
  pid: number;
  port: number;
  token: string;
  startedAt: string;
}

export interface DaemonInstance {
  port: number;
  token: string;
  server: FastifyInstance;
  eventBus: EventBus;
  isRunning: boolean;
  stop: () => Promise<void>;
}

export function readDaemonLockfile(configDir: string): LockfileData | null {
  const lockfilePath = path.join(configDir, 'daemon.json');
  if (!fs.existsSync(lockfilePath)) return null;

  try {
    const raw = fs.readFileSync(lockfilePath, 'utf8');
    return JSON.parse(raw) as LockfileData;
  } catch {
    return null;
  }
}

export function cleanupZombieLockfile(configDir: string): boolean {
  const data = readDaemonLockfile(configDir);
  if (!data) return false;

  const lockfilePath = path.join(configDir, 'daemon.json');

  try {
    // Probe PID with signal 0 (tests if process exists without killing it)
    process.kill(data.pid, 0);
    return false; // Process is running
  } catch (err: unknown) {
    const nodeErr = err as NodeJS.ErrnoException;
    if (nodeErr.code === 'ESRCH') {
      // No such process - clean up zombie lockfile
      try {
        fs.unlinkSync(lockfilePath);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}

function writeDaemonLockfile(configDir: string, data: LockfileData): void {
  if (!fs.existsSync(configDir)) {
    fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  }

  const lockfilePath = path.join(configDir, 'daemon.json');
  fs.writeFileSync(lockfilePath, JSON.stringify(data, null, 2) + '\n', {
    encoding: 'utf8',
    mode: 0o600
  });

  // Explicitly ensure 0600 permissions
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(lockfilePath, 0o600);
    } catch {
      // Ignore
    }
  }
}

export async function startDaemon(config: DaemonConfig = {}): Promise<DaemonInstance> {
  const configDir = config.configDir || path.join(os.homedir(), '.config', 'orient');
  const repoRoot = config.repoRoot || process.cwd();
  const token = config.token || crypto.randomBytes(32).toString('hex');
  const host = config.host || '127.0.0.1';
  const startPort = config.port || 4477;
  const eventBus = config.eventBus || new EventBus();

  // Per-repository card cache, rebuilt from the durable .project/cards store.
  let ownsDb = false;
  let orientDb = config.orientDb;
  if (!orientDb) {
    const dbPath = getRepoDatabasePath(configDir, repoRoot);
    fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
    orientDb = openDatabase(dbPath);
    initDatabase(orientDb.raw);
    ownsDb = true;
  }
  await rebuildDatabaseCache(orientDb, repoRoot);
  const db = orientDb;

  /**
   * Cards may be written by another process (e.g. `orient mcp` run by an
   * agent), so reload them from .project/cards and recompute freshness.
   */
  const loadLiveCards = async (onlyPath?: string): Promise<Card[]> => {
    await rebuildDatabaseCache(db, repoRoot);
    const cards = listCardRecords(db).filter((c) => onlyPath === undefined || c.path === onlyPath);
    return computeCardFreshness(repoRoot, cards);
  };

  // Clean zombie lockfiles before attempting port bind
  cleanupZombieLockfile(configDir);

  const maxPort = startPort + 30;
  let activePort = startPort;
  let serverInstance: FastifyInstance | null = null;

  while (activePort <= maxPort) {
    const app = fastify({ logger: false });

    // 1. Strict loopback CORS
    await app.register(cors, {
      origin: (origin, cb) => {
        if (!origin || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
          cb(null, true);
        } else {
          cb(null, false);
        }
      }
    });

    // 2. Layer 1 Security Guards: Host header, Origin header, Bearer token
    app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
      // Host header validation (blocks DNS rebinding)
      const reqHost = request.headers.host || '';
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(reqHost)) {
        reply.status(403).send({ error: 'Invalid Host header: requests restricted to loopback' });
        return reply;
      }

      // Origin header validation
      const reqOrigin = request.headers.origin;
      if (reqOrigin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(reqOrigin)) {
        reply.status(403).send({ error: 'Invalid Origin: cross-site requests are rejected' });
        return reply;
      }

      // Exclude SPA static assets from bearer token check so browser can load index.html & assets
      if (request.url === '/' || request.url.startsWith('/assets/')) return;

      // Bearer token authentication (Header or URL query token for EventSource)
      let reqToken: string | undefined;
      const authHeader = request.headers.authorization;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        reqToken = authHeader.slice(7).trim();
      } else {
        const query = request.query as Record<string, string> | undefined;
        if (query && typeof query.token === 'string') {
          reqToken = query.token;
        }
      }

      if (!reqToken || reqToken !== token) {
        reply.status(401).send({ error: 'Unauthorized: valid cryptographic bearer token required' });
        return reply;
      }
    });

    // 3. Core Health Route
    app.get('/api/health', async () => {
      return {
        status: 'ok',
        port: activePort,
        pid: process.pid,
        repoRoot
      };
    });

    // 4. Code Preview Route (with path traversal guard)
    app.get('/api/code', async (request: FastifyRequest, reply: FastifyReply) => {
      const query = request.query as { path?: string; range?: string };
      if (!query.path) {
        reply.status(400).send({ error: 'Missing path query parameter' });
        return reply;
      }

      const safeResult = validateSafePath(repoRoot, query.path);
      if (!safeResult.safe) {
        reply.status(403).send({ error: safeResult.error || 'Path escapes repository boundary' });
        return reply;
      }

      if (isBlacklistedPath(safeResult.normalizedPath)) {
        reply.status(403).send({ error: 'Access to sensitive file is prohibited' });
        return reply;
      }

      const fullPath = path.resolve(repoRoot, safeResult.normalizedPath);
      if (!fs.existsSync(fullPath)) {
        reply.status(404).send({ error: 'File not found' });
        return reply;
      }

      const content = fs.readFileSync(fullPath, 'utf8');
      return { path: safeResult.normalizedPath, content };
    });

    // 4b. Repository map routes (real data for the web UI)
    app.get('/api/tree', async (_request: FastifyRequest, reply: FastifyReply) => {
      try {
        const [scan, cards, branch] = await Promise.all([
          scanGitRepository(repoRoot),
          loadLiveCards(),
          execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoRoot })
            .then((r) => r.stdout.trim())
            .catch(() => '')
        ]);
        const tree = buildRepoTree(path.basename(path.resolve(repoRoot)), scan.files.keys(), cards);
        return { ...tree, commit: scan.commit, branch };
      } catch (err: unknown) {
        reply.status(500).send({ error: `Unable to scan repository: ${(err as Error).message}` });
        return reply;
      }
    });

    app.get('/api/cards', async () => loadLiveCards());

    app.get('/api/card', async (request: FastifyRequest, reply: FastifyReply) => {
      const query = request.query as { path?: string };
      const cardPath = (query.path ?? '').replace(/\\/g, '/').replace(/^\.?\/+/, '').replace(/\/+$/, '');
      const [card] = await loadLiveCards(cardPath);
      if (!card) {
        reply.status(404).send({ error: `No card for ${cardPath || '(repository root)'}` });
        return reply;
      }
      return card;
    });

    // 5. Realtime SSE Stream
    app.get('/events', (request: FastifyRequest, reply: FastifyReply) => {
      reply.raw.setHeader('Content-Type', 'text/event-stream');
      reply.raw.setHeader('Cache-Control', 'no-cache, no-transform');
      reply.raw.setHeader('Connection', 'keep-alive');
      reply.raw.setHeader('X-Accel-Buffering', 'no');
      reply.raw.flushHeaders();

      reply.raw.write(
        `event: connected\ndata: ${JSON.stringify({ timestamp: new Date().toISOString() })}\n\n`
      );

      const unsubscribe = eventBus.subscribe((event) => {
        reply.raw.write(`event: ${event.type}\ndata: ${JSON.stringify(event.payload)}\n\n`);
      });

      request.raw.on('close', () => {
        unsubscribe();
      });
    });

    // 6. SPA Static Assets Route. The page receives the session token in a
    // meta tag; Host/Origin guards above stop other sites from reading it.
    app.get('/', async (_request: FastifyRequest, reply: FastifyReply) => {
      for (const dir of webDistDirs()) {
        const p = path.join(dir, 'index.html');
        if (fs.existsSync(p)) {
          const html = fs
            .readFileSync(p, 'utf8')
            .replace('<head>', `<head>\n    <meta name="orient-token" content="${token}">`);
          reply.header('Cache-Control', 'no-store').type('text/html').send(html);
          return reply;
        }
      }
      reply.type('text/html').send(
        `<!DOCTYPE html><html><head><meta name="orient-token" content="${token}"></head><body><h1>Orient daemon is running</h1><p>The web UI is not built. Run <code>pnpm build</code> in packages/web.</p></body></html>`
      );
      return reply;
    });

    app.get('/assets/*', async (request: FastifyRequest, reply: FastifyReply) => {
      const requested = (request.params as { '*': string })['*'];
      for (const dir of webDistDirs()) {
        const file = resolveAssetPath(dir, requested);
        if (file) {
          reply.type(MIME_TYPES[path.extname(file)] ?? 'application/octet-stream').send(fs.readFileSync(file));
          return reply;
        }
      }
      reply.status(404).send({ error: 'Asset not found' });
      return reply;
    });

    try {
      await app.listen({ port: activePort, host });
      serverInstance = app;
      break;
    } catch (err: unknown) {
      const nodeErr = err as NodeJS.ErrnoException;
      await app.close();
      if (nodeErr.code === 'EADDRINUSE') {
        activePort++;
      } else {
        throw err;
      }
    }
  }

  if (!serverInstance) {
    throw new Error(`Unable to bind daemon to any loopback port between ${startPort} and ${maxPort}`);
  }

  const lockfileData: LockfileData = {
    pid: process.pid,
    port: activePort,
    token,
    startedAt: new Date().toISOString()
  };
  writeDaemonLockfile(configDir, lockfileData);

  let isRunning = true;

  const stop = async () => {
    if (!isRunning) return;
    isRunning = false;

    try {
      await serverInstance?.close();
    } catch {
      // Ignore
    }
    if (ownsDb && db.raw.open) db.raw.close();

    const lockfilePath = path.join(configDir, 'daemon.json');
    if (fs.existsSync(lockfilePath)) {
      try {
        fs.unlinkSync(lockfilePath);
      } catch {
        // Ignore
      }
    }
  };

  return {
    port: activePort,
    token,
    server: serverInstance,
    eventBus,
    get isRunning() {
      return isRunning;
    },
    stop
  };
}
