# AGENTS.md: Kenwise (formerly Orient) status board and working guide

> Read this first. It is the **source of truth for what actually works today**.
> `PRD.md`, `ARCHITECTURE.md`, `DESIGN.md`, `backlog.md` and `gemini.md` describe the
> intended design; many items there are marked done but were never wired into the running product.
> When they disagree with this file, trust this file and the code.
>
> Last updated: 2026-12-08 · Branch: `main` · Repo is **public**: `jeeva-m-21/kenwise` (moved from `jeeva-m-21/orient`, which will be deleted).
>
> **Renamed to Kenwise on 2026-12-08.** Done: brand (`brand/`), website (`site/`), README, new GitHub repo `jeeva-m-21/kenwise`, a `kenwise` bin alias next to `orient`. Not yet renamed: package names (`@orient/*`), the `.project/` folder, the MCP server key `orient` written by `init`, `~/.config/orient`, CLI help text.
>
> **Agent-only since 2026-12-08:** the web UI (`packages/web`) and the HTTP server (`daemon/src/lifecycle.ts`, Fastify, SSE) were removed at the user's request. Orient is now the `orient` CLI plus the MCP server. The UI is in git history (commit `36791bf` and earlier) if it is ever wanted back.

---

## 1. What Orient is (one paragraph)

A local tool for developers whose code was largely written by AI agents. The coding agent connects
over MCP (`orient mcp`, stdio) and writes **cards** (short notes on what a folder or file is for and why
it exists) with the `report` tool. Cards are stored as JSON in `<repo>/.project/cards/`. On every read,
Orient checks each card against the files on disk: **Fresh**, **Outdated** (code changed since), or
**Unknown**; folders with no card are **undescribed**. Orient never invents descriptions. Humans
use `orient status` in the terminal. There is no UI and no network server.

---

## 2. Status board

Legend: ✅ works end-to-end and verified in a real repo · 🟡 partial · 🔴 mock/broken · ⚪ not started

### Core loop
| Area | Status | Notes |
|---|---|---|
| `orient init --agent claude` | ✅ | Writes `.mcp.json` with absolute `node` + CLI path. Other agents (cursor, windsurf, copilot, aider): 🟡 config written, not verified with the real tools |
| Agent `report` creates/updates cards | ✅ | Creates skeleton card if missing; applies verified items, rejects paths that don't exist |
| Fresh / Outdated detection | ✅ | Content fingerprint of files under the path at report time (`meta.anchor.tree`), recomputed on **every** MCP read and in `status`/`ci` (`core/src/freshness.ts`) |
| Cards written by another session show up | ✅ | Each read reloads `.project/cards` (each agent session runs its own `orient mcp`) |
| `get_map` MCP tool | ✅ | Every folder with status fresh/outdated/empty/undescribed + purpose + needsAttention (`core/src/repoSummary.ts`) |
| `get_folder` / `get_file` | ✅ | Live status; an existing path with no card returns `status: "undescribed"` + hint (not an error); a non-existent path is an error |
| `orient status` | ✅ | Plain-text folder map with statuses (`--json`, `--depth`) |
| `orient doctor` | ✅ | node, git, is-a-git-repo (fail), agent configured (warn) |
| `orient ci` | ✅ | Uses live freshness. `--export` writes `.project/map.md` + `.project/context.json`. It used to **overwrite the repo's AGENTS.md**: fixed, with a regression test |
| `orient remove` | ✅ | Verified 2026-12-08: restores/deletes `.mcp.json` exactly |
| Per-repo cache DB | ✅ | `~/.config/orient/repos/<name>-<hash>/orient.db`; durable store is `.project/cards/*.json` |
| MCP `get_overview`, `find_for_task`, `get_conventions`, `get_impact` | 🟡 | Work against stored cards; `get_impact` needs import edges, which nothing computes yet |

### Card content (`derived` fields)
| Field | Status |
|---|---|
| `fileCount`, `languages`, test-file detection | ✅ computed when the card is created (not refreshed after) |
| `loc`, `dependsOn`, `usedBy`, `surface` (routes/exports/env/ports), `keyFiles`, TODO count | 🔴 never computed. Extractors exist in `packages/extractors` (TS/Python AST, import graph) but are **not wired** |

### Quality gates
| Gate | Status |
|---|---|
| `corepack pnpm build` / `test` (158 unit tests) / `lint` | ✅ all green |
| Real MCP end-to-end | ✅ Verified 2026-12-08 with the MCP SDK client over stdio on a scratch clone: two separate sessions, report → read back in the other session → edit a file → `Outdated`; nonexistent path rejected; undescribed folder reported |

### Not started / aspirational (described in docs, not in product)
⚪ Five-hash staleness engine in the live path (`core/src/staleness.ts` exists, unused) · ⚪ file watcher (`core/src/watcher.ts` unused) · ⚪ cold-start card generation (`core/src/generator.ts`, `bootstrap.ts` unused) · ⚪ npm publishing

---

## 3. Prioritized next work (highest ROI first)

1. **Publish to npm** as one package (bundle cli+daemon+core+schema), so `.mcp.json` can say `npx <pkg> mcp` instead of an absolute path. Consider `node:sqlite` instead of `better-sqlite3` (native build). Add a LICENSE first.
2. **Performance**: every MCP read re-fingerprints the cards' files (the root card hashes the whole repo). Cache fingerprints by file mtime/size.
3. **Wire extractors into derived data** (`packages/extractors`): `keyFiles`, `dependsOn/usedBy`, `surface.exports/routes`.
4. Use `core/src/search.ts` (BM25) in `find_for_task` instead of word matching.
5. Verify `orient init` for Cursor / Windsurf / Copilot / Aider against their real config locations.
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
HOME=$S/home node /path/to/orient/packages/cli/dist/bin.js init --agent claude
HOME=$S/home node /path/to/orient/packages/cli/dist/bin.js status         # folder map with statuses
HOME=$S/home node /path/to/orient/packages/cli/dist/bin.js mcp            # MCP stdio server (what agents run)
```
`report` writes `.project/cards/` into the target repo, so use a scratch clone when testing.

Rules that keep things working:
- **TDD**: add/adjust a failing vitest test first (tests live in `packages/*/src/__tests__/`).
- **No fake data in the product.** If data isn't computed, hide the UI slot or say "not described". Never ship placeholder numbers.
- After changing `core`/`daemon`/`cli`, run `corepack pnpm build`: the CLI runs from `dist/`, and packages import each other's `dist/` (tests of `daemon` use the built `core`).
- `noUncheckedIndexedAccess` is on: index access returns `T | undefined`.
- Shell gotcha: don't put a `pkill -f`/`pgrep -f` pattern and the command it matches in the same shell line: it kills its own shell (exit 144).
- Security invariants: no network listener; `report` only accepts paths that exist in the repo; any new file read must go through `validateSafePath` + `isBlacklistedPath`.
- Repo is **public**: never commit secrets; commit/push only when the user asks.
- Vercel: `vercel link` writes `site/.env.local` (an OIDC token). It is gitignored and `.vercelignore`d; delete it, a static site does not need it.
- Pushing from this machine: the shell's `GH_TOKEN`/`GITHUB_TOKEN` is a fine-grained token without write access here. Push with
  `env -u GH_TOKEN -u GITHUB_TOKEN git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push`.

---

## 5. Code map (where things are)

| Path | What |
|---|---|
| `packages/schema/src/card.ts`, `contracts.ts` | Zod schemas: `Card`, `Report` (agent payload), events |
| `packages/core/src/repoMap.ts` | `buildRepoTree`, `createSkeletonCard`, `getRepoDatabasePath`, `isTestFile` |
| `packages/core/src/freshness.ts` | `fingerprintPath`, `computeCardFreshness` |
| `packages/core/src/durableCards.ts` | `.project/cards/*.json` read/write + history |
| `packages/core/src/db.ts` | SQLite cache (`better-sqlite3`), `rebuildDatabaseCache` |
| `packages/core/src/validator.ts` | Report hard-gate (path existence, sanitization) |
| `packages/core/src/concurrency.ts` | `applyCardUpdate` (OCC + per-path mutex) |
| `packages/core/src/repoSummary.ts` | `summarizeRepoMap`, `formatRepoSummary` (used by `get_map` and `orient status`) |
| `packages/daemon/src/mcp.ts` | MCP server + tools; live freshness on reads; `report` handler |
| `packages/cli/src/bin.ts` | `orient status|doctor|mcp|ci|init|remove` |
| `packages/cli/src/commands.ts` | `getRepoStatus`, `loadLiveCards`, `runDoctor`, `runCiCheck` |
| `packages/cli/src/adapters.ts` | Agent config writers (`orient init`) |

---

## 6. In-flight work

| Item | Owner | Status |
|---|---|---|
| Landing page `site/` | done | **Card catalog** design (chosen through the impeccable skill; contract in `.impeccable/surfaces/site-index-html.md`, product facts in `PRODUCT.md`, visual system in `site/DESIGN.md`). Static, no build, no external requests; self-hosted fonts (`site/fonts`, OFL). Hero has a working "Copy setup" button and a live demo that stamps a note OUT OF DATE. Screenshots are the **real app** in light theme on a seeded demo repo (re-capture after UI changes). Verified at 1440, 1200 and 390px (no overflow, no console errors); the impeccable detector's remaining hits are intentional (display numerals, glyph prefixes). **Live: https://orient-smoky.vercel.app** (deploy: `npx vercel@latest deploy --prod` inside `site/`) |
| Agent-only conversion | done (local commit) | UI + HTTP server removed; `get_map`, live freshness, `orient status` added; README rewritten |
| Landing page out of sync | ⚠ open | `site/` still shows UI screenshots and `orient open`. It needs reworking for the agent-only product (show `orient status` output / an agent session instead) |

Update this table and §2 when you finish something. Keep entries factual: what you verified, how.
