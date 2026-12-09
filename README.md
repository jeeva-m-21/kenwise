<p align="center">
  <img src="brand/icon.svg" width="76" height="76" alt="Kenwise">
</p>

<h1 align="center">kenwise</h1>

<p align="center"><b>Know the code your AI wrote.</b></p>

<p align="center">
  <a href="https://www.npmjs.com/package/kenwise"><img src="https://img.shields.io/npm/v/kenwise?color=16a34a&label=npm" alt="npm version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/node-%3E%3D20.11-brightgreen.svg" alt="Node.js >= 20.11">
  <img src="https://img.shields.io/badge/MCP-stdio%20%C2%B7%204%20tools-0ea5e9" alt="MCP stdio 4 tools">
  <img src="https://img.shields.io/badge/tests-204%20passing-16a34a" alt="204 tests passing">
  <img src="https://img.shields.io/badge/network%20listeners-0-64748b" alt="0 network listeners">
</p>

<p align="center">
  <a href="https://kenwise.jeeva.website">Website</a> ·
  <a href="#install">Install</a> ·
  <a href="#benchmarks">Benchmarks</a> ·
  <a href="#mcp-tools">MCP tools</a> ·
  <a href="#commands">Commands</a> ·
  <a href="AGENTS.md">Status board</a>
</p>

<p align="center"><img src="docs/demo.gif" alt="A real terminal session: the omp coding agent (DeepSeek V4.1 Flash) in the documenso repository connects to the kenwise MCP server, calls get_map, and answers how the repository is organized in five bullets from the folder notes." width="85%"></p>
<p align="center"><sub>Real session, recorded in a terminal: <code>omp</code> with DeepSeek V4.1 Flash on documenso. Waits for the model are shortened; nothing else is edited.</sub></p>

---

When an AI coding agent writes most of your code, you lose track of what's in your own repository and why. Kenwise has the agent leave a short note on every folder it touches (what the folder is for and why it exists) and keeps those notes honest:

- **Made-up paths are rejected.** If the agent describes a folder that doesn't exist, the note is refused, with the reason.
- **Notes go out of date with the code.** Kenwise keeps a content fingerprint of the files under each note. When they change, the note is reported as **out of date** instead of being trusted.
- **Missing stays missing.** A folder nobody described is shown as *not described*. Kenwise never writes a description itself.
- **Zero network surface.** Everything runs locally over stdio. Notes live in `.kenwise/cards/*.json` inside your repo, reviewed and versioned with git.

## How it works

<p align="center"><img src="docs/architecture.png" alt="Kenwise architecture: coding agents (Claude Code, Cursor, GitHub Copilot, Windsurf, Aider) call the kenwise MCP server over stdio; its four tools read from the core engine (freshness, repo map, FTS5 search, file index, noise filter), which reads the folder notes in .kenwise/cards, a local SQLite cache and the git working tree; report writes a note; the kenwise CLI uses the same core." width="100%"></p>

```
your agent ──MCP (stdio)──▶ kenwise mcp ──▶ .kenwise/cards/*.json   (in your repo)
                                 │
                                 └── checks every note against the files on disk, on every read
```

1. **The agent reads the map.** `get_map` lists every folder with its status and one-line purpose, plus what needs attention.
2. **It reports what it changed.** After a change, the agent calls `report` with each path's purpose and reason. Paths that don't exist are rejected; the rest are saved with a fingerprint of their files.
3. **Every read is checked.** Whenever a note is read, by any agent session or by you, it's compared with the files as they are now.

You see the same picture in your terminal:

```
$ kenwise status
shop: (the repository itself is not described)
7 folders · 3 up to date · 2 out of date · 2 not described

scripts/       up to date     Deploy and seed scripts
src/           out of date    Application code
  api/         up to date     HTTP routes
  auth/        up to date     Login and sessions
  billing/     out of date    Charges customers through Stripe
  search/      not described
tests/         not described

Needs a look:
  src/ (out of date)
  src/billing/ (out of date)
  src/search/ (not described)
  tests/ (not described)
```

(Real output from a demo repo, after one file in `src/billing/` was edited.)

## Install

You need Node 18+ and git. Inside the repository you want mapped:

```bash
npx kenwise init --agent claude    # writes .mcp.json (and keeps a backup of any existing one)
npx kenwise doctor                 # checks Node, git, the repo, and the agent connection
```

`init` points your agent at `npx -y kenwise mcp`, so there's nothing to install globally. Other agents: `cursor`, `windsurf`, `copilot`, `aider` (only Claude Code is tested end to end).

Restart Claude Code in that repo and approve the server when it asks. To make your agent use Kenwise every time, add this to `CLAUDE.md` (or `AGENTS.md`):

```markdown
For questions about how this repo is organized or where an area or feature lives, call the kenwise get_map tool first (pass path to zoom in). To find a specific file or symbol, search directly.
After changing code, call report describing each folder you created or changed.
```

`npx kenwise remove` restores your agent config exactly as it was.

## Benchmarks

Measured with [`bench/fw.mjs`](bench/README.md): a small agent loop on the Fireworks API (DeepSeek V4.1 Flash) with the same file tools (`list_dir`, `glob`, `grep`, `read_file`) and the same project instructions in every condition. The Kenwise condition adds the real `kenwise mcp` tools and the recommended instruction. The fixture is [documenso](https://github.com/documenso/documenso) at `bcd8407` (3,269 files, 105 folder notes), with 17 tasks graded automatically, 3 runs each. Cost comes from the API's billed token counts. Full method, per-task numbers and limits: [`bench/RESULTS.md`](bench/RESULTS.md).

<p align="center"><img src="docs/benchmark.png" alt="Left: agent cost compared with no Kenwise, all 17 tasks −43% (95% interval −54% to −22%), 6 orientation questions −51% (−61% to −26%), 11 single-file lookups −33% (−50% to +12%). Right: tool calls per orientation question drop from 53 to 15: list_dir 36.6 to 6.6, read_file 12.6 to 4.9, glob and grep 4.1 to 1.8, plus 1.9 Kenwise calls." width="100%"></p>

| Cost vs. the same agent without Kenwise | Result (95% interval) |
|---|---|
| **All 17 tasks** | **−43%** (−54% to −22%) |
| 6 orientation questions ("what is each package for?") | **−51%** (−61% to −26%) |
| 11 single-file lookups ("which file sends the webhook?") | −33% (−50% to +12%), not significant |
| Correct answers | 51/51 (no Kenwise: 50/51) |

- **Where it helps:** orientation. The map now shows what is inside folders that have no note yet, so agents stop listing folders one by one: `list_dir` calls per question fell from 36.6 to 6.6.
- **Lookups:** likely cheaper, not proven. Most of the gain comes from one question where the agent without Kenwise searched for a long time; without that question it is −21%, and the interval still includes zero.
- **Measured and turned off:** preloading the map at session start (`--preload-map`). In the previous round it saved nothing extra on orientation and made lookups 30% more expensive.
- **Limits:** one repository, one model, 3 runs per task; the two multi-question sessions from the previous round were not re-run. The previous round, before the map showed folder contents, measured −16% overall. `kenwise@0.1.0` was 45% *more* expensive than no Kenwise (history in RESULTS.md).

MCP payload (`bench/micro.mjs`, estimated at 4 characters per token):

| | `kenwise@0.1.0` (8 tools, JSON) | Current (4 tools, compact text) |
|---|---:|---:|
| Tool definitions, sent with every request | 995 | 611 |
| `get_map` response | 4,407 | 631 |

## MCP tools

| Tool | What it does |
|---|---|
| *(opt-in)* | `kenwise mcp --preload-map` puts the compact map in the server's MCP instructions, so the agent starts with it. Off by default: in the benchmark it didn't save anything beyond the tools and made single-file lookups about 30% more expensive |
| `get_map` | Compact text map: each folder once, indented, with its one-line purpose; tags only notes that are out of date or missing. A folder without a note shows its file count and first few file names instead. `path` zooms in, `depth` sets the levels |
| `get_folder` | A folder or file note with live status, plus what's inside: files with their exported names, read from the code. `paths` fetches up to 20 at once |
| `find_for_task` | Folders whose notes match a task (SQLite FTS5), plus the 5 files that best match it by name, exported symbols and, more weakly, words in the file |
| `report` | The agent describes what it created or changed (`""` or `"."` is the repository root) |

## Commands

| Command | What it does |
|---|---|
| `kenwise status [--depth n] [--json]` | Every folder, whether its note is up to date, and what needs a look |
| `kenwise doctor` | Checks Node, git, the repository, and whether an agent is connected |
| `kenwise init --agent <name>` | Connects an agent (writes its MCP config; keeps a backup) |
| `kenwise remove` | Restores the agent config files exactly as they were before `init` |
| `kenwise ci [--max-outdated 15%] [--format tap\|junit\|json] [--export]` | Fails a CI build when too many notes are out of date |
| `kenwise migrate` | Moves a legacy `.project/` folder to `.kenwise/` (commit the move afterwards) |
| `kenwise mcp` | The MCP server your agent starts (you don't run this yourself) |

## Agents

| Agent | Status |
|---|---|
| Claude Code | Tested end to end |
| Cursor, Windsurf, GitHub Copilot, Aider | `init --agent <name>` writes their config; not yet tested with the real tools |

## Security & Noise Filtering

- **Path safety:** `report` validates every path against the workspace root (`validateSafePath`) and rejects traversal (`../`), null bytes, and nonexistent paths.
- **Secret exclusion:** `.env*` (except `.example`/`.sample`/`.template`), `.pem`, `.key`, `id_rsa`, `id_ed25519`, `id_ecdsa`, `.pfx`, `.pkcs12`, `credentials.json`, `.git/config`, and `.secret` are filtered out by `isBlacklistedPath`.
- **Noise exclusion:** `.gitignore` rules plus `node_modules`, `dist`/`build`/`.next`, caches, and lockfiles are excluded from scanning and fingerprinting.
- **No network listener:** `kenwise mcp` communicates strictly over stdio.

## Not done yet

- Notes don't include extracted dependencies, routes, or key files yet (extractors exist in `packages/extractors` but aren't wired into `report` yet).
- Fingerprint caching by file `mtime`/size (`get_map` currently hashes tracked files on each read).

See [`AGENTS.md`](AGENTS.md) for the full status board and roadmap.

## Contributing & Development

Pull requests are welcome. Changes in `core`/`daemon`/`cli` follow TDD (tests in `packages/*/src/__tests__/`).

```bash
corepack pnpm install
corepack pnpm build     # TypeScript build of all packages
corepack pnpm test      # vitest (204 tests across 31 files)
corepack pnpm lint
```

| Path | Role |
|---|---|
| `packages/cli` | The `kenwise` command (`orient` alias) |
| `packages/daemon` | The stdio MCP server |
| `packages/core` | Repo scanning, freshness checks, note storage, FTS5 search, report validation, repo summary |
| `packages/schema` | Zod schemas for notes, agent reports, and path security |
| `packages/extractors` | TS/Python AST & graph analysis (not wired in yet) |
| `packages/kenwise` | Bundled npm package (`kenwise`) |
| `bench/` | Token and cost A/B benchmarks (`fw.mjs`: Fireworks API; `run.mjs`: Claude Code) |
| `site/` | The static website (deployed on Vercel) |
| `brand/` | Icon, favicon, wordmark, and social card |

## License

MIT. See [`LICENSE`](LICENSE).
