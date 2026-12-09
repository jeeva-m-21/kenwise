#!/usr/bin/env node
// Token-savings benchmark for Kenwise. See bench/README.md.
//
//   node bench/run.mjs survey --work <dir>                 clone the fixture and have an agent describe its folders
//   node bench/run.mjs ab --work <dir> --reps 3 --out f    A/B runs: baseline vs kenwise
//
// Every run gets a fresh copy of the fixture, a fixed tool set, no user settings,
// plugins or MCP servers (--setting-sources project --strict-mcp-config), and a
// sandboxed HOME for the Kenwise server.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.resolve(here, '../packages/kenwise/dist/bin.js');
// Which kenwise build each Kenwise condition runs, e.g. --bins kenwise-0.1.0=.work/v010/node_modules/kenwise/dist/bin.js
function binFor(condition) {
  const spec = (process.argv.includes('--bins') ? process.argv[process.argv.indexOf('--bins') + 1] : '')
    .split(',')
    .filter(Boolean)
    .map((kv) => kv.split('='));
  const hit = spec.find(([k]) => k === condition);
  return hit ? path.resolve(hit[1]) : BIN;
}
const isKenwise = (condition) => condition.startsWith('kenwise');
const { fixture, tasks } = JSON.parse(fs.readFileSync(path.join(here, 'tasks.json'), 'utf8'));

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
// Must be inside a trusted folder: Claude Code ignores CLAUDE.md in untrusted ones (e.g. /tmp).
const WORK = path.resolve(opt('work', path.join(here, '.work')));
const MODEL = opt('model', 'sonnet');
const GOLDEN = path.join(WORK, 'golden');

// The README's recommended instruction. It is appended to the fixture's own AGENTS.md
// (Claude Code reads AGENTS.md when there is no CLAUDE.md), so both conditions load
// the same project guidelines and differ only by these lines.
export const KENWISE_INSTRUCTIONS = `
For questions about how this repo is organized or where an area or feature lives, call the kenwise get_map tool first (pass path to zoom in). To find a specific file or symbol, search directly.
After changing code, call report describing each folder you created or changed.
`;

// Instruction files above the work folder (e.g. this repo's AGENTS.md) must not leak in.
function ancestorInstructionFiles() {
  const found = [];
  for (let dir = path.dirname(WORK); ; dir = path.dirname(dir)) {
    for (const f of ['AGENTS.md', 'CLAUDE.md', 'CLAUDE.local.md']) {
      if (fs.existsSync(path.join(dir, f))) found.push(path.join(dir, f));
    }
    if (dir === path.dirname(dir)) break;
  }
  return found;
}

const READ_TOOLS = ['Read', 'Grep', 'Glob', 'Bash'];
const ALLOWED = ['Read', 'Grep', 'Glob', 'Bash(ls:*)', 'Bash(find:*)', 'Bash(git ls-files:*)', 'Bash(wc:*)', 'Bash(tree:*)', 'Bash(git rev-parse:*)'];

function mcpConfig(dir, bin) {
  const home = path.join(WORK, 'home');
  fs.mkdirSync(home, { recursive: true });
  const file = path.join(dir, '..', `${path.basename(dir)}.mcp.json`);
  fs.writeFileSync(
    file,
    JSON.stringify({
      mcpServers: {
        kenwise: {
          command: 'sh',
          args: ['-c', `cd ${JSON.stringify(dir)} && exec node ${JSON.stringify(bin)} mcp`],
          env: { HOME: home, PATH: process.env.PATH }
        }
      }
    })
  );
  return file;
}

/** Runs claude -p and returns parsed metrics plus every tool call with its result size. */
function runClaude({ cwd, prompt, kenwise, bin = BIN, maxTurns = 40, logFile }) {
  const argv = [
    '-p', prompt,
    '--model', MODEL,
    '--output-format', 'stream-json', '--verbose',
    '--setting-sources', 'project',
    '--settings', JSON.stringify({ claudeMdExcludes: ancestorInstructionFiles() }),
    '--strict-mcp-config',
    '--no-session-persistence',
    '--tools', READ_TOOLS.join(','),
    '--max-turns', String(maxTurns),
    '--allowedTools', ...ALLOWED, ...(kenwise ? ['mcp__kenwise'] : [])
  ];
  if (kenwise) argv.push('--mcp-config', mcpConfig(cwd, bin));
  return new Promise((resolve) => {
    const child = spawn('claude', argv, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '';
    const events = [];
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        try { events.push(JSON.parse(line)); } catch { /* ignore */ }
      }
    });
    let stderr = '';
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (code) => {
      if (logFile) fs.writeFileSync(logFile, events.map((e) => JSON.stringify(e)).join('\n'));
      resolve(summarize(events, code, stderr));
    });
  });
}

function summarize(events, code, stderr) {
  const init = events.find((e) => e.type === 'system' && e.subtype === 'init');
  const result = events.find((e) => e.type === 'result');
  const calls = new Map();
  for (const e of events) {
    const content = e.message?.content;
    if (!Array.isArray(content)) continue;
    for (const c of content) {
      if (c.type === 'tool_use') calls.set(c.id, { name: c.name, input: JSON.stringify(c.input).slice(0, 200), resultChars: 0 });
      if (c.type === 'tool_result' && calls.has(c.tool_use_id)) {
        const text = typeof c.content === 'string' ? c.content : (c.content || []).map((x) => x.text || '').join('');
        calls.get(c.tool_use_id).resultChars = text.length;
        calls.get(c.tool_use_id).isError = !!c.is_error;
      }
    }
  }
  const u = result?.usage || {};
  return {
    exitCode: code,
    error: result ? undefined : stderr.slice(-500),
    tools: init?.tools,
    mcp: init?.mcp_servers,
    answer: result?.result ?? '',
    turns: result?.num_turns,
    durationMs: result?.duration_ms,
    costUsd: result?.total_cost_usd,
    usage: {
      input: u.input_tokens ?? 0,
      cacheCreate: u.cache_creation_input_tokens ?? 0,
      cacheRead: u.cache_read_input_tokens ?? 0,
      output: u.output_tokens ?? 0
    },
    calls: [...calls.values()]
  };
}

function copyFixture(dest, condition) {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  execFileSync('cp', ['-a', GOLDEN, dest]);
  if (condition === 'baseline') fs.rmSync(path.join(dest, '.kenwise'), { recursive: true, force: true });
  if (isKenwise(condition)) fs.appendFileSync(path.join(dest, 'AGENTS.md'), KENWISE_INSTRUCTIONS);
}

async function survey() {
  const src = path.join(WORK, 'src');
  if (!fs.existsSync(src)) {
    execFileSync('git', ['clone', '-q', fixture.repo, src], { stdio: 'inherit' });
  }
  execFileSync('git', ['-C', src, 'checkout', '-q', fixture.commit]);
  fs.rmSync(GOLDEN, { recursive: true, force: true });
  execFileSync('cp', ['-a', src, GOLDEN]);
  const prompt = `Survey this repository for future agents. Using the kenwise report tool, describe the repository root (path "") and every folder up to three levels deep that contains tracked files (skip .git and node_modules). For each: purpose (<=140 chars, what it is for) and why (<=200 chars, why it exists), plus role. Look at file names and skim key files; do not read everything. Send reports in batches of about 20 items. Use agent name "survey" and anchor commit ${fixture.commit}. Do not modify any files yourself.`;
  const r = await runClaude({ cwd: GOLDEN, prompt, kenwise: true, maxTurns: 200, logFile: path.join(WORK, 'survey.log.jsonl') });
  const cards = fs.existsSync(path.join(GOLDEN, '.kenwise/cards')) ? fs.readdirSync(path.join(GOLDEN, '.kenwise/cards'), { recursive: true }).length : 0;
  console.log(JSON.stringify({ survey: { cards, costUsd: r.costUsd, turns: r.turns, usage: r.usage, error: r.error } }, null, 2));
}

async function ab() {
  const reps = Number(opt('reps', '3'));
  const out = path.resolve(opt('out', path.join(here, 'results', `ab-${Date.now()}.jsonl`)));
  const only = opt('tasks', 'all');
  const conds = (opt('conditions', 'baseline,kenwise')).split(',');
  const concurrency = Number(opt('concurrency', '3'));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const logs = path.join(WORK, 'logs');
  fs.mkdirSync(logs, { recursive: true });
  const jobs = [];
  const repStart = Number(opt('rep-start', '1'));
  for (let rep = repStart; rep < repStart + reps; rep++)
    for (const t of tasks) if (only === 'all' || only.split(',').includes(t.id))
      for (const c of conds) jobs.push({ t, c, rep });
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const { t, c, rep } = jobs[next++];
      const id = `${c}-${t.id}-${rep}`;
      const dir = path.join(WORK, 'runs', id);
      copyFixture(dir, c);
      const prompt = t.expectAll
        ? `${t.question}\nDo not modify any files. Use repo-relative paths.`
        : `${t.question}\nDo not modify any files. End your reply with a final line exactly of the form:\nANSWER: <repo-relative path>`;
      const r = await runClaude({ cwd: dir, prompt, kenwise: isKenwise(c), bin: binFor(c), logFile: path.join(logs, `${id}.jsonl`) });
      const m = /ANSWER:\s*`?([^\s`]+)`?/.exec(r.answer);
      const row = { id, task: t.id, condition: c, rep, model: MODEL, correct: t.expectAll ? t.expectAll.every((re) => new RegExp(re).test(r.answer)) : !!m && new RegExp(`^(\\./)?${t.expect}/?$`).test(m[1]), answerPath: m?.[1] ?? null, ...r };
      delete row.answer;
      if (rep > 1 || t !== tasks[0]) { delete row.tools; delete row.mcp; }
      fs.appendFileSync(out, JSON.stringify(row) + '\n');
      console.log(`${id}: correct=${row.correct} cost=$${r.costUsd?.toFixed(4)} turns=${r.turns} calls=${r.calls.length}${r.error ? ' ERROR ' + r.error : ''}`);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  console.log(`results: ${out}`);
}

if (cmd === 'survey') await survey();
else if (cmd === 'ab') await ab();
else console.error('usage: node bench/run.mjs survey|ab --work <dir> [--reps N] [--model sonnet] [--tasks id,id] [--conditions baseline,kenwise] [--out file]');
