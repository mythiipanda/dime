# Dime design system

This is the ONE design contract for the product — tokens, type, radius, size,
color, surfaces, motion, voice, and the AI-agent surface. Read it with
[AGENTS.md](AGENTS.md) before changing the product. The executable tokens live
in `frontend/app/globals.css` (color) and `frontend/app/system.css` (size,
density, motion); this file is the authority they implement. There is no other
design document: anything a screen needs is here, in those two stylesheets, or
in the live `/design-system` reference. Structure follows
[beui.dev/brand.md](https://beui.dev/brand.md); agent-consumption rules follow
[beui.dev/docs/ai-agents](https://beui.dev/docs/ai-agents).

## Character

Precise, quiet, basketball-native. The analysis carries the personality; the
chrome stays neutral. Dime helps an NBA analyst move from a question to a
defensible decision: a question, an analysis, inspectable evidence, a useful
next step. It is not a dashboard collection. Harvey is a quality bar, not a
specification.

Priority order: truthful data and accessible behavior → clear workflow →
consistent components and tokens → visual polish → optional motion. Polish
never hides a failed query, missing coverage, unassessed verification, or a
slow provider.

## Typography

| Family | Role | Token |
|---|---|---|
| Plus Jakarta Sans (variable) | Headings, display | `--font-head` |
| IBM Plex Sans (variable) | UI, body, tables | `--font-ui` |

Loaded from `@fontsource-variable/plus-jakarta-sans` and
`@fontsource-variable/ibm-plex-sans`, exposed as `font-display` and
`font-sans`. Weights: 400 body, 600/700 headings and emphasis only. Nothing
else. **No Inter, no Geist, no Instrument Serif, no monospace anywhere** —
SQL, code, identifiers and changing numbers all set in IBM Plex Sans with
`tabular-nums`.

### Scale

At most four roles. No other arbitrary `text-[Npx]` values.

| Role | Size / line | Weight | Family |
|---|---|---|---|
| Display (page titles, hero readouts) | 28 / 34, `tracking-tight` | 700 | head |
| Section title | 20 / 26, `tracking-tight` | 600 | head |
| Body and UI (default) | 14 / 20 | 400 | ui |
| Metadata, captions, small controls | 12 / 16 | 400 | ui |

- Salaries, stats, standings and every numeric table column use `tabular-nums`
  and right alignment.
- Weight contrast carries hierarchy, not size jumps. Headings stay upright;
  italic is a deliberate display accent, never a default.
- Text inside a card runs one step smaller than equivalent text in open
  layout; control labels run one step smaller than the body around them.
- Retire `text-[9px]` through `text-[13px]` one-offs and every mono stack.

## Radius

**Controls are fully rounded. Containers are rounded and concentric.**

| Element | Radius |
|---|---|
| Buttons, icon buttons, inputs, select triggers, tabs, segmented controls, chips, badges, switches, pagination, toasts | `rounded-full` |
| Rows inside menus, listboxes, selects, command palettes | `rounded-lg` (8px, concentric inside a `rounded-2xl p-2` panel) |
| Floating panels (dropdowns, popovers, tooltips), cards, dialogs | `rounded-2xl` |
| Sheets, drawers, sidebars | `rounded-2xl` on corners facing the page; an edge against the viewport stays square |
| Large containers, multi-line inputs | `rounded-3xl` |

Concentric rule: inner radius = outer radius − gap. When you change a
container's padding, change its radius with it. Exceptions: checkboxes stay
rounded squares, data marks in charts keep 2–4px, inline code keeps a small
radius, the shot chart and court diagrams keep their own geometry — they are
physical objects.

## Size

Control heights on a 4px grid. Every control in a row shares one height.

| Size | Height | Padding | Text |
|---|---|---|---|
| sm | `h-8` (32) | `px-3` | metadata role |
| md (default) | `h-10` (40) | `px-5` button, `px-4` field | body role |
| lg | `h-12` (48) | `px-6` | section-title role |
| Icon button | `size-8` / `size-10` / `size-12` | — | — |

Menu rows: `h-8 px-3`. Spacing uses the 4px grid (`gap-1` through `gap-8`),
with 2px optical adjustments allowed inside `system.css`. Pointer controls
never below 28px; touch targets 44px. Density is compact: tight rows, little
description text.

## Color

Semantic monochrome plus one blue action accent — two color families, three
shades each (base, ink, tint), WCAG AAA on emphasis pairings. Source of truth:
`frontend/app/globals.css`. Use semantic utilities and tokens, never raw
values.

| Token | Use |
|---|---|
| `page`, `canvas`, `surface`, `inset` | Layered neutral backgrounds |
| `ink`, `ink-2`, `ink-3` | Text, strongest to faintest |
| `line`, `line-strong`, `control-edge` | Hairlines and field edges |
| `accent`, `accent-ink`, `accent-tint` | The one action accent: selected states, primary actions, focus emphasis |
| `green`/`orange`/`red` + tints | Status only, real hues: success green, warning amber, failure rose — never aliases of the accent or each other |

- Filled emphasis goes through accent tokens, never a raw `bg-black` or hex.
- `line` separates regions; `control-edge` identifies a field against its
  surface at 3:1 contrast. A low-contrast divider is never the only indication
  that an input exists.
- No purple, violet, indigo or fuchsia anywhere, including chart palettes.
- Where a series needs a hue (shot zones, heat), use a real color scale, not
  accent. Charts keep their own data palettes.
- New color literals belong only in the foundation palette in `globals.css`.

## Surfaces and elevation

- Open layouts stay flat: cards and panels use hairline borders and neutral
  fills, no shadow, no gray fill, no double borders.
- Floating panels (menus, popovers, drawers, tooltips) get the ONE shadow in
  the system: `shadow-overlay` in `globals.css`, a single soft drop. Nothing
  else casts a shadow.
- Depth means an overlay or a selected control, not stacked elevation.
- Focus: a visible ring in an accent or foreground tint. Never remove focus
  without a replacement.
- No pill spam, border spam or divider spam: use space to separate ideas;
  rules are for tables and structural boundaries.
- Artifact surfaces inside the chat stream carry no nested framing: the shell
  supplies one hairline boundary, and every interior section (header, chart,
  table, footer) pads itself — the shell surface itself adds no padding, so
  cards never read as boxes inside boxes.
- StatusPill is reserved for genuine failure and coverage warnings, never
  routine metadata like row counts or source names.

## Icons

- Lucide, never the Sparkles icon.
- `size-4` in md controls, `size-3.5` in sm controls.
- Icon-only buttons are `rounded-full` and get a tooltip.
- Selection marks sit at the end of the row, never before the label.

## Motion

Tokens live in `frontend/app/system.css` (`--motion-fast` and companions,
`--ease-out-strong`). No inline curves or one-off springs.

- UI motion stays under about 300ms; press feedback 100–160ms; exits faster
  than entrances and mirror them.
- Animate `transform` and `opacity` only.
- Reduced motion keeps opacity and color, drops movement.

### Charts

- Bar and area charts enforce a zero baseline on the value axis; lines may
  use a fitted domain.
- Unit and axis titles sit horizontally above the axis as a small caption,
  never rotated -90 degrees along the axis.
- Streaming tool activity renders as ONE quiet status line that names the
  live query ("Querying shots, 2024-25") and collapses to "Used N sources"
  when finished; per-tool detail lives behind the expander, not in spinners.
- Motion is purposeful: it explains what changed or where something went.
  Nothing loops, nothing decorates.

## Voice

Sparse, precise, active, basketball-native. Name the player, the action, the
number. Short words, no hype, no em dashes, no emoji in UI.

Avoid: revolutionary, powerful, seamless, simply, just, unlock, supercharge,
exclamation marks — and front-office cosplay that the data cannot back. Say
"out of the rotation" not "diminished role"; say the cap figure, not "flexibility
concerns". Copy reads like an analyst who watches the games.

## AI agent surface

Dime's agent-facing surface follows the agent-consumption model in
[beui.dev/docs/ai-agents](https://beui.dev/docs/ai-agents): one machine-readable
contract, no guessing.

- This file is the single design authority a coding agent reads. There is no
  second design doc to reconcile it against.
- Executable tokens live in `globals.css` / `system.css`; agents change tokens
  there, never inline literals in screens.
- The live `/design-system` reference shows real shared components with
  labeled fixtures; agents verify against it rather than inventing one-off
  widgets. Compose the installed primitives; do not hand-roll a second Button,
  dialog, field or motion system.
- The generative-answer surface uses the allowlisted artifact catalog —
  `player_card`, `team_card`, `table`, `chart`, `shot_chart`, `scatter`,
  `memo`, `trade_verdict`, `cap_summary` — never generated JSX or a second
  chat runtime. Artifact rendering follows this document's type, radius,
  color and density rules exactly like hand-built UI.

## Contrast

Emphasis pairings pass WCAG AAA in both themes: accent fills pair with their
`accent-ink`/`primary-foreground` counterparts as designed in `globals.css`,
and text tokens hold AAA against their surfaces. Never pair a filled emphasis
with bare white text unless the token pairing guarantees it in dark mode too.

## Alignment details

Rails, panels and menus share a small set of vertical edges: leading icons in
one fixed icon box, labels on one text line, trailing badges on one trailing
edge. Fix alignment in the container's padding, not with `mr-*` on the last
child. Elements that truncate inside a flex row need `min-w-0`.

## Off-system today

- `frontend/app/system.css` still carries `.font-sql` on a mono-derived stack
  and a handful of `font-weight: 700` utilities on metadata roles; both are
  being folded onto IBM Plex Sans and the two-weight discipline.
- Card shadows beyond the one floating-panel shadow survive in a few legacy
  panels through `--shadow-card`/`--shadow-raised`; new work must not add more,
  and sweeps flatten them as screens are touched.
- Type-scale one-offs (`text-[10px]`, `text-[13px]`, `text-[15px]`) persist in
  older screens; retire on touch, never add new ones.

Everything else is on this system: radius, size grid, semantic color, the one
panel shadow, Lucide icons, motion tokens, voice.
