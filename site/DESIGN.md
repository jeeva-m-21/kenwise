# Landing page design: the card catalog

Scope: `site/` only (the public landing page). The app's own design lives in the repo-root `DESIGN.md`.

## World
A library card catalog. The repository is a drawer, each section is a guide card with a tab,
and every folder note is a 3x5 index card. A note whose code changed is stamped **Out of date**.

## Colour (four inks, plus the drawer)
| Token | Value | Job |
|---|---|---|
| `--card` | `#f8f9f6` | card stock (every surface that carries content) |
| `--ground` | `#dde2dc` | the drawer floor behind cards |
| `--ink` | `#17181c` | type, primary button |
| `--rule` / `--rule-strong` | `#c3e0ee` / `#8fc3dc` | ruled lines, dividers |
| `--cyan` | `#155a80` | links, "Up to date"/"Ready" stamps, focus ring |
| `--red` / `--red-rule` | `#c4342a` / `#e0645b` | **only** "out of date" and the card header rule |
| `--oak*`, `--brass*` | `#5b3a20`… / `#c4a056` | drawer fronts (nav, footer) and the label holder |

Red never decorates: it means "out of date" (plus the printed header line every index card has).

## Type
- **Archivo** (variable, self-hosted `fonts/Archivo.woff2`, OFL): headings, body, buttons, stamps (wide stretch, caps).
- **Courier Prime** (self-hosted, OFL): only text typed on cards and commands.
- Hero text sits on a 32px ruled grid (`--line`; 24px on phones); h1 spans two lines of the grid.

## Components
- `.card` 4px radius, one soft offset shadow; guide cards have square tops under a 2px red header rule.
- `.tab` the section heading itself, staggered left-to-right across sections like real guide cards.
- `.stamp` rubber-stamp label: caps, wide, 2.5px border, slight rotation, `mix-blend-mode: multiply`.
- `.cmd` white slip holding commands plus a black Copy button (the page's primary action).
- `.holder` brass label holder on the oak drawer front (logo).

## Motion (Emil Kowalski rules)
One authored moment: the **Out of date** stamp landing (scale 1.35 → 1, 180ms, `cubic-bezier(0.23, 1, 0.32, 1)`).
Otherwise: buttons press to `scale(0.97)` in 160ms, FAQ cards lift 3px on hover (pointer devices only),
answers fade in 200ms. No scroll-triggered entrances. `prefers-reduced-motion` removes all of it.

## Assets and provenance
- `assets/app-explorer.webp`, `note-*.webp`, `inbox-light.webp`: real screenshots of the Orient app (light theme)
  on a seeded demo repo "shopfront", captured with Playwright at 2x. Re-capture after app UI changes.
- `assets/og.png`: a render of this page's hero at 1440x756, scaled to 1200x630.
- `fonts/`: subset WOFF2 from github.com/google/fonts, licences in `fonts/OFL-*.txt`.
