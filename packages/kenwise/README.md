<p align="center">
  <img src="https://raw.githubusercontent.com/jeeva-m-21/kenwise/main/brand/icon-192.png" width="72" height="72" alt="Kenwise">
</p>

<h1 align="center">kenwise</h1>

<p align="center"><b>Know the code your AI wrote.</b></p>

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
Before working in this repo, call the kenwise get_map tool.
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

## MCP tools

| Tool | What it does |
|---|---|
| `get_map` | Every folder: up to date, out of date, empty or not described, its purpose, and what needs attention |
| `get_folder`, `get_file` | One path's note with live status, or "not described" with a hint |
| `report` | The agent describes what it created or changed (`""` or `"."` is the repository root) |
| `get_overview` | The note for the repository as a whole |
| `find_for_task` | Notes whose words match a task description |
| `get_conventions` | Conventions recorded for an area |
| `get_impact` | Reverse dependencies for a path, when import data exists |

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
