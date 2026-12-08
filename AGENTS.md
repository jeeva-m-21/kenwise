# AGENTS.md: Orient status board and working guide

> Read this first. It is the **source of truth for what actually works today**.
> `PRD.md`, `ARCHITECTURE.md`, `DESIGN.md`, `backlog.md` and `gemini.md` describe the
> intended design; many items there are marked done but were never wired into the running product.
> When they disagree with this file, trust this file and the code.
>
> Last updated: 2026-12-08 · Branch: `feat/real-repo-map` (pushed) · Repo is **public**.

---

## 1. What Orient is (one paragraph)

A local tool for developers whose code was largely written by AI agents. `orient open` starts a
daemon on `127.0.0.1` that serves a web UI mapping the repository (folders, files) with **cards**:
short descriptions of what a folder or file is for and why it exists. Cards are **written by the coding
agent** through an MCP server (`orient mcp`, tool `report`), stored as JSON in `<repo>/.project/cards/`,
and marked **Fresh** or **Outdated** automatically when the code under them changes. Orient never
invents descriptions; folders nobody described are shown as "not described".

---

## 2. Status board

Legend: ✅ works end-to-end and verified in a real repo · 🟡 partial · 🔴 mock/broken · ⚪ not started

### Core loop
| Area | Status | Notes |
|---|---|---|
| `orient open` → real repo tree in UI | ✅ | `/api/tree` via `git ls-files`; noise (deps/build/lockfiles) collapsed; `.project/` hidden |
| Session auth for the UI | ✅ | Token injected as `<meta name="orient-token">` into served `index.html`; Host/Origin guards |
| Agent `report` creates/updates cards | ✅ | Creates skeleton card if missing; applies verified items, rejects hallucinated paths |
| Fresh / Outdated detection | ✅ | Content fingerprint of files under the path at report time (`meta.anchor.tree`), see `core/src/freshness.ts` |
| Cards written by another process show up | ✅ | Daemon reloads `.project/cards` on each API call; UI polls every 10 s + on focus |
| Per-repo cache DB | ✅ | `~/.config/orient/repos/<name>-<hash>/orient.db`; durable store is `.project/cards/*.json` |
| `orient init --agent claude` | ✅ | Writes `.mcp.json` with absolute `node` + CLI path. Other agents (cursor, windsurf, copilot, aider): 🟡 config written, not verified with the real tools |
| `orient remove` | 🟡 | Unit-tested manifest restore; not re-verified after the `.mcp.json` change |
| MCP read tools (`get_overview`, `get_folder`, `get_file`, `get_conventions`, `find_for_task`, `get_impact`) | 🟡 | Work against stored cards; `get_impact`/`find_for_task` quality unverified on real repos |

### Web UI (`packages/web`)
| Screen | Status | Notes |
|---|---|---|
| Explorer (tree + card) | ✅ | Real data; "not described" panel with suggested agent prompt; code preview via `/api/code` |
| Overview | ✅ | Real coverage %, outdated findings, top-level folders, languages, setup guide when empty |
| Inbox | 🟡 | Computed from real cards (outdated, empty, undescribed). "Mark reviewed" is session-only (not persisted) |
| Activity | 🟡 | Derived from cards grouped by agent (last task summary). No live session/step tracking |
| Focus mode, ⌘K palette, theme | ✅ | Palette lists real folders; task search not wired (BM25 exists in core, no API) |
| Container/topology diagram | 🔴 | `components/diagrams/ContainerDiagram.tsx` still has hardcoded nodes; removed from Overview |
| Open in editor | 🟡 | `vscode://file/<abs path>`; VS Code only |

### Card content (`derived` fields)
| Field | Status |
|---|---|
| `fileCount`, `languages`, test-file detection | ✅ computed when the card is created (not refreshed after) |
| `loc`, `dependsOn`, `usedBy`, `surface` (routes/exports/env/ports), `keyFiles`, TODO count | 🔴 never computed. Extractors exist in `packages/extractors` (TS/Python AST, import graph) but are **not wired**; UI hides empty slots |

### Quality gates
| Gate | Status |
|---|---|
| `corepack pnpm build` / `test` (219 unit tests) / `lint` | ✅ all green |
| Playwright e2e (`packages/web/e2e/orient.spec.ts`) | ✅ 8 journeys against a **real daemon** on a throwaway git repo (`e2e/serve-fixture.mjs`: one Fresh card, one Outdated, one undescribed folder). Run: build packages + web, then `cd packages/web && corepack pnpm exec playwright test` |
| Security | ✅ asset-route path traversal fixed (was an unauthenticated arbitrary file read) with regression test in `daemon/src/__tests__/repoApi.test.ts` |

### Not started / aspirational (described in docs, not in product)
⚪ Five-hash staleness engine in the live path (`core/src/staleness.ts` exists, unused) · ⚪ file watcher in daemon (`core/src/watcher.ts` unused) · ⚪ cold-start card generation (`core/src/generator.ts`, `bootstrap.ts` unused) · ⚪ npm publishing

---

## 3. Prioritized next work (highest ROI first)

1. **Wire extractors into derived data** (`packages/extractors`): compute `keyFiles`, `dependsOn/usedBy`, `surface.exports/routes` when a card is created or reported.
2. **Performance**: the root card's fingerprint hashes the whole repo on every poll. Cache fingerprints by file mtime/size, or compute only on change (wire `watcher.ts`).
3. **Persist "mark reviewed"** (e.g. `meta.reviewedAt` written via a new authenticated POST endpoint).
4. **Task search API**: expose `core/src/search.ts` (`searchTask`) as `/api/search` and hook up the palette's `onTaskSearch`.
5. Verify `orient init` for Cursor / Windsurf / Copilot / Aider against their real config locations.
6. Publish to npm so `npx @orient/cli open` works; then simplify README quick start.

---

## 4. How to work in this repo

```bash
corepack pnpm install          # pnpm is NOT on PATH here; always use `corepack pnpm`
corepack pnpm build            # tsc -b for all packages (does NOT build the web bundle)
(cd packages/web && corepack pnpm run build)   # vite build → packages/web/dist (served by daemon)
corepack pnpm test             # vitest, all packages (~10 s)
corepack pnpm lint
```

Run it on a real repo **without polluting it or your config**:
```bash
S=$(mktemp -d); git clone -q /path/to/some/repo $S/repo; cd $S/repo
HOME=$S/home node /path/to/orient/packages/cli/dist/bin.js open -p 4490   # UI at http://127.0.0.1:4490/
HOME=$S/home node /path/to/orient/packages/cli/dist/bin.js mcp            # MCP stdio server (what agents run)
```
`report` writes `.project/cards/` into the target repo, so use a scratch clone when testing.

Rules that keep things working:
- **TDD**: add/adjust a failing vitest test first (tests live in `packages/*/src/__tests__/`).
- **No fake data in the product.** If data isn't computed, hide the UI slot or say "not described". Never ship placeholder numbers.
- After changing `core`/`daemon`/`cli`, run `corepack pnpm build`: the CLI runs from `dist/`. Restart a running daemon; it doesn't hot-reload server code (web `dist/` is re-read per request).
- `noUncheckedIndexedAccess` is on: index access returns `T | undefined`.
- Tailwind 3 + CSS-var colours: opacity modifiers like `border-border/40` do **not** generate; default border colour is set to `var(--border)` in `tailwind.config.js`.
- Shell gotcha: don't put a `pkill -f`/`pgrep -f` pattern and the command it matches in the same shell line: it kills its own shell (exit 144).
- Security invariants: loopback only, bearer token on every `/api/*` and `/events` route, `validateSafePath` + `isBlacklistedPath` for any file read, assets resolved strictly inside `web/dist/assets`.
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
| `packages/daemon/src/lifecycle.ts` | Fastify daemon: auth guards, `/api/tree`, `/api/cards`, `/api/card`, `/api/code`, `/events`, SPA |
| `packages/daemon/src/mcp.ts` | MCP server + tools; `report` handler |
| `packages/cli/src/bin.ts` | `orient open|mcp|init|remove|ci|status|stop|doctor` |
| `packages/cli/src/adapters.ts` | Agent config writers (`orient init`) |
| `packages/web/src/App.tsx`, `api.ts` | UI state + typed API client |
| `packages/web/src/components/**` | Shell, tree, card panel, screens |

---

## 6. In-flight work

| Item | Owner | Status |
|---|---|---|
| Landing page `site/` | done | **Card catalog** design (chosen through the impeccable skill; contract in `.impeccable/surfaces/site-index-html.md`, product facts in `PRODUCT.md`, visual system in `site/DESIGN.md`). Static, no build, no external requests; self-hosted fonts (`site/fonts`, OFL). Hero has a working "Copy setup" button and a live demo that stamps a note OUT OF DATE. Screenshots are the **real app** in light theme on a seeded demo repo (re-capture after UI changes). Verified at 1440, 1200 and 390px (no overflow, no console errors); the impeccable detector's remaining hits are intentional (display numerals, glyph prefixes). **Live: https://orient-smoky.vercel.app** (deploy: `npx vercel@latest deploy --prod` inside `site/`) |
| e2e rewrite | done | See §2 quality gates |

Update this table and §2 when you finish something. Keep entries factual: what you verified, how.
