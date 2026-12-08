# AGENTS.md: Kenwise (formerly Orient) status board and working guide

> Read this first. It is the **source of truth for what actually works today**.
> `PRD.md`, `ARCHITECTURE.md`, `DESIGN.md`, `backlog.md` and `gemini.md` describe the
> intended design; many items there are marked done but were never wired into the running product.
> When they disagree with this file, trust this file and the code.
>
> Last updated: 2026-12-08 · Branch: `main` · Repo is **public**: `jeeva-m-21/kenwise` (moved from `jeeva-m-21/orient`, which will be deleted).
>
> **Renamed to Kenwise on 2026-12-08**, including the internals: packages are `@kenwise/*`, notes live in `.kenwise/`, the cache in `~/.config/kenwise`, and `init` writes an MCP entry named `kenwise`. Orient repos keep working (see the "Old Orient repos" row). Deliberately unchanged: internal identifiers (`createOrientMcpServer`, `OrientDatabase`, `orientDb`), card ids `orient:<path>` stored in existing notes, and the `orient` bin alias.
>
> **Agent-only since 2026-12-08:** the web UI (`packages/web`) and the HTTP server (`daemon/src/lifecycle.ts`, Fastify, SSE) were removed at the user's request. Kenwise is the CLI (`kenwise`, alias `orient`) plus the MCP server. The UI is in git history (commit `36791bf` and earlier) if it is ever wanted back.
>
> New session? Read `HANDOFF.md` for the latest session's state and open items, then this file.

---

## 1. What Kenwise is (one paragraph)

A local tool for developers whose code was largely written by AI agents. The coding agent connects
over MCP (`kenwise mcp`, stdio) and writes **cards** (short notes on what a folder or file is for and why
it exists) with the `report` tool. Cards are stored as JSON in `<repo>/.kenwise/cards/`. On every read,
Kenwise checks each card against the files on disk: **Fresh**, **Outdated** (code changed since), or
**Unknown**; folders with no card are **undescribed**. Kenwise never invents descriptions. Humans
use `kenwise status` in the terminal. There is no UI and no network server.

---

## 2. Status board

Legend: ✅ works end-to-end and verified in a real repo · 🟡 partial · 🔴 mock/broken · ⚪ not started

### Core loop
| Area | Status | Notes |
|---|---|---|
| `kenwise init --agent claude` | ✅ | Writes `.mcp.json` (server key `kenwise`, replacing an old `orient` entry) with absolute `node` + CLI path. Other agents (cursor, windsurf, copilot, aider): 🟡 config written, not verified with the real tools |
| Agent `report` creates/updates cards | ✅ | Creates skeleton card if missing; applies verified items, rejects paths that don't exist |
| Fresh / Outdated detection | ✅ | Content fingerprint of files under the path at report time (`meta.anchor.tree`), recomputed on **every** MCP read and in `status`/`ci` (`core/src/freshness.ts`) |
| Cards written by another session show up | ✅ | Each read reloads the cards from disk (each agent session runs its own `kenwise mcp`) |
| `get_map` MCP tool | ✅ | Every folder with status fresh/outdated/empty/undescribed + purpose + needsAttention (`core/src/repoSummary.ts`) |
| `get_folder` / `get_file` | ✅ | Live status; an existing path with no card returns `status: "undescribed"` + hint (not an error); a non-existent path is an error |
| `kenwise status` | ✅ | Plain-text folder map with statuses (`--json`, `--depth`) |
| `kenwise doctor` | ✅ | node, git, is-a-git-repo (fail), agent configured (warn; accepts `kenwise` or old `orient` keys) |
| `kenwise ci` | ✅ | Uses live freshness. `--export` writes `map.md` + `context.json` into the data folder. It used to **overwrite the repo's AGENTS.md**: fixed, with a regression test |
| `kenwise remove` | ✅ | Verified 2026-12-08: restores/deletes `.mcp.json` exactly |
| Per-repo cache DB | ✅ | `~/.config/kenwise/repos/<name>-<hash>/kenwise.db` (rebuildable); durable store is `.kenwise/cards/*.json` |
| MCP `get_overview`, `find_for_task`, `get_conventions`, `get_impact` | 🟡 | Work against stored cards; `get_impact` needs import edges, which nothing computes yet |

| `kenwise` command | ✅ | Bin next to the `orient` alias in `packages/cli/package.json`; `cd packages/cli && npm link` puts it on PATH (verified) |
| Old Orient repos | ✅ | `core/src/dataDir.ts`: a repo with `.project/cards` and no `.kenwise` keeps using `.project`; `kenwise migrate` renames `.project` → `.kenwise`; `remove` finds a manifest in either folder. Verified end to end 2026-12-08 on a copy of an Orient demo repo |
| Describing the repo root | ✅ | `report` accepts `""`, `"."` or `"./"` for the root (`normalizeReportPath` in `core/src/validator.ts`); stored once as `_root.json`. Verified with a real MCP client; `../x`, `.git`, `.env` still rejected |

### Card content (`derived` fields)
| Field | Status |
|---|---|
| `fileCount`, `languages`, test-file detection | ✅ computed when the card is created (not refreshed after) |
| `loc`, `dependsOn`, `usedBy`, `surface` (routes/exports/env/ports), `keyFiles`, TODO count | 🔴 never computed. Extractors exist in `packages/extractors` (TS/Python AST, import graph) but are **not wired** |

### Quality gates
| Gate | Status |
|---|---|
| `corepack pnpm build` / `test` (172 unit tests) / `lint` | ✅ all green |
| Real MCP end-to-end | ✅ Verified 2026-12-08 with the MCP SDK client over stdio on a scratch clone: two separate sessions, report → read back in the other session → edit a file → `Outdated`; nonexistent path rejected; undescribed folder reported |

### Not started / aspirational (described in docs, not in product)
⚪ Five-hash staleness engine in the live path (`core/src/staleness.ts` exists, unused) · ⚪ file watcher (`core/src/watcher.ts` unused) · ⚪ cold-start card generation (`core/src/generator.ts`, `bootstrap.ts` unused) · ⚪ npm publishing

---

## 3. Prioritized next work (highest ROI first)

1. **Publish to npm**: prepared, not published. `packages/kenwise` is the publishable package `kenwise` (name free on npm as of 2026-12-08): `build.mjs` compiles the workspace and bundles cli+daemon+core+schema into `dist/bin.js` with esbuild; real dependencies stay external. When installed from npm, `init` writes `npx -y kenwise mcp`. Verified by installing the packed tarball into a scratch prefix and running init → MCP report/get_map → status/doctor. **Before publishing:** add a `LICENSE` (the user decides the holder name; package.json says MIT), `npm login`, then `cd packages/kenwise && npm publish` (prepack rebuilds). After publishing, switch the README and `site/` install steps to `npx kenwise init --agent claude`. Later: consider `node:sqlite` instead of `better-sqlite3` (native build).
2. **Performance**: every MCP read re-fingerprints the cards' files (the root card hashes the whole repo). Cache fingerprints by file mtime/size.
3. **Wire extractors into derived data** (`packages/extractors`): `keyFiles`, `dependsOn/usedBy`, `surface.exports/routes`.
4. Use `core/src/search.ts` (BM25) in `find_for_task` instead of word matching.
5. Verify `kenwise init` for Cursor / Windsurf / Copilot / Aider against their real config locations.
6. Deferred by the user (2026-12-08): learning features ("start here" reading path, "since you last looked").

---

## 4. How to work in this repo

```bash
corepack pnpm install          # pnpm is NOT on PATH here; always use `corepack pnpm`
corepack pnpm build            # tsc -b for all packages
corepack pnpm test             # vitest, all packages (~10 s)
corepack pnpm lint
```

Run it on a real repo **without polluting it or your config**:
```bash
S=$(mktemp -d); git clone -q /path/to/some/repo $S/repo; cd $S/repo
HOME=$S/home node /path/to/kenwise/packages/cli/dist/bin.js init --agent claude
HOME=$S/home node /path/to/kenwise/packages/cli/dist/bin.js status         # folder map with statuses
HOME=$S/home node /path/to/kenwise/packages/cli/dist/bin.js mcp            # MCP stdio server (what agents run)
```
`report` writes `.kenwise/cards/` into the target repo, so use a scratch clone when testing.

Rules that keep things working:
- **TDD**: add/adjust a failing vitest test first (tests live in `packages/*/src/__tests__/`).
- **No fake data in the product.** If data isn't computed, hide the UI slot or say "not described". Never ship placeholder numbers.
- After changing `core`/`daemon`/`cli`, run `corepack pnpm build`: the CLI runs from `dist/`, and packages import each other's `dist/` (tests of `daemon` use the built `core`).
- `noUncheckedIndexedAccess` is on: index access returns `T | undefined`.
- Shell gotcha: don't put a `pkill -f`/`pgrep -f` pattern and the command it matches in the same shell line: it kills its own shell (exit 144).
- Security invariants: no network listener; `report` only accepts paths that exist in the repo; any new file read must go through `validateSafePath` + `isBlacklistedPath`.
- Repo is **public**: never commit secrets; commit/push only when the user asks.
- Vercel: `vercel link` writes `site/.env.local` (an OIDC token). It is gitignored and `.vercelignore`d; delete it, a static site does not need it.
- Pushing from this machine: the shell's fine-grained token (`GH_TOKEN` = `GITHUB_TOKEN` = `GITHUB_PERSONAL_ACCESS_TOKEN`) can push and create repos but **cannot** change repo settings (rename, topics: 403). Push with
  `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push`.
- Remotes: `origin` = `jeeva-m-21/kenwise` (use this). `orient-old` = the old repo, which the user will delete: never push there.

---

## 5. Code map (where things are)

| Path | What |
|---|---|
| `packages/schema/src/card.ts`, `contracts.ts` | Zod schemas: `Card`, `Report` (agent payload), events |
| `packages/core/src/repoMap.ts` | `buildRepoTree`, `createSkeletonCard`, `getRepoDatabasePath`, `isTestFile` |
| `packages/core/src/freshness.ts` | `fingerprintPath`, `computeCardFreshness` |
| `packages/core/src/dataDir.ts` | Data folder (`.kenwise`, legacy `.project`), user config dir, `migrateLegacyDataDir` |
| `packages/core/src/durableCards.ts` | `.kenwise/cards/*.json` read/write + history |
| `packages/core/src/db.ts` | SQLite cache (`better-sqlite3`), `rebuildDatabaseCache` |
| `packages/core/src/validator.ts` | Report hard-gate (path existence, sanitization) |
| `packages/core/src/concurrency.ts` | `applyCardUpdate` (OCC + per-path mutex) |
| `packages/core/src/repoSummary.ts` | `summarizeRepoMap`, `formatRepoSummary` (used by `get_map` and `kenwise status`) |
| `packages/daemon/src/mcp.ts` | MCP server + tools; live freshness on reads; `report` handler |
| `packages/cli/src/bin.ts` | `kenwise` (alias `orient`) status|doctor|mcp|ci|init|remove|migrate |
| `packages/cli/src/commands.ts` | `getRepoStatus`, `loadLiveCards`, `runDoctor`, `runCiCheck` |
| `packages/cli/src/adapters.ts` | Agent config writers (`kenwise init`); `mcpLaunchFor` picks `npx -y kenwise mcp` vs. absolute node + CLI path |
| `packages/kenwise/` | The npm package (`build.mjs` bundles; `npm pack` / `npm publish` from here; `corepack pnpm pack:npm` from the root) |
| `site/` | Website (static, no build). Rules in `site/DESIGN.md` |
| `brand/` | Icon set, favicons, wordmark, social card. Rules in `brand/README.md` |

---

## 6. In-flight work

| Item | Status |
|---|---|
| Kenwise brand (`brand/`) | done: folder + k + green status dot; colour, inverse, mono, 16px variant, favicons, wordmark, social card |
| Website (`site/`) | done: Langfuse-inspired rebuild (Geist + Geist Mono + Archivo, Lucide sprite, real demo-repo output, interactive out-of-date demo). Verified at 1440 and mobile widths: no console errors, no overflow. **Live: https://orient-smoky.vercel.app** (deploy: `npx vercel@latest deploy --prod --yes` inside `site/`, then delete `site/.env.local` if it appears). ⚠ The live deployment still links to `github.com/jeeva-m-21/orient`; `main` links to `/kenwise`. Redeploy before the old repo is deleted. `kenwise.vercel.app` belongs to an unrelated quiz app named Kenwise, so the URL stays `orient-smoky` unless the user gets a domain |
| README | done: Kenwise branding, real `status` output, install via `npm link` |
| Repo move | done: everything pushed to `jeeva-m-21/kenwise` `main`. Topics couldn't be set (token 403); the user can set them in the GitHub UI |
| Rename internals | done 2026-12-08 (see header). README and `site/` text updated; **site not redeployed yet** |

Update this table and §2 when you finish something. Keep entries factual: what you verified, how.
