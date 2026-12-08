<p align="center">
  <img src="brand/icon.svg" width="76" height="76" alt="Kenwise">
</p>

<h1 align="center">kenwise</h1>

<p align="center"><b>Know the code your AI wrote.</b></p>

<p align="center">
  <a href="https://orient-smoky.vercel.app">Website</a> ·
  <a href="#install">Install</a> ·
  <a href="#mcp-tools">MCP tools</a> ·
  <a href="AGENTS.md">Status board</a>
</p>

---

When an AI coding agent writes most of your code, you lose track of what's in your own repository and why. Kenwise has the agent leave a short note on every folder it touches (what the folder is for and why it exists) and keeps those notes honest:

- **Made-up paths are rejected.** If the agent describes a folder that doesn't exist, the note is refused, with the reason.
- **Notes go out of date with the code.** Kenwise keeps a fingerprint of the files under each note. When they change, the note is reported as **out of date** instead of being trusted.
- **Missing stays missing.** A folder nobody described is shown as *not described*. Kenwise never writes a description itself.

Everything runs on your machine: no server, no account, no network listener. Notes are JSON files in your repo (`.kenwise/cards/`), so they're reviewed and versioned with the code.

> Kenwise was called **Orient** until December 2026. Repos set up with Orient keep working: Kenwise still reads their `.project/` folder, and `kenwise migrate` moves it to `.kenwise/`. The old `orient` command still works too.

## How it works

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

Kenwise isn't on npm yet, so install from source. You need Node 18+ and git.

```bash
git clone https://github.com/jeeva-m-21/kenwise.git
cd kenwise && corepack pnpm install && corepack pnpm build
cd packages/cli && npm link        # puts `kenwise` on your PATH
```

Then, inside the repository you want mapped:

```bash
kenwise init --agent claude        # writes .mcp.json (and keeps a backup of any existing one)
kenwise doctor                     # checks Node, git, the repo, and the agent connection
```

Restart Claude Code in that repo and approve the server when it asks. To make your agent use Kenwise every time, add this to `CLAUDE.md`:

```markdown
Before working in this repo, call the kenwise get_map tool.
After changing code, call report describing each folder you created or changed.
```

`kenwise remove` restores your agent config exactly as it was.

## MCP tools

| Tool | What it does |
|---|---|
| `get_map` | Every folder: up to date, out of date, empty or not described, its purpose, and what needs attention |
| `get_folder`, `get_file` | One path's note with live status, or "not described" with a hint |
| `report` | The agent describes what it created or changed |
| `get_overview` | The note for the repository as a whole |
| `find_for_task` | Notes whose words match a task description |
| `get_conventions` | Conventions recorded for an area |
| `get_impact` | Reverse dependencies for a path (only when import data exists) |

## Commands

| Command | What it does |
|---|---|
| `kenwise status [--depth n] [--json]` | Every folder, whether its note is up to date, and what needs a look |
| `kenwise doctor` | Checks Node, git, the repository, and whether an agent is connected |
| `kenwise init --agent <name>` | Connects an agent (writes its MCP config; keeps a backup) |
| `kenwise remove` | Restores the agent config files exactly as they were before `init` |
| `kenwise ci [--max-outdated 15%] [--format tap\|junit\|json] [--export]` | Fails a CI build when too many notes are out of date |
| `kenwise migrate` | Moves an Orient repo's `.project/` folder to `.kenwise/` (commit the move afterwards) |
| `kenwise mcp` | The MCP server your agent starts (you don't run this yourself) |

## Agents

| Agent | Status |
|---|---|
| Claude Code | Tested end to end |
| Cursor, Windsurf, GitHub Copilot, Aider | `init --agent <name>` writes their config; not yet tested with the real tools |

## Not done yet

- Not published to npm (a single `npx` package is next).
- An agent can't yet describe the repository root itself.
- Notes don't include dependencies, routes or key files yet (extractors exist in `packages/extractors` but aren't connected).

See [`AGENTS.md`](AGENTS.md) for the full status board and next work.

## Development

```bash
corepack pnpm install
corepack pnpm build     # TypeScript build of all packages
corepack pnpm test      # vitest
corepack pnpm lint
```

| Path | Role |
|---|---|
| `packages/cli` | The `kenwise` command |
| `packages/daemon` | The MCP server |
| `packages/core` | Repo scanning, freshness checks, note storage, report validation, the repo summary |
| `packages/schema` | Zod schemas for notes and agent reports |
| `packages/extractors` | TS/Python analysis (not wired in yet) |
| `site/` | The website (static, deployed on Vercel) |
| `brand/` | Icon, favicon, wordmark and social card |

## License

MIT (a `LICENSE` file still needs to be added).
