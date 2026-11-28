# CampusFest Growth Center: design system

A calm, light, Apple-like system: grouped white cards on a `#F5F5F7` canvas, hairlines instead of borders, and numbers you can scan. Explanations are kept off the surface until someone asks for them.

Tokens live in `src/styles.css` (`:root`). Components live in `src/ui.tsx`.

## Principles

1. **Numbers first, prose on demand.** A card shows a title, an optional one-line caption, and data.
   - Methodology goes behind an ⓘ popover (`InfoTip`) or a collapsed accordion (`Details` / `Formula`).
   - Long reference material lives in the Data & Assumptions tab.
2. **One idea per surface.** Wide tables are split into views with a segmented control, not shown all at once.
3. **Provenance is inspectable, not noisy.** D/W/A/S/U tags are hidden by default. They appear when you hover a KPI tile, or everywhere with the **Sources** toggle.
4. **Status is never colour-only.** Every status colour ships with a label or glyph (▲ ◆ ■, "On track", "Below bar").
5. **Every figure is tabular.** `font-variant-numeric: tabular-nums` applies to stats, tables, chips, charts and inputs.

## Tokens

| Group | Tokens | Values |
|---|---|---|
| Surfaces | `--bg` `--surface` `--surface-2` `--surface-3` | `#F5F5F7` · `#FFFFFF` · `#F5F5F7` (inner groups, inputs) · `#E8E8ED` (secondary buttons, tracks) |
| Lines | `--hairline` `--hairline-strong` | `rgba(0,0,0,.08)` · `rgba(0,0,0,.14)` (table footers) |
| Ink | `--text` `--text-2` `--muted` | `#1D1D1F` · `#6E6E73` · `#86868B` |
| Accent | `--accent` `--accent-hover` `--accent-soft` | `#0071E3` · `#0077ED` · 10% tint |
| Chart series | `--series-1` `--series-2` `--series-3` `--ref` | `#0071E3` blue · `#E8710A` orange · `#1F9D8B` teal · `#A1A1A6` reference gray |
| Status ink / fill | `--good` / `--good-fill`, `--warning` / `--warn-fill`, `--critical` / `--bad-fill` | `#248A3D` / `#34C759`, `#C25E00` / `#FF9F0A`, `#D70015` / `#FF3B30` (+ `*-bg` tints) |
| Radius | `--radius-lg` `--radius` `--radius-sm` `--radius-ctl` `--pill` | 20 (cards, tiles) · 16 (groups, tasks, alerts) · 12 (wells, popovers) · 10 (buttons, inputs, segmented) · 12 (chips; capsule when short) |
| Border | `--card-border` | `1px solid rgba(0,0,0,.05)` on cards and tiles, on top of the soft shadow |
| Elevation | `--shadow-1` `--shadow-2` `--shadow-2-hover` `--shadow-3` | resting chips/tasks · cards · hovered tile/task (+1 px lift) · popovers and drawer |
| Space | `--s1` … `--s7` | 4 · 8 · 12 · 16 · 20 · 24 · 28 px. Cards pad 24 (18 on phones). Page gutters 28 (16 on phones) |
| Type | `--font` `--font-display` `--mono` | `-apple-system, BlinkMacSystemFont, "SF Pro Text"/"SF Pro Display", Inter, …` |
| Motion | `--ease` `--ease-out` `--dur` `--dur-slow` | `cubic-bezier(.25,.1,.25,1)` · `cubic-bezier(.16,1,.3,1)` · 0.22 s · 0.42 s (drawer, accordions, bars) |

**Type scale.**

| Size | Use |
|---|---|
| 28 / 700 | Page title |
| 17 / 600 | Card title |
| 30 / 600 | KPI value |
| 48 / 700 | Hero number |
| 14 / 400 | Body |
| 13 | Captions |
| 12–12.5 | Table headers and chips |

**Chart palette check.** The series colours pass colour-vision-deficiency separation (worst adjacent pair ΔE 12.7), the normal-vision floor and ≥3:1 contrast against `#FFFFFF`. The check was run with the dataviz palette validator. Status colours are reserved and never used as series.

## Components (`src/ui.tsx`)

| Component | Use when | Notes |
|---|---|---|
| `Card` | Any grouped surface | Props: `title`, `caption` (≤1 short line, visible), `sub` (rendered as an ⓘ popover), `right` (actions). |
| `Stat` | A KPI tile | Large tabular value, ≤1 sub line, optional `tone` pill (`good`/`warn`/`bad` + `toneLabel`), optional `info` popover, hover-revealed provenance. |
| `InfoTip` | A sentence or two of methodology | Opens on hover or click and closes with Esc or an outside click. `aria-expanded`, `role="tooltip"`. |
| `Details` / `Formula` | Formulas, method notes, evidence, long lists | A button with `aria-expanded` / `aria-controls`, collapsed by default, with an animated height. `Formula` renders monospace calculation lines. |
| `Num` | Any headline figure that changes with edits | Tabular figures; animates between values. |
| `Segmented` | 2–4 mutually exclusive views or values | `role="radiogroup"`. Selected segment is a white pill on a gray track. Used for table views and bet decisions. |
| `Prov` | Source tag (D, W, A, S, U) | Hidden unless the Sources toggle is on, the parent stat is hovered, or `always` is set (legend, register). |
| `LightBadge` | Tripwire light | Glyph + word (▲ Scale, ◆ Change, ■ Stop, ○ Pending), `*` for provisional. |
| `NumInput` | Editable numbers | Filled gray field, blue focus ring, commits on blur or Enter, Esc reverts. |
| `Toggle` | Booleans (levers, ID desk) | iOS-style switch; the input stays focusable. |
| `Bar` / `.gauge` | Single-value progress with a reference marker | Marker = last edition or threshold, explained in a `title`. |
| `.btn` | Actions | Variants: secondary (gray), `primary` (blue), `ghost` (blue text), `danger` (red text), `sm`, `icon`. All pill-shaped. |
| `.status-pill` | Persistent status in the top bar | Persistence: green dot *Supabase Synced*, gray dot *Local Mode*, pulsing amber *Saving…*, red *Sync error*. Tooltip has the details. |
| `.chip` | Tags | Variants: neutral, `accent`, `good`, `bad`. |

## Motion

All motion uses `transform` and `opacity`. The one exception is the accordion's `grid-template-rows`, which avoids measuring heights.

| What | How |
|---|---|
| Tab switch | The `.view` is keyed by tab; it fades and slides in 10 px, with a short stagger on its children. A white pill slides behind the active tab (measured with a ResizeObserver). |
| Numbers | `<Num value fmt>` counts to the new value over 520 ms with ease-out cubic (`useTween`). Screen readers get the final value via `aria-label`. |
| Bars / gauges | The fill is full-width and scaled with `transform: scaleX()`. Markers slide with `left`. |
| Charts | Recharts series animate over 550 ms ease-out on data change (`useChartAnim`). |
| Accordions | `Details` animates `grid-template-rows` 0fr→1fr plus opacity; the collapsed body is `inert`. |
| Popovers, toasts, chat messages | `pop-in` / `fade-up` keyframes. |
| Copilot drawer | `translateX`, 0.42 s ease-out; `visibility` flips after the close so it leaves the tab order. |
| Reduced motion | `useReducedMotion()` disables JS tweens and chart animation; a global `prefers-reduced-motion: reduce` rule zeroes CSS transitions and animations. |

## Charts (`src/charts.tsx`)

| Piece | Rule |
|---|---|
| `ChartLegend` | Sits above every chart. Doubles as the **readout**: the title shows the hovered week or hour (defaulting to the current week, or the peak hour), and each item shows its value. Items are buttons: click to toggle (`aria-pressed`), hover or focus to highlight (other series fade to 15%). Thresholds (`kind: 'ref'`) are static items such as "Scale ≥ 336", "Stop < 156" and "Cap ₹3L", never text on the plot. |
| Hover | `useHover` reads Recharts `activeLabel`. The tooltip renders nothing (`NoTooltip`), but its `cursor` draws a thin dashed crosshair, or a light band for bar charts. No popover covers the data. |
| Axes | `axis` = no tick or axis lines, 8 px tick margin. X uses `interval="preserveStartEnd"` with `minTickGap`. Y uses `niceTicks()` for even, round steps. Explicit right margins stop the last label from clipping. |
| Sizing | Every chart is a `ResponsiveContainer` (ResizeObserver) inside `.chart-box` (`min-width: 0`). Heights: 320 (trajectory), 280 (burn), 260 (arrivals), 200 (tripwire). |

## Patterns

- **Top bar.** Frosted, sticky. Brand, forecast pill, week selector, persistence pill, Sources, Reset to baseline, **+ Copilot**. Below it sits a pill tab bar. Secondary items hide while the Copilot drawer is open on narrower screens.
- **Page header.** Tab name (28 px) plus a one-line purpose.
- **Copilot drawer.** A 420 px slide-over. It pushes content on screens ≥1280 px and overlays on smaller ones. Each answer shows:
  - the concise answer first;
  - proposal cards (kind, summary, details, **Dismiss** / **Confirm**);
  - *Show calculations* (calculation lines + limits);
  - source chips and the engine line.

  Prompt chips scroll horizontally above a rounded composer. ⌘K opens it; Esc closes it on small screens.
- **Tables.** 11 px vertical padding, hairline rows, right-aligned tabular numbers, and a secondary line inside the first cell (`.sub-cell`) instead of extra columns. The highlighted row (`.hl`) marks the current week or the reserve line.
- **Alerts.** A list of rows with a round coloured glyph, a bold title and a muted area label. The detail text goes in a `Details` accordion.
- **Task card.** ID and priority dot, a title, notes clamped to two lines, a 2×2 grid of labelled fields (Owner, Due, Status, Priority), then chips and Delete in the footer.

## Do / Don't

| Do | Don't |
|---|---|
| Put methodology in `sub` (ⓘ) or `Details` | Print paragraphs under every card |
| Split wide tables with `Segmented` | Show 10+ columns at once |
| Pair status colour with a word or glyph | Use red/green alone |
| Use `caption` for ≤1 short line | Use captions for formulas |
| Use tokens (`var(--…)`) | Hard-code hex in components (charts reference tokens too) |
