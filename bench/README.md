# Token benchmark

Does Kenwise save tokens for a coding agent, and what does it cost? This folder holds a repeatable A/B test that runs real Claude Code sessions on a pinned public repository, with and without Kenwise, and compares what the API bills.

Results are in [`RESULTS.md`](RESULTS.md).

## Method

- **Fixture:** [documenso](https://github.com/documenso/documenso) at `bcd8407` (3,269 files, 580 folders). It isn't small, the model doesn't know it by heart, and it ships its own `AGENTS.md`, like many real repos.
- **Notes:** one agent run (`survey`) describes the root and every folder up to three levels deep through Kenwise's `report` tool (105 notes, $0.19). The notes are then frozen, so every Kenwise run reads the same map.
- **Tasks** (`tasks.json`): 13 questions with checkable answers.
  - 9 lookups ("which file sends the webhook request?"), graded by the path on the `ANSWER:` line.
  - 2 folder lookups and 2 orientation questions ("what is each package for?"), graded by required paths in the answer.
- **Conditions:**
  - `baseline`: built-in Read, Grep, Glob and read-only Bash; no `.kenwise/` folder.
  - `kenwise-*`: the same, plus the Kenwise MCP server, plus the README's two-line instruction appended to the fixture's `AGENTS.md`.
- **Isolation:** every run gets a fresh copy of the fixture and the same flags: `--setting-sources project --strict-mcp-config --no-session-persistence`, a fixed tool list, and `claudeMdExcludes` for any instruction file above the work folder. The Kenwise server gets a sandboxed `HOME`.
- **Metrics:** the `result` event of `claude -p --output-format stream-json` (input, cache and output tokens, `total_cost_usd`, turns), plus the size of every tool result.

## Pitfalls found while building it

- Claude Code ignores `CLAUDE.md` and `AGENTS.md` in untrusted folders, such as anything under `/tmp`. Runs there never see the instruction to call `get_map`. That's why the work folder is `bench/.work`.
- Inside `/home/jeeva/projects`, the instruction files of every parent folder load too, including this repo's own `AGENTS.md`, which describes Kenwise. `run.mjs` excludes them with `claudeMdExcludes`.
- Claude Code reads a folder's `AGENTS.md` only when it has no `CLAUDE.md`. Writing a `CLAUDE.md` for the Kenwise condition would silently drop the fixture's guidelines from that condition, a fake saving. The instruction is appended to `AGENTS.md` instead.

## Running it

```bash
corepack pnpm build && (cd packages/kenwise && npm run build)
node bench/run.mjs survey                     # once: clone the fixture, write the notes (~$0.20)
node bench/run.mjs ab --reps 3                # baseline vs the local build
node bench/report.mjs bench/.work/ab-*.jsonl  # summary table
node bench/micro.mjs --repo bench/.work/golden  # tool schema and response sizes, latency (no LLM)
```

To compare against a published release, install it into `bench/.work` and pass `--conditions baseline,kenwise-0.1.0 --bins kenwise-0.1.0=<path to its dist/bin.js>`.

The runs use your Claude Code login (`claude -p`) and count against its usage: about $0.03 to $0.06 per run with Sonnet.
