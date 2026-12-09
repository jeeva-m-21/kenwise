# Handoff: Kenwise (formerly Orient)

Last session: 2026-12-09 (commit `0435965` pushed to `origin/main`). Read this first, then `AGENTS.md` (status board, commands, rules, code map).

## Where things are

| What | Where |
|---|---|
| Code | `github.com/jeeva-m-21/kenwise`, branch `main` (public, at `0435965`). Local clone: `/home/jeeva/projects/orient` (folder not renamed) |
| Old repo | `github.com/jeeva-m-21/orient`: the user will delete it. Local remote `orient-old`. **Never push there.** |
| Website | https://orient-smoky.vercel.app (Vercel project `orient`, static, deployed from `site/`) |
| Brand | `brand/` (icon set, favicons, wordmark, social card; rules in `brand/README.md`) |
| npm | `kenwise@0.1.0` is published (`latest`), maintainer `jeeva_4772`. Source: `packages/kenwise` (`0.1.1` built and ready to publish) |

## What the product is now

An agent-only tool: the `kenwise` CLI (alias `orient`) plus an MCP server over stdio. There is no UI and no network server. The coding agent calls 4 tools:
- `get_map` — compact indented text map (defaults to depth 2 at root, depth 3 under `path`, collapses undescribed subtrees and top-level dotfolders);
- `get_folder` — one folder or file's note with live status (or `"undescribed"` with a hint);
- `find_for_task` — Porter-stemmed SQLite FTS5 BM25 search across folder notes;
- `report` — records folder/file descriptions and rejects nonexistent paths.

Kenwise rejects made-up paths. On every read it checks each note against the files and marks it out of date when they no longer match. Humans run `kenwise status`. Details are in `README.md` and `AGENTS.md`.

## Done this session (`2026-12-09`, commit `0435965`, all verified)

1. **MCP token & latency optimization (`core`, `daemon`, `packages/kenwise`):**
   - Trimmed MCP surface from 8 tools to 4 (removed `get_overview`, `get_file`, `get_conventions`, `get_impact`; `get_folder` covers both folders and files; compact JSON responses).
   - Added `formatAgentMap` (`core/src/repoSummary.ts`) returning an indented plain-text tree, defaulting `get_map` to depth 2 at root (3 under `path`) and collapsing top-level dotfolders unless zoomed or outdated.
   - Added single-pass `fingerprintPaths` (`core/src/freshness.ts`) so `computeCardFreshness` runs one `git ls-files` + `git hash-object` pass across all cards.
   - Wired `find_for_task` to SQLite FTS5 Porter-stemmed BM25 (`initFtsIndex` + `searchTask` in `core/src/search.ts`) with live disk reload and substring fallback.
   - `bench/micro.mjs` on Documenso (105 cards): schema tokens `995 → 589` (`-40.8%`), `get_map({})` `4,407 → 631` est. tokens (`-85.7%`).
2. **Benchmarks (`bench/`), redone 2026-12-09 (uncommitted):**
   - `bench/fw.mjs` is the main harness: a controlled agent loop on Fireworks (DeepSeek V4.1 Flash) with identical file tools in every condition; Kenwise conditions get the real `kenwise mcp` tools. Results and method: `bench/RESULTS.md` (169 runs, $0.77 spent of a $1 budget).
   - Result: orientation questions about **52% cheaper**; single-file lookups roughly break-even (+5%, not significant); overall −17% (95% CI −37% to +23%). `kenwise@0.1.0` was +45% overall and **+98% on lookups**.
   - The recommended instruction is now "routed" (map for orientation, plain search for specific files) in README, npm README, site and the Copilot block `init` writes. Measured better on lookups than "always call a kenwise tool first".
   - **Withdrawn:** the earlier `omp`/`pi` numbers (Documenso −4.9%, Focusly −55.6%): 1 run per task, no Kenwise tool calls recorded, driver not in the repo.
   - **Bug fixed:** `get_map`/`get_folder` with `path: "."` returned an empty map ("0 folders"); now normalized with `normalizeReportPath`. Tests added (189 total).
3. **Open-source README & site polish:**
   - Updated `README.md` and `packages/kenwise/README.md` with shields.io badges, intent-routed `CLAUDE.md` snippet (`get_map` for architecture, `find_for_task` for targeted lookups), benchmark tables, security/noise filtering, and contributing notes.
   - Updated `site/index.html` facts/counts (`4` MCP tools, `184` tests passing).

4. **Round 2 (2026-12-09, uncommitted): three MCP improvements, then a $1.27 benchmark of 228 runs**
   - **`get_folder` shows what's inside:** it lists the files in a folder with their exported names, or a file's exports (`daemon/src/fileIndex.ts`, cached by mtime and size). `paths` fetches up to 20 at once.
   - **`find_for_task` returns files too,** ranked by file name and exported symbols (IDF-weighted, tests and type files demoted). Only 3 of 7 file questions had the right file in the top 5, so the instruction still sends agents to grep for specific files.
   - **Preloaded map is opt-in:** `buildSessionInstructions` puts the map in the MCP server instructions, behind `kenwise mcp --preload-map`. It's off by default because it was +30% on lookups and saved nothing extra on orientation.
   - **Faster tool calls:** the MCP server lists files with one `git ls-files` call instead of the full scanner. `get_folder` 1.3 s → 79 ms, `find_for_task` → 375 ms.
   - **Benchmark:** 19 tasks (6 orientation, 2 six-question sessions), 4 runs each. `fw.mjs` supports `session` tasks.
   - **Result for the default setup:** −16% overall (95% CI −26% to −5%), orientation −31%, lookups at parity, 75/76 correct. Details are in `bench/RESULTS.md`; raw data in `bench/.work/fw-big.jsonl` (gitignored).

Gates (verified 2026-12-09 after round 2): `corepack pnpm build`, `(cd packages/kenwise && npm run build)`, `corepack pnpm test` (**31 files, 200 tests passed**) and `corepack pnpm lint` all exited 0. **Not committed yet.**

## Open, in priority order

1. **Publish `kenwise@0.1.1` to npm:** `0.1.0` is still `latest`; `0.1.1` is built in `packages/kenwise/dist/bin.js` with the unknown `--agent` fix and all 4-tool/FTS5/compact-map optimizations. Run `cd packages/kenwise && npm publish` (npm may prompt for 2FA).
2. **Redeploy `site/` (optional):** live site still shows `8` MCP tools, `176` tests and the old instruction; the working tree has `4`, `200` and the routed instruction. Ask before deploying: `cd site && npx vercel@latest deploy --prod --yes`, then `rm -f .env.local`.
3. **Next performance & accuracy wins:**
   - Cache file `(mtimeMs, size) -> blobHash` in SQLite so `get_map` avoids re-hashing unchanged files on every read (`834–1618 ms` → `<100 ms`).
   - Lookups are still at parity. File search in `find_for_task` needs better ranking (only 3 of 7 right in the top 5) before the instruction can send agents to it instead of grep.
   - Benchmark a second repository and model; sessions need more than 4 runs.
   - Align Windsurf config path check in `packages/cli/src/commands.ts` (`AGENT_CONFIG_FILES` checks `.windsurf/mcp.json`, while `adapters.ts` writes `.windsurf/mcp_config.json`).
4. **Things only the user can do:**
   - **Repo topics:** setting them via token returns 403. Suggested: `mcp`, `model-context-protocol`, `ai-agents`, `claude-code`, `developer-tools`, `cli`, `typescript`.
   - **Delete the old repo** (`jeeva-m-21/orient`) when ready.

## Gotchas

- `pnpm` is not on PATH: use `corepack pnpm`. Packages import each other's `dist/`, so build before running tests that cross packages.
- Pushing: the shell token can push and create repos, but it can't change repo settings. Push with: `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push`
- Don't put a `pkill -f` pattern in the same shell line as the command it matches: the shell kills itself (exit 144).
- `vercel` writes `site/.env.local` (an OIDC token). Delete it, and never commit it.
- `kenwise.vercel.app` belongs to an unrelated quiz app also called Kenwise. The user knows about the name clash and kept the name.
- The site makes no external requests (CSP in `site/vercel.json`) and has no build step. The icon sprite is inlined in `site/index.html`. The design rules are in `site/DESIGN.md`.
- The repo is public: no secrets. Commit and push only when the user asks.
