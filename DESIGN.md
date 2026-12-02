# Agentic Investment Pool Design System

## 1. Atmosphere & Identity

The operator console is a dense, read-only instrument panel for an audited
paper-investment workflow. It should feel precise, restrained, and inspectable,
not promotional. Its signature is semantic color: cyan identifies deterministic
evidence, magenta identifies non-deterministic drafts, amber marks human
boundaries, green marks valid states, and red marks risk or failed evidence.

## 2. Color

The console is dark-only because it is an operational surface with an established
theme. New colors must be added here before use.

| Role | Token | Value | Usage |
|---|---|---|---|
| Surface / primary | `--bg` | `oklch(15% 0.012 260)` | Page background |
| Surface / raised | `--bg-raise` | `oklch(19% 0.014 260)` | Chips and inset tracks |
| Surface / panel | `--panel` | `oklch(21% 0.016 258)` | Cards and data panels |
| Border / default | `--line` | `oklch(32% 0.02 258 / 0.55)` | Dividers and outlines |
| Text / primary | `--ink` | `oklch(93% 0.01 90)` | Body and emphasized values |
| Text / secondary | `--ink-dim` | `oklch(68% 0.015 250)` | Labels, hints, metadata |
| Deterministic | `--d` | `oklch(80% 0.13 200)` | Verified data and D stages |
| Non-deterministic | `--nd` | `oklch(74% 0.17 340)` | Drafts and ND stages |
| Human boundary | `--human` | `oklch(84% 0.15 82)` | Human review requirements |
| Risk / failure | `--danger` | `oklch(66% 0.2 25)` | Stops, stale data, refusal |
| Valid / success | `--ok` | `oklch(78% 0.16 150)` | Passing evidence and status |

Semantic colors communicate provenance or state, never decoration. Raw color
values belong in token declarations only.

## 3. Typography

| Level | Size | Weight | Line Height | Tracking | Usage |
|---|---|---|---|---|---|
| Page title | `clamp(1.1rem, 0.9rem + 1.2vw, 1.7rem)` | 700 | normal | `0.14em` | Masthead |
| Section | `0.85rem` | 500 | normal | `0.18em` | Major section headings |
| Card | `0.72rem` | 500 | normal | `0.14em` | Panel headings |
| Body | `0.82rem` | 400 | 1.75 | normal | Explanatory content |
| Body / compact | `0.68rem` | 400 | 1.7 | normal | Dense panel content |
| Caption | `0.64rem` | 400 | 1.5 | normal | Footnotes and metadata |
| Instrument value | `1.5rem` | 400 | normal | normal | Primary numeric readings |

- Display and body: `"Space Grotesk", system-ui, sans-serif`.
- Instrument data: `"IBM Plex Mono", ui-monospace, monospace`.
- Korean product copy uses the same stacks and must be checked for natural line
  breaks at every supported width.

## 4. Spacing & Layout

The base unit is `0.5rem` (8px).

| Token | Value | Usage |
|---|---|---|
| `--space-1` | `0.5rem` | Inline and compact gaps |
| `--space-2` | `1rem` | Panel padding and standard gaps |
| `--space-3` | `1.75rem` | Section inner spacing |
| `--space-4` | `3rem` | Desktop page gutter and major spacing |

- The document owns vertical scrolling; data tables may own horizontal overflow.
- The primary console uses a `1.9fr / 1fr` grid and collapses below 900px.
- Multi-card layouts collapse to one column below 700px or 1000px as defined by
  their content density.
- At 375px, page gutters reduce to `--space-2`; primary content must not require
  horizontal scrolling.

## 5. Components

### Section Header

- **Structure**: heading plus optional right-aligned metadata.
- **Variants**: page section, panel header.
- **Spacing**: `--space-2` below; wraps when metadata is long.
- **States**: static only.
- **Accessibility**: heading levels follow document order.
- **Motion**: inherits the section reveal only.
- **Layout**: wrapping cluster.

### Instrument Card

- **Structure**: semantic `article`, heading, body, optional fine print.
- **Variants**: deterministic, non-deterministic, human-boundary, neutral.
- **Spacing**: `--space-2` internal padding and neighboring gap.
- **States**: populated, empty, `no-decision`, error.
- **Accessibility**: status is always written in text; color is supplemental.
- **Motion**: entry reveal only.
- **Layout**: stack.

### Data Table

- **Structure**: table with visible headers and a dedicated overflow wrapper.
- **Variants**: order sheet, compact screen, review holdings and checkpoints.
- **Spacing**: compact cells inside a `--space-2` panel.
- **States**: populated, empty, unavailable values rendered as an em dash.
- **Accessibility**: no interactive rows; headers remain textual and complete.
- **Motion**: none.
- **Layout**: intrinsic table; wrapper owns horizontal overflow when necessary.

### Status Tag

- **Structure**: text label with semantic border and color.
- **Variants**: deterministic, non-deterministic, human, success, danger, neutral.
- **Spacing**: compact inline padding.
- **States**: recommend, `no-decision`, fresh, stale, missing.
- **Accessibility**: never relies on color or glyph alone.
- **Motion**: none.
- **Layout**: inline cluster item.

### Portfolio Review Pack

- **Structure**: review identity header, evidence and benchmark summary, holdings,
  exposures, checkpoints, recommendations, and residual risk.
- **Variants**: recommend and explicit `no-decision`.
- **Spacing**: `--space-2` cards inside a responsive grid.
- **States**: complete, stale/missing evidence, empty holdings, malformed input
  handled by the page error boundary.
- **Accessibility**: read-only; `human review required` is visible text; there are
  no approval, proposal, or execution controls.
- **Motion**: standard section reveal only.
- **Layout**: responsive grid with table overflow contained inside the section.

## 6. Motion & Interaction

| Type | Duration | Easing | Usage |
|---|---|---|---|
| Standard | `--dur: 420ms` | `--ease: cubic-bezier(0.16, 1, 0.3, 1)` | Section entry |
| Instrument transition | `800ms` | `--ease` | Gauge value change |

Motion only uses `transform` and `opacity`, communicates page hierarchy or data
state, and is disabled under `prefers-reduced-motion`. Read-only review content
does not gain hover, active, approval, or execution interactions.

## 7. Depth & Surface

The strategy is mixed tonal shift plus one-pixel semantic borders. Raised panels
move one tonal step above the background and use `--line`; no drop shadows are
used. The fixed grain layer provides atmosphere without becoming a scroll owner.

## 8. Accessibility Constraints & Accepted Debt

### Constraints

- Target WCAG 2.2 AA.
- Body text and status text require at least 4.5:1 contrast; large text requires
  3:1.
- Color must never be the only carrier of status.
- Semantic landmarks and heading order must remain valid.
- The page must render at 375px, 768px, and 1280px without clipped primary
  content or Korean single-character orphan lines.
- `prefers-reduced-motion` disables non-essential animation.

### Accepted Debt

| Item | Location | Why accepted | Owner / Exit |
|---|---|---|---|
| Remote Google font dependency | `web/index.html` | Existing console behavior; no new dependency is introduced by the review view | Replace with self-hosted subsets before public production hosting |
| Static dark theme | `web/styles.css` | Existing operational console contract | Revisit only if a public light-theme requirement is approved |


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
