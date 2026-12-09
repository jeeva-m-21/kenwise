#!/usr/bin/env node
// A/B token benchmark with a minimal, fully controlled agent loop on the Fireworks API.
// Both conditions get the same system prompt (the fixture's AGENTS.md as project
// instructions) and the same file tools; Kenwise conditions add the real `kenwise mcp`
// server's tools and the instruction line the README recommends for that version.
//
//   FIREWORKS_API_KEY=... node bench/fw.mjs --reps 3 --conditions baseline,kenwise-new \
//     [--bins kenwise-0.1.0=path/to/bin.js] [--budget 0.95] [--out bench/.work/fw.jsonl]
//
// Cost is computed from the API's usage numbers and the model's listed prices.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, '../packages/kenwise/package.json'));
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');

const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const WORK = path.resolve(opt('work', path.join(here, '.work')));
const GOLDEN = path.join(WORK, 'golden');
const OUT = path.resolve(opt('out', path.join(WORK, 'fw.jsonl')));
const MODEL = opt('model', 'accounts/fireworks/models/deepseek-v4p1-flash');
// USD per 1M tokens: input, cached input, output (Fireworks serverless, standard tier, Dec 2026)
const PRICE = { input: Number(opt('price-in', '0.30')), cached: Number(opt('price-cached', '0.006')), output: Number(opt('price-out', '1.20')) };
const BUDGET = Number(opt('budget', '0.95'));
const MAX_TURNS = Number(opt('max-turns', '25'));
const KEY = process.env.FIREWORKS_API_KEY;
if (!KEY) throw new Error('FIREWORKS_API_KEY is not set');

const { tasks } = JSON.parse(fs.readFileSync(path.join(here, 'tasks.json'), 'utf8'));
const DEFAULT_BIN = path.resolve(here, '../packages/kenwise/dist/bin.js');
const bins = Object.fromEntries((opt('bins', '') || '').split(',').filter(Boolean).map((kv) => kv.split('=')).map(([k, v]) => [k, path.resolve(v)]));

// The instruction each version's README recommends.
const INSTRUCTIONS = {
  'kenwise-0.1.0': 'Before working in this repo, call the kenwise get_map tool.\nAfter changing code, call report describing each folder you created or changed.',
  // Map for orientation only; plain search for a specific file or symbol (recommended since 0.1.1).
  'kenwise-preload':
    'For questions about how this repo is organized or where an area or feature lives, call the kenwise get_map tool first (pass path to zoom in). To find a specific file or symbol, search directly with glob/grep.\nAfter changing code, call report describing each folder you created or changed.',
  // Preloaded map + file index: orientation from the map, specific files via find_for_task.
  'kenwise-files':
    'For questions about how this repo is organized or where an area or feature lives, use the kenwise map (get_map with path to zoom in). To find a specific file or symbol, call kenwise find_for_task first: it matches folder notes, file names and exported symbols. Then confirm with grep/read only if needed.\nAfter changing code, call report describing each folder you created or changed.',
  'kenwise-routed':
    'For questions about how this repo is organized or where an area or feature lives, call the kenwise get_map tool first (pass path to zoom in). To find a specific file or symbol, search directly with glob/grep.\nAfter changing code, call report describing each folder you created or changed.',
  // What the README recommended between 0.1.0 and 0.1.1 (always call a kenwise tool first).
  default:
    'Before searching files in this repo, always start by calling a kenwise tool: call get_map for architecture/folder questions, or find_for_task for specific file/feature questions.\nAfter changing code, call report describing each folder you created or changed.'
};

const CAP = 12000; // max characters per tool result, same for every tool and condition
const cap = (s) => (s.length > CAP ? s.slice(0, CAP) + `\n…[truncated ${s.length - CAP} chars]` : s);

const FILE_TOOLS = [
  { name: 'list_dir', description: 'List the entries of a folder (relative to the repository root).', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
  { name: 'glob', description: 'Find files whose path matches a glob pattern, e.g. "**/*webhook*".', parameters: { type: 'object', properties: { pattern: { type: 'string' } }, required: ['pattern'] } },
  { name: 'grep', description: 'Search file contents with a regular expression (ripgrep). Optional path to limit the search and glob to filter files.', parameters: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string' }, glob: { type: 'string' } }, required: ['pattern'] } },
  { name: 'read_file', description: 'Read a text file, with line numbers. Optional offset (1-based line) and limit (lines, default 300).', parameters: { type: 'object', properties: { path: { type: 'string' }, offset: { type: 'integer' }, limit: { type: 'integer' } }, required: ['path'] } }
];

function runFileTool(cwd, name, a) {
  const inside = (p) => {
    const full = path.resolve(cwd, p || '.');
    if (full !== cwd && !full.startsWith(cwd + path.sep)) throw new Error('path outside the repository');
    return full;
  };
  const rg = (argv) => {
    try {
      return execFileSync('rg', argv, { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    } catch (e) {
      return e.status === 1 ? '' : String(e.stdout || e.message);
    }
  };
  try {
    if (name === 'list_dir') {
      return fs.readdirSync(inside(a.path), { withFileTypes: true }).filter((e) => e.name !== '.git').map((e) => e.name + (e.isDirectory() ? '/' : '')).sort().join('\n');
    }
    if (name === 'glob') {
      const out = rg(['--files', '--hidden', '-g', '!.git', '-g', String(a.pattern)]).trim();
      return out || 'No files found.';
    }
    if (name === 'grep') {
      const argv = ['-n', '--hidden', '-g', '!.git', '--max-columns', '300'];
      if (a.glob) argv.push('-g', String(a.glob));
      argv.push('-e', String(a.pattern), a.path ? path.relative(cwd, inside(a.path)) || '.' : '.');
      const out = rg(argv).trim();
      return out || 'No matches.';
    }
    if (name === 'read_file') {
      const lines = fs.readFileSync(inside(a.path), 'utf8').split('\n');
      const from = Math.max(1, Number(a.offset) || 1);
      const n = Math.min(Number(a.limit) || 300, 2000);
      return lines.slice(from - 1, from - 1 + n).map((l, i) => `${from + i}\t${l}`).join('\n');
    }
    return `Unknown tool ${name}`;
  } catch (e) {
    return `Error: ${e.message}`;
  }
}

async function chat(messages, tools, affinity) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch('https://api.fireworks.ai/inference/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', 'x-session-affinity': affinity },
      body: JSON.stringify({ model: MODEL, messages, tools, max_tokens: 4096, temperature: 0 })
    });
    if (res.ok) return res.json();
    const body = await res.text();
    if ((res.status === 429 || res.status >= 500) && attempt < 4) {
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      continue;
    }
    throw new Error(`Fireworks ${res.status}: ${body.slice(0, 300)}`);
  }
}

const costOf = (u) =>
  ((u.prompt - u.cached) * PRICE.input + u.cached * PRICE.cached + u.completion * PRICE.output) / 1e6;

async function runOne(task, condition, rep) {
  const id = `${condition}-${task.id}-${rep}`;
  const dir = path.join(WORK, 'runs', `fw-${id}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  execFileSync('cp', ['-a', GOLDEN, dir]);
  const kenwise = condition.startsWith('kenwise');
  if (!kenwise) fs.rmSync(path.join(dir, '.kenwise'), { recursive: true, force: true });

  let agentsMd = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
  if (kenwise) agentsMd += `\n\n${INSTRUCTIONS[condition] ?? INSTRUCTIONS.default}\n`;
  let system = `You are a coding agent working in a git repository. Use the tools to explore it; be efficient and do not guess paths.\n\n# Project instructions (AGENTS.md)\n\n${agentsMd}`;

  let mcp = null;
  const tools = FILE_TOOLS.map((t) => ({ type: 'function', function: t }));
  if (kenwise) {
    const home = path.join(WORK, 'home');
    fs.mkdirSync(home, { recursive: true });
    mcp = new Client({ name: 'fw-bench', version: '0' });
    const mcpArgs = [bins[condition] ?? DEFAULT_BIN, 'mcp', ...(condition.includes('preload') ? ['--preload-map'] : [])];
    await mcp.connect(new StdioClientTransport({ command: 'node', args: mcpArgs, cwd: dir, env: { ...process.env, HOME: home } }));
    // Like Claude Code: the server's instructions (the preloaded map) go into the system prompt.
    const serverInstructions = (condition.includes('preload') || condition === 'kenwise-files') ? mcp.getInstructions() : undefined;
    if (serverInstructions) system += `\n\n# MCP server instructions (kenwise)\n\n${serverInstructions}\n`;
    for (const t of (await mcp.listTools()).tools) {
      tools.push({ type: 'function', function: { name: `kenwise__${t.name}`, description: t.description, parameters: t.inputSchema } });
    }
  }

  // A session asks several questions, one after another, in the same conversation.
  const questions = task.session ? task.session.map((qid) => tasks.find((t) => t.id === qid)) : [task];
  const promptFor = (q) =>
    q.expectAll
      ? `${q.question}\nDo not modify any files. Use repo-relative paths.`
      : `${q.question}\nDo not modify any files. End your reply with a final line exactly of the form:\nANSWER: <repo-relative path>`;
  const grade = (q, answer) => {
    const m = /ANSWER:\s*`?([^\s`]+)`?/.exec(answer);
    return q.expectAll ? q.expectAll.every((re) => new RegExp(re).test(answer)) : !!m && new RegExp(`^(\\./)?${q.expect}/?$`).test(m[1]);
  };
  const messages = [{ role: 'system', content: system }];
  const usage = { prompt: 0, cached: 0, completion: 0, reasoning: 0 };
  const calls = [];
  const answers = [];
  let turns = 0;
  let error;
  const t0 = Date.now();
  try {
    for (const q of questions) {
      messages.push({ role: 'user', content: promptFor(q) });
      let answer = '';
      for (let qTurns = 0; qTurns < MAX_TURNS; qTurns++) {
        turns++;
        const r = await chat(messages, tools, id);
        const u = r.usage || {};
        usage.prompt += u.prompt_tokens || 0;
        usage.cached += u.prompt_tokens_details?.cached_tokens || 0;
        usage.completion += u.completion_tokens || 0;
        usage.reasoning += u.completion_tokens_details?.reasoning_tokens || 0;
        const msg = r.choices[0].message;
        messages.push({ role: 'assistant', content: msg.content ?? '', ...(msg.tool_calls?.length ? { tool_calls: msg.tool_calls } : {}) });
        if (!msg.tool_calls?.length) {
          answer = msg.content ?? '';
          break;
        }
        for (const tc of msg.tool_calls) {
          let a = {};
          try { a = JSON.parse(tc.function.arguments || '{}'); } catch { /* bad JSON */ }
          const name = tc.function.name;
          let out;
          if (name.startsWith('kenwise__') && mcp) {
            try {
              const res = await mcp.callTool({ name: name.slice('kenwise__'.length), arguments: a });
              out = res.content.map((c) => c.text ?? '').join('');
            } catch (e) {
              out = `Error: ${e.message}`;
            }
          } else out = runFileTool(dir, name, a);
          out = cap(out);
          calls.push({ name, input: JSON.stringify(a).slice(0, 160), resultChars: out.length });
          messages.push({ role: 'tool', tool_call_id: tc.id, content: out });
        }
      }
      answers.push({ id: q.id, correct: grade(q, answer) });
    }
  } catch (e) {
    error = e.message;
  } finally {
    if (mcp) await mcp.close().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }

  return {
    id, task: task.id, kind: task.session ? 'session' : task.expectAll ? 'orientation' : 'lookup', condition, rep, model: MODEL,
    correct: answers.length === questions.length && answers.every((x) => x.correct),
    ...(task.session ? { answers } : {}),
    answerPath: null, turns, durationMs: Date.now() - t0, error,
    costUsd: costOf(usage),
    // same field names as run.mjs so report.mjs works on both
    usage: { input: usage.prompt - usage.cached, cacheCreate: 0, cacheRead: usage.cached, output: usage.completion, reasoning: usage.reasoning },
    calls
  };
}

const spent = () =>
  fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8').trim().split('\n').filter(Boolean).reduce((s, l) => s + (JSON.parse(l).costUsd || 0), 0) : 0;

const reps = Number(opt('reps', '1'));
const repStart = Number(opt('rep-start', '1'));
const conds = opt('conditions', 'baseline,kenwise-new').split(',');
const only = opt('tasks', 'all');
const concurrency = Number(opt('concurrency', '4'));
const jobs = [];
for (let rep = repStart; rep < repStart + reps; rep++)
  for (const t of tasks) if (only === 'all' || only.split(',').includes(t.id)) for (const c of conds) jobs.push({ t, c, rep });

fs.mkdirSync(path.dirname(OUT), { recursive: true });
let next = 0;
let stopped = false;
const worker = async () => {
  while (next < jobs.length && !stopped) {
    if (spent() >= BUDGET) {
      stopped = true;
      console.log(`budget reached ($${spent().toFixed(4)} >= $${BUDGET}); stopping`);
      break;
    }
    const { t, c, rep } = jobs[next++];
    const row = await runOne(t, c, rep);
    fs.appendFileSync(OUT, JSON.stringify(row) + '\n');
    console.log(`${row.id}: correct=${row.correct} cost=$${row.costUsd.toFixed(5)} turns=${row.turns} calls=${row.calls.length}${row.error ? ' ERROR ' + row.error : ''}`);
  }
};
await Promise.all(Array.from({ length: concurrency }, worker));
console.log(`total spent in ${path.basename(OUT)}: $${spent().toFixed(4)}`);
