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
Before searching files in this repo, always start by calling a kenwise tool: call get_map for architecture/folder questions, or find_for_task for specific file/feature questions.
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

Tested with `omp` (`pi`) + `fireworks/deepseek-v4.1-flash-1017` against no Kenwise (`baseline`):

- **Documenso (`3,269` files, 13 tasks, 13/13 correct):** `-4.9%` total cost (`$0.05267` vs `$0.05541`), `-12.7%` uncached input tokens (`109,573` vs `125,535`), `-33.3%` median input/task (`5,648` vs `8,471`); `-35.3%` cost on orientation tasks.
- **Focusly (`257` files, 4 tasks, 4/4 correct):** `-55.6%` total cost (`$0.00577` vs `$0.01299`), `-69.5%` uncached input tokens (`9,399` vs `30,766`).
- **MCP payload compaction on Documenso (`0.1.0` → current):** schema `-40.8%` (`995 → 589` est. tokens), `get_map({})` `-85.7%` (`4,407 → 631` est. tokens).

## MCP tools

| Tool | What it does |
|---|---|
| `get_map` | Compact text map: each folder once, indented, with its one-line purpose; tags only notes that are out of date or missing, collapses dotfolders at root, and defaults to 2 levels (`path` zooms in, `depth` 1–6) |
| `get_folder` | The note for one folder or file, with live status, or `"not described"` with a hint |
| `find_for_task` | Porter-stemmed SQLite FTS5 BM25 search across folder notes |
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
