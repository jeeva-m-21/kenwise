# Orient

**Understand the code your AI wrote.**

When an AI coding agent writes most of your code, you lose track of what is in your own repository and why. Orient has the agent leave a short note on every folder it touches (what the folder is for and why it exists) and keeps those notes honest:

- **Notes are checked when they're saved.** If the agent describes a path that doesn't exist, the note is rejected.
- **Notes go out of date when the code does.** If the files under a note change after it was written, Orient marks it out of date instead of trusting it.
- **Missing notes are shown as missing.** A folder nobody described is shown as "not described". Orient never makes up a description.

Everything runs on your machine. The notes live in your repo as JSON under `.project/cards/`, so they travel with the code in git.

Orient has no UI and no server. Your agent talks to it over MCP, and you use the `orient` command in your terminal.

## Install

Orient is not on npm yet, so you install it from source (Node 18+ and git required):

```bash
git clone https://github.com/jeeva-m-21/orient.git
cd orient && corepack pnpm install
corepack pnpm build
```

Then, from the repository you want to map:

```bash
node /path/to/orient/packages/cli/dist/bin.js init --agent claude
```

This writes `.mcp.json` so Claude Code starts Orient automatically. Restart Claude Code in that repo and approve the `orient` server when it asks.

Configs for Cursor, Windsurf, GitHub Copilot and Aider (`--agent cursor`, …) are written too, but have not been tested with those tools yet.

## How it works

```
your agent ──MCP──▶ orient mcp ──▶ .project/cards/*.json  (in your repo, versioned with git)
                        │
                        └── checks every note against the files on disk
```

1. **The agent reads the map first.** `get_map` lists every folder with its status and one-line purpose. `get_folder` / `get_file` return the full note, or say the path is not described yet.
2. **The agent reports what it changed.** After a change, it calls `report` with each path's purpose and reason. Orient rejects paths that don't exist and records the rest, together with a fingerprint of the files under each path.
3. **Orient keeps the notes honest.** On every read, each note is compared against the files as they are now. If they changed, the note is **outdated**.

To make your agent use it every time, add this to your `CLAUDE.md` (or the equivalent for your agent):

```markdown
Before working in this repo, call the orient `get_map` tool.
After changing code, call orient `report` describing each folder you created or changed.
```

### MCP tools

| Tool | What it does |
|---|---|
| `get_map` | Every folder: fresh / outdated / empty / undescribed, its purpose, and what needs attention |
| `get_overview` | The note for the repository as a whole |
| `get_folder`, `get_file` | One path's note with live status, or "undescribed" with a hint |
| `find_for_task` | Notes whose words match a task description |
| `get_conventions` | Conventions recorded for an area |
| `get_impact` | Reverse dependencies for a path (only when import data exists) |
| `report` | The agent describes what it created or changed |

## Commands

| Command | What it does |
|---|---|
| `orient status [--depth n] [--json]` | Every folder, whether its note is up to date, and what needs a look |
| `orient doctor` | Checks Node, git, the repository, and whether an agent is connected |
| `orient init --agent <name>` | Connects an agent (writes its MCP config; keeps a backup) |
| `orient remove` | Restores the agent config files exactly as they were before `init` |
| `orient mcp` | The MCP server your agent runs (you don't run this yourself) |
| `orient ci [--max-outdated 15%] [--disallow-unreported paths] [--format tap\|junit\|json] [--export]` | Fails a CI build when too many notes are out of date. `--export` writes `.project/map.md` and `.project/context.json` |

Example `orient status`:

```
shop: Online store for handmade goods
6 folders · 3 up to date · 1 out of date · 2 not described

src/                    up to date     Application code
  auth/                 up to date     Login and sessions
  billing/              out of date    Charges customers through Stripe
  search/               not described
scripts/                up to date     Deploy and seed scripts
tests/                  not described
```

## Not done yet

- Not published to npm.
- Notes don't include dependencies, line counts, routes or key files yet (the extractors exist in `packages/extractors` but aren't connected).
- Only Claude Code has been tested end to end.

See [`AGENTS.md`](AGENTS.md) for the full status board and the next work.

## Development

```bash
corepack pnpm install
corepack pnpm build     # TypeScript build of all packages
corepack pnpm test      # vitest
corepack pnpm lint
```

| Package | Role |
|---|---|
| `packages/cli` | The `orient` command |
| `packages/daemon` | The MCP server (`createOrientMcpServer`) |
| `packages/core` | Repo scanning, freshness checks, card storage, report validation, the repo summary |
| `packages/schema` | Zod schemas for cards and agent reports |
| `packages/extractors` | TS/Python analysis (not wired in yet) |
| `packages/fixtures` | Test fixtures |

## License

MIT (a `LICENSE` file still needs to be added).
