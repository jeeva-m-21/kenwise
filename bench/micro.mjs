#!/usr/bin/env node
// Deterministic micro-benchmark: talks to `kenwise mcp` over stdio like an agent does and
// measures what each tool costs in context (schema + response size) and in time.
//
//   node bench/micro.mjs --repo <dir with .kenwise/cards> [--bin packages/kenwise/dist/bin.js]
//
// Token figures are estimates (chars / 4); the A/B run gives exact usage from the API.
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, '../packages/kenwise/package.json'));
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');

const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const repo = path.resolve(opt('repo', '.'));
const bin = path.resolve(opt('bin', path.join(here, '../packages/kenwise/dist/bin.js')));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kenwise-micro-home-'));

const tok = (chars) => Math.round(chars / 4);
const transport = new StdioClientTransport({ command: 'node', args: [bin, 'mcp'], cwd: repo, env: { ...process.env, HOME: home } });
const client = new Client({ name: 'micro-bench', version: '0' });
await client.connect(transport);

const { tools } = await client.listTools();
const schemaChars = JSON.stringify(tools).length;
const out = { repo: path.basename(repo), tools: tools.length, schemaTokens: tok(schemaChars), perTool: {}, calls: {} };
for (const t of tools) out.perTool[t.name] = tok(JSON.stringify(t).length);

const time = async (name, a) => {
  const runs = [];
  let text = '';
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    const r = await client.callTool({ name, arguments: a });
    runs.push(performance.now() - t0);
    text = r.content.map((c) => c.text ?? '').join('');
  }
  runs.sort((x, y) => x - y);
  out.calls[`${name}(${JSON.stringify(a)})`] = { tokens: tok(text.length), medianMs: Math.round(runs[1]) };
  return text;
};

const names = new Set(tools.map((t) => t.name));
if (names.has('get_map')) await time('get_map', {});
if (names.has('get_overview')) await time('get_overview', {});
const folder = opt('folder', 'packages/lib/server-only');
if (names.has('get_folder')) await time('get_folder', { path: folder });
if (names.has('find_for_task')) await time('find_for_task', { text: 'webhook http request subscriber' });

console.log(JSON.stringify(out, null, 2));
await client.close();
fs.rmSync(home, { recursive: true, force: true });
