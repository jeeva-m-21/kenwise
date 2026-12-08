// Starts a real Orient daemon on a throwaway git repository with cards written
// the way an agent's MCP report writes them. Used as Playwright's webServer.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { createSkeletonCard, fingerprintPath, saveCardToDisk } from '@orient/core';
import { startDaemon } from '@orient/daemon';

const port = Number(process.env.ORIENT_E2E_PORT || 5180);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orient-e2e-'));
const repo = path.join(root, 'acme-shop');
const write = (rel, content) => {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), content);
};

write('src/auth/jwt.ts', 'export function sign(user: string): string {\n  return `token:${user}`;\n}\n');
write('src/auth/routes.ts', "import { sign } from './jwt';\nexport const login = (u: string) => sign(u);\n");
write('src/billing/stripe.ts', 'export const charge = (cents: number) => cents;\n');
write('docs/guide.md', '# Guide\n');
write('package.json', '{ "name": "acme-shop" }\n');
execSync('git init -q -b main && git add . && git -c user.name=e2e -c user.email=e2e@local commit -qm init', { cwd: repo });
const commit = execSync('git rev-parse HEAD', { cwd: repo }).toString().trim();
const files = execSync('git ls-files', { cwd: repo }).toString().trim().split('\n');

async function report(p, authored) {
  const card = createSkeletonCard({ path: p, level: 'folder', commit, files, agent: { name: 'Claude Code' } });
  Object.assign(card.authored, authored);
  card.state = 'Fresh';
  card.meta.anchor.tree = await fingerprintPath(repo, p);
  card.meta.origin = { commit, promptSummary: 'Added login and billing' };
  saveCardToDisk(repo, card);
}

await report('src/auth', {
  purpose: 'Issues and verifies login session tokens',
  why: 'Keeps token logic in one place',
  role: 'routes',
  oneThing: 'Every protected route must verify the token'
});
await report('src/billing', { purpose: 'Charges customers', why: 'Isolates payment logic', role: 'services' });
// A human edits billing after the agent described it -> Outdated.
write('src/billing/stripe.ts', 'export const charge = (cents: number) => Math.round(cents);\n');

const daemon = await startDaemon({ port, configDir: path.join(root, 'config'), repoRoot: repo });
console.log(`orient e2e fixture on http://127.0.0.1:${daemon.port}`);
const stop = async () => {
  await daemon.stop();
  fs.rmSync(root, { recursive: true, force: true });
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
