<p align="center">
  <img src="https://raw.githubusercontent.com/jeeva-m-21/kenwise/main/brand/icon-192.png" width="72" height="72" alt="Kenwise">
</p>

<h1 align="center">kenwise</h1>

<p align="center"><b>Know the code your AI wrote.</b></p>

<p align="center">
  <a href="https://www.npmjs.com/package/kenwise"><img src="https://img.shields.io/npm/v/kenwise?color=16a34a&label=npm" alt="npm version"></a>
  <a href="https://github.com/jeeva-m-21/kenwise/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/node-%3E%3D20.11-brightgreen.svg" alt="Node.js >= 20.11">
  <img src="https://img.shields.io/badge/MCP-stdio%20%C2%B7%204%20tools-0ea5e9" alt="MCP stdio 4 tools">
  <img src="https://img.shields.io/badge/network%20listeners-0-64748b" alt="0 network listeners">
</p>

<p align="center"><img src="https://raw.githubusercontent.com/jeeva-m-21/kenwise/main/docs/demo.gif" alt="A real terminal session: a coding agent in the documenso repository calls the kenwise get_map tool and answers how the repository is organized from the folder notes." width="85%"></p>

Your coding agent leaves a short note on every folder it touches: what the folder is for and why it exists. Kenwise keeps those notes honest:

- **Made-up paths are rejected.** If the agent describes a folder that doesn't exist, the note is refused.
- **Notes go out of date with the code.** When files under a note change, the note is reported as *out of date* instead of being trusted.
- **Missing stays missing.** A folder nobody described is shown as *not described*. Kenwise never writes a description itself.

Everything runs on your machine: no server, no account, no network listener. Notes are JSON files in your repo (`.kenwise/cards/`), versioned with your code.

## Set up

In the repository you want mapped (Node 20.11+ and git required):

```bash
npx kenwise init --agent claude
```

This adds Kenwise to `.mcp.json` (keeping a backup of anything already there). Restart Claude Code and approve the `kenwise` server. Then tell the agent to use it, in `CLAUDE.md`:

```markdown
For questions about how this repo is organized or where an area or feature lives, call the kenwise get_map tool first (pass path to zoom in). To find a specific file or symbol, search directly.
After changing code, call report describing each folder you created or changed.
```

Check it from your terminal:

```bash
npx kenwise doctor
npx kenwise status
```

```
shop: Online store for handmade goods
7 folders · 3 up to date · 2 out of date · 2 not described

scripts/       up to date     Deploy and seed scripts
src/           out of date    Application code
  billing/     out of date    Charges customers through Stripe
  search/      not described
...
```

`npx kenwise remove` restores your agent config exactly as it was.

## Benchmarks

On a 3,269-file repository with DeepSeek V4.1 Flash (Fireworks), against the same agent without Kenwise (17 tasks, 3 runs each):
- **Overall:** 43% cheaper (95% interval −54% to −22%).
- **Orientation questions** ("what is each package for?"): 51% cheaper; folder listings per question fell from 37 to 7.
- **Finding one specific file:** 33% cheaper on average, but not significant (interval −50% to +12%).

<p align="center"><img src="https://raw.githubusercontent.com/jeeva-m-21/kenwise/main/docs/benchmark.png" alt="Agent cost compared with no Kenwise: all 17 tasks −43%, orientation questions −51%, single-file lookups −33% (not significant). Tool calls per orientation question drop from 53 to 15." width="100%"></p>

One repository, one model: method, limits and raw numbers are in the repository's [`bench/RESULTS.md`](https://github.com/jeeva-m-21/kenwise/blob/main/bench/RESULTS.md).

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
| `kenwise init --agent <claude\|cursor\|windsurf\|copilot\|aider>` | Connects an agent |
| `kenwise remove` | Restores agent config files exactly as they were before `init` |
| `kenwise ci [--max-outdated 15%] [--format tap\|junit\|json]` | Fails a CI build when too many notes are out of date |
| `kenwise migrate` | Moves an Orient repo's `.project/` folder to `.kenwise/` |
| `kenwise mcp` | The MCP server your agent starts |

Claude Code is tested end to end. Cursor, Windsurf, GitHub Copilot and Aider configs are written but not yet tested with the real tools.

Source, issues and the full status: https://github.com/jeeva-m-21/kenwise
