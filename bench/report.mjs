#!/usr/bin/env node
// Summarizes A/B result files (JSONL from run.mjs) into a markdown table.
//   node bench/report.mjs bench/results/a.jsonl [more.jsonl ...]
import fs from 'node:fs';

const rows = process.argv.slice(2).flatMap((f) =>
  fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
);
const ok = rows.filter((r) => r.costUsd != null);
const totalIn = (r) => r.usage.input + r.usage.cacheCreate + r.usage.cacheRead;
const toolChars = (r, pred) => r.calls.filter(pred).reduce((s, c) => s + c.resultChars, 0);
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN;
};
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);

const metrics = {
  runs: (rs) => rs.length,
  'correct %': (rs) => (100 * rs.filter((r) => r.correct).length) / rs.length,
  'cost $ (mean)': (rs) => mean(rs.map((r) => r.costUsd)),
  'input tokens, all (median)': (rs) => median(rs.map(totalIn)),
  'uncached input tokens (median)': (rs) => median(rs.map((r) => r.usage.input + r.usage.cacheCreate)),
  'output tokens (median)': (rs) => median(rs.map((r) => r.usage.output)),
  'turns (median)': (rs) => median(rs.map((r) => r.turns)),
  'tool calls (median)': (rs) => median(rs.map((r) => r.calls.length)),
  'file/search result chars (median)': (rs) => median(rs.map((r) => toolChars(r, (c) => !(c.name.startsWith('mcp__') || c.name.startsWith('kenwise__'))))),
  'kenwise result chars (median)': (rs) => median(rs.map((r) => toolChars(r, (c) => (c.name.startsWith('mcp__') || c.name.startsWith('kenwise__'))))),
  'wall time s (median)': (rs) => median(rs.map((r) => r.durationMs / 1000))
};

const conds = [...new Set(ok.map((r) => r.condition))];
const fmt = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(v < 1 ? 4 : 1));
let md = `| metric | ${conds.join(' | ')} |\n|---|${conds.map(() => '---').join('|')}|\n`;
for (const [name, f] of Object.entries(metrics)) {
  md += `| ${name} | ${conds.map((c) => fmt(f(ok.filter((r) => r.condition === c)))).join(' | ')} |\n`;
}
md += `\nPer task (median cost $ / correct):\n\n| task | ${conds.join(' | ')} |\n|---|${conds.map(() => '---').join('|')}|\n`;
for (const t of [...new Set(ok.map((r) => r.task))]) {
  md += `| ${t} | ${conds
    .map((c) => {
      const rs = ok.filter((r) => r.task === t && r.condition === c);
      return `${fmt(median(rs.map((r) => r.costUsd)))} / ${rs.filter((r) => r.correct).length}/${rs.length}`;
    })
    .join(' | ')} |\n`;
}
const failed = rows.length - ok.length;
if (failed) md += `\n${failed} run(s) produced no result and are excluded.\n`;
console.log(md);
