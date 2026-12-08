# Kenwise site: design system

Replaced the "card catalog" design on 2026-12-08 (that version is in git history). Reference for the level of finish: langfuse.com (documentation-like frame, registration marks, highlighter headline, real product output, small consistent icons, shortcut keys on buttons).

## Tokens
| Token | Value | Use |
|---|---|---|
| `--paper` | `#f7f6f2` | page |
| `--panel` | `#fcfcfa` | cards, tables, buttons |
| `--ink` / `--ink-2` / `--ink-3` | `#17181c` / `#3b3d44` / `#6c6f77` | text levels |
| `--line` / `--line-2` | `#e3e1d9` / `#cdcac0` | hairlines, frame, crosshair marks |
| `--green` / `--mark` | `#2fbf86` / `#c6efd9` | brand dot, "up to date", highlighter |
| `--red` / `--red-bg` | `#c9372e` / `#fbe5e2` | **only** "out of date" |
| `--term*` | `#131417` … | terminal / agent log panels |

## Type
Archivo (display, h1–h3, wordmark) · Geist (text) · Geist Mono (code, tags, numbers). All OFL, self-hosted in `fonts/`.

## Icons
Lucide (ISC, `assets/LICENSE-lucide.txt`) inlined as an SVG `<symbol>` sprite at the top of `index.html`; use `<svg class="i"><use href="#i-NAME"/></svg>`. 16px, stroke 1.75 (`.i.big`: 22px, 1.5). GitHub mark from Primer Octicons (MIT). Brand mark: `../brand/`.

## Rules
- Every number and every terminal/JSON snippet on the page is real output (demo repo `shop`, captured 2026-12-08). Re-capture if the CLI output changes.
- No external requests (CSP in `vercel.json`), no build step.
- Motion: ease-out `cubic-bezier(0.23,1,0.32,1)`, 150–400 ms, transform/opacity only, all disabled under `prefers-reduced-motion`.
- Shortcuts: C copy setup, G GitHub, D docs, S jump to install (ignored with modifiers or in inputs).
