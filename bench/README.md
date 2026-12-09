# Token benchmark

Does Kenwise save tokens for a coding agent, and what does it cost? This folder holds a repeatable A/B test: the same coding agent answers the same questions about a pinned public repository, with and without Kenwise, and we compare what the API bills.

There are two drivers:
- **`fw.mjs`** (used for [`RESULTS.md`](RESULTS.md)): a small agent loop on the Fireworks API. Both conditions get the same tools (`list_dir`, `glob`, `grep`, `read_file`) and the same system prompt with the fixture's `AGENTS.md`; Kenwise conditions add the real `kenwise mcp` tools and one instruction line. It's cheap (about $0.004 per run with DeepSeek V4.1 Flash) and nothing in the agent is hidden from the measurement.
- **`run.mjs`**: real Claude Code sessions (`claude -p`). Closer to real use, but it costs subscription usage, and Claude Code's instruction-file loading needs the workarounds below.

## Method

- **Fixture:** [documenso](https://github.com/documenso/documenso) at `bcd8407` (3,269 files, 580 folders). It isn't small, the model doesn't know it by heart, and it ships its own `AGENTS.md`, like many real repos.
- **Notes:** one agent run (`survey`) describes the root and every folder up to three levels deep through Kenwise's `report` tool (105 notes, $0.19). The notes are then frozen, so every Kenwise run reads the same map.
- **Tasks** (`tasks.json`): 13 questions with checkable answers.
  - 11 lookups (9 files, 2 folders: "which file sends the webhook request?"), graded by the path on the `ANSWER:` line.
  - 2 orientation questions ("what is each package for?"), graded by required paths in the answer.
- **Conditions:**
  - `baseline`: file tools only; no `.kenwise/` folder.
  - `kenwise-*`: the same, plus the Kenwise MCP server, plus an instruction appended to the fixture's `AGENTS.md`. `fw.mjs` maps each condition name to an instruction (`kenwise-routed` is the one the README recommends) and `--bins` to a Kenwise build.
- **Isolation (`run.mjs`):** every run gets a fresh copy of the fixture and the same flags: `--setting-sources project --strict-mcp-config --no-session-persistence`, a fixed tool list, and `claudeMdExcludes` for any instruction file above the work folder. The Kenwise server gets a sandboxed `HOME`.
- **Metrics:** `fw.mjs` adds up the API's `usage` (prompt, cached and completion tokens) and prices it. `run.mjs` reads the `result` event of `claude -p --output-format stream-json` (input, cache and output tokens, `total_cost_usd`, turns), plus the size of every tool result.

## Claude Code pitfalls (`run.mjs`)

- Claude Code ignores `CLAUDE.md` and `AGENTS.md` in untrusted folders, such as anything under `/tmp`. Runs there never see the instruction to call `get_map`. That's why the work folder is `bench/.work`.
- Inside `/home/jeeva/projects`, the instruction files of every parent folder load too, including this repo's own `AGENTS.md`, which describes Kenwise. `run.mjs` excludes them with `claudeMdExcludes`.
- Claude Code reads a folder's `AGENTS.md` only when it has no `CLAUDE.md`. Writing a `CLAUDE.md` for the Kenwise condition would silently drop the fixture's guidelines from that condition, a fake saving. The instruction is appended to `AGENTS.md` instead.

## Running it

```bash
corepack pnpm build && (cd packages/kenwise && npm run build)
node bench/run.mjs survey                       # once: clone the fixture, write the notes (~$0.20, Claude Code)
node bench/micro.mjs --repo bench/.work/golden  # tool definition and response sizes, latency (no LLM)

# Fireworks A/B (needs FIREWORKS_API_KEY); --budget stops when the results file reaches that spend
node bench/fw.mjs --reps 2 --conditions baseline,kenwise-routed --budget 0.5 --out bench/.work/fw.jsonl
node bench/report.mjs bench/.work/fw.jsonl      # summary table

# Claude Code A/B (uses your Claude subscription, about $0.03 to $0.06 per run with Sonnet)
node bench/run.mjs ab --reps 3
```

To compare against a published release, install it into `bench/.work` (`npm i --prefix bench/.work/v010 kenwise@0.1.0`) and pass `--conditions baseline,kenwise-0.1.0 --bins kenwise-0.1.0=bench/.work/v010/node_modules/kenwise/dist/bin.js`.
