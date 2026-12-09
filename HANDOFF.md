# Handoff: Kenwise (formerly Orient)

Last session: 2026-12-08. Status refreshed 2026-12-09. Read this first, then `AGENTS.md` (status board, commands, rules, code map).

## Where things are

| What | Where |
|---|---|
| Code | `github.com/jeeva-m-21/kenwise`, branch `main` (public). Local clone: `/home/jeeva/projects/orient` (folder not renamed) |
| Old repo | `github.com/jeeva-m-21/orient`: the user will delete it. Local remote `orient-old`. **Never push there.** |
| Website | https://orient-smoky.vercel.app (Vercel project `orient`, static, deployed from `site/`) |
| Brand | `brand/` (icon set, favicons, wordmark, social card; rules in `brand/README.md`) |
| npm | `kenwise@0.1.0` is published (`latest`), maintainer `jeeva_4772`. Source: `packages/kenwise` |

## What the product is now

An agent-only tool: the `kenwise` CLI (alias `orient`) plus an MCP server over stdio. There is no UI and no network server. The coding agent calls:
- `get_map` to see every folder's status;
- `report` to describe the folders it changed.

Kenwise rejects made-up paths. On every read it checks each note against the files and marks it out of date when they no longer match. Humans run `kenwise status`. Details are in `README.md` and `AGENTS.md`.

## Done this session (all verified)

1. **Agent-only conversion** (commit 528fe32).
   - Removed: the web UI and the Fastify server.
   - Added: `get_map`, live freshness on every read, `kenwise status`, and new `doctor` checks.
   - Fixed: `ci` used to overwrite `AGENTS.md`.
   - Checked with a real end-to-end run: an MCP SDK client over stdio, two separate sessions.
2. **Rebrand to Kenwise.**
   - The icon is a folder holding a "k", with a green dot that shows status.
   - `kenwise` bin alias added (`cd packages/cli && npm link` works).
3. **Website rebuilt** in a Langfuse-inspired style.
   - Every snippet on the page is real output from a demo repo.
   - Checked at desktop and mobile widths: no console errors, no overflow; the shortcuts and copy button work.
4. **README rewritten.**
5. **Moved to the new repo** `jeeva-m-21/kenwise`. Everything is pushed to `main`.
6. **Renamed the internals.**
   - Packages are `@kenwise/*`; notes live in `.kenwise/`; the cache is in `~/.config/kenwise`; `init` writes a `kenwise` MCP entry, replacing an old `orient` one.
   - Old Orient repos keep working (`core/src/dataDir.ts`), and the new `kenwise migrate` moves `.project/` to `.kenwise/`.
   - Verified end to end with the MCP SDK client on a new repo and on a copy of an Orient repo: init, report, read, migrate, read again, remove.

Gates: `corepack pnpm build`, `test` (30 files, 172 tests) and `lint` all pass.

## Open, in priority order

1. ~~Redeploy the site~~: done 2026-12-08 (live links point to `/kenwise`). Old note: The live deployment still links to `/orient` and says `.project/`, while `main` links to `/kenwise` and says `.kenwise/`. Do this before the old repo is deleted. Run `cd site && npx vercel@latest deploy --prod --yes`, then `rm -f .env.local`. Then check that `curl -s https://orient-smoky.vercel.app/ | grep -c jeeva-m-21/kenwise` prints 8. (The user interrupted the last redeploy, so ask before deploying.)
2. ~~Finish the rename of the internals~~: done (see below).
3. ~~The repo root can't be described~~: done. `report` accepts `""`, `"."` or `"./"`.
4. ~~Publish to npm~~: done 2026-12-08. `kenwise@0.1.0` is `latest` (npm also lists a `0.0.0-stage` placeholder from the first publish; leave it). Verified 2026-12-09 with a clean `npx -y kenwise@0.1.0` in a scratch repo: `init --agent claude` writes `.mcp.json` (`npx -y kenwise mcp`) and `status` works. MIT `LICENSE` (holder `jeeva-m-21`) is in the repo root and the package.
   - Done 2026-12-09: LICENSE files committed; README and site install steps switched to `npx kenwise`; the "Orient is now Kenwise" banner and Orient mentions removed from the site and README; favicon links cache-busted (`?v=kenwise2`); unknown `--agent` crash fixed (`resolveAgents` in `cli/src/adapters.ts`, with tests; `claude-code` is an alias for `claude`). Package bumped to 0.1.1; publish it with `cd packages/kenwise && npm publish` (npm may ask for 2FA in the browser).
5. **Things only the user can do:**
   - **Repo topics.** Setting them returns 403 because the token lacks the Administration permission. Suggested topics: mcp, model-context-protocol, ai-agents, claude-code, developer-tools, cli, typescript.
   - **Delete the old repo** once the site is redeployed.

## Gotchas

- `pnpm` is not on PATH: use `corepack pnpm`. Packages import each other's `dist/`, so build before running tests that cross packages.
- Pushing: the shell token can push and create repos, but it can't change repo settings. Push with: `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push`
- Don't put a `pkill -f` pattern in the same shell line as the command it matches: the shell kills itself (exit 144).
- `vercel` writes `site/.env.local` (an OIDC token). Delete it, and never commit it.
- `kenwise.vercel.app` belongs to an unrelated quiz app also called Kenwise. The user knows about the name clash and kept the name.
- The site makes no external requests (CSP in `site/vercel.json`) and has no build step. The icon sprite is inlined in `site/index.html`. The design rules are in `site/DESIGN.md`. Re-capture the demo output if the CLI output changes: the demo repo is described in `site/DESIGN.md`, and the scripts were in a scratchpad that is now gone, so rebuild them from that description.
- The repo is public: no secrets. Commit and push only when the user asks.
