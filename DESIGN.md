# Dime design system

This is the ONE design contract for the product — tokens, type, radius, size,
color, surfaces, motion, voice, evidence, and the AI-agent surface. Read it with
[AGENTS.md](AGENTS.md) before changing the product. The executable tokens live
in `frontend/app/globals.css` (color) and `frontend/app/system.css` (size,
density, motion); this file is the authority they implement. There is no other
design document: anything a screen needs is here, in those two stylesheets, or
in the live `/design-system` reference. Character and evidence rules follow
[vercel.com/design.md](https://vercel.com/design.md); structure follows
[beui.dev/brand.md](https://beui.dev/brand.md); agent-consumption rules follow
[beui.dev/docs/ai-agents](https://beui.dev/docs/ai-agents).

## Character

Precise, calm, direct, technically literate, evidence-led, and restrained.
Dime speaks as the sharpest analyst in the room: it builds confidence through
clarity, proof, and command of the material — never through hype, decoration,
novelty, false certainty, or exaggerated claims. The analysis carries the
personality; the chrome stays neutral.

Start with the audience's job, not the screen. A user arrives with a basketball
question and leaves with a defensible decision: a question, an analysis,
inspectable evidence, a useful next step. Before designing anything, establish
privately: who sees this and what do they need to understand, decide, or do;
what is the strongest supported answer; what evidence earns that answer; what
caveat could change it. Harvey is a quality bar, not a specification.

Priority order, protected in this sequence when requirements compete:

1. Truthful data, honest evidence, accessible behavior.
2. The user's question and the strongest supported answer, immediately clear.
3. Clear workflow — ask, run, read, inspect, continue.
4. Consistent components, tokens, and one visual language.
5. Visual polish. 6. Optional motion.

Polish never hides a failed query, missing coverage, unassessed verification,
or a slow provider. Simplify language, never the claim: preserve every
qualifier, population, period, unit, and uncertainty that changes meaning.

## One visual language

Every surface shares one language: the neutral palette, the type scale, the
radius and spacing rules below. What changes between the chat stream, a
notebook, the artifact rail, a cap-scenario workspace, and the landing page is
scale, density, and pacing — never the language. No screen may resemble a
generic SaaS template, a marketing theme, or a second design system.

Compose each view as a field, not a stack of components: one focal relationship
per reading moment, supporting objects around it, enough open space to amplify
hierarchy. Repetition creates rhythm only when repeated items are true peers;
otherwise it is template noise.

## Typography

| Family | Role | Token |
|---|---|---|
| Plus Jakarta Sans (variable) | Headings, display | `--font-head` |
| Inter (variable) | UI, body, tables | `--font-ui` |
| JetBrains Mono (variable) | Code, changing numbers | `--font-mono` |

Loaded from `@fontsource-variable/plus-jakarta-sans`,
`@fontsource-variable/inter` and `@fontsource-variable/jetbrains-mono`,
exposed as `font-display`, `font-sans` and the mono role. Weights: 400 body,
600/700 headings and emphasis only. Type matches the beui brand spec exactly —
Jakarta / Inter / JetBrains Mono — one consistent system across product and
landing. **No Geist, no Instrument Serif** —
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
- Establish hierarchy through typography before surfaces or color. Weight
  contrast carries hierarchy, not size jumps. Headings stay upright; italic is
  a deliberate display accent, never a default.
- Text inside a card runs one step smaller than equivalent text in open
  layout; control labels run one step smaller than the body around them.
- Keep prose near 60–68 characters per line. Rewrite before shrinking; never
  use tiny gray copy to make density fit.
- Inspect important line breaks. Fix stranded words in headings by improving
  the copy or measure, not by shrinking the element.
- Retire `text-[9px]` through `text-[13px]` one-offs and every mono stack
  outside SQL source editing.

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
rounded squares, inline code keeps a small radius, the shot chart and court
diagrams keep their own geometry — they are physical objects. Chart marks are
square: bars, columns, tracks, stacked segments, area fills and legend swatches
have no corner radius — radius belongs to controls and surfaces, never to data.
Point marks may be circles.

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
description text. Give every gap one owner — the parent stack or grid sets it;
children never add competing default margins.

## Color

Design in monochrome plus one blue action accent. Use color only when it adds
significant meaning to state, action, or data, and pair it with a non-color
cue. Semantic tokens, never raw values. Source of truth:
`frontend/app/globals.css`.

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
- Do not turn a favorable figure green merely because it is favorable — a
  cap-space surplus, a win probability, a positive plus-minus are data, not
  celebrations. Status hues mean status.
- No purple, violet, indigo or fuchsia anywhere, including chart palettes.
- Where a series needs a hue (shot zones, heat), use a real color scale, not
  accent. Charts keep their own data palettes.
- New color literals belong only in the foundation palette in `globals.css`.

## Surfaces and elevation

The page is one continuous canvas. Earn a surface or boundary only when it
communicates selection, interaction, warning, contrast, or a real grouping
that spacing cannot express. Prefer spacing, alignment, typography, and a
change in density before borders or boxes.

- Open layouts stay flat: cards and panels use hairline borders and neutral
  fills, no shadow, no gray fill, no double borders. Never wrap every section
  or metric in a card; avoid nested panels.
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
- Diagnose quantity separately from intensity. If a view feels busy, remove,
  combine, or reorder content. If it feels loud, reduce competing color, scale,
  weight, borders, surfaces, and motion. Preserve one deliberate anchor;
  restraint must not flatten the page into neutral sameness.
- Hard reject decorative gradients, glows, blobs, textures, glass effects,
  ornamental shadows, and fake depth. A gradient is acceptable only as a
  labelled continuous data scale.

## Evidence and data

Dime's product is evidence. Tables, charts, and figures are the proof the
answer stands on; treat them with the discipline of a published audit.

Tables are evidence, not decoration:

- Match each column header's alignment to every cell in that column.
  Left-align text columns and their headers; right-align numeric columns and
  their headers, including totals. Never center a header above right-aligned
  values.
- Numeric columns use `tabular-nums`. Keep peer units and precision
  consistent; never add fake precision. Thousands separators from four digits.
- Missing is a dash, not zero. Zero is zero. An undeclared unit is labeled.
- Tables keep their title, count, units, and source. Overflow scrolls inside
  a keyboard-focusable named region; never shrink the page or clip the last
  column. When a table scrolls horizontally, its first identity column stays
  pinned and unwrapped, and the open scroll edge carries a fade, so a scrolled
  row never reads as anonymous numbers.
- Do not spend a column repeating the same category for a run of rows; group
  or restructure instead.
- Reorder columns around the reader's lookup task before shrinking or
  wrapping them. A wide table owns the full section width; never squeeze it
  to preserve a prose rail.

Charts:

- Make the visual encoding honest. Show units, periods, populations, and
  comparators near the evidence they qualify. Bar and area charts enforce a
  zero baseline on the value axis unless a clearly marked delta view better
  answers the question; lines may use a fitted domain. Never exaggerate small
  differences with cropped bars.
- When peer denominators differ, choose count or rate explicitly from the
  reader's question — never compare raw numerators as though bases were equal.
- Prefer direct labels to legends. Unit and axis titles sit horizontally above
  the axis as a small caption, never rotated -90 degrees.
- Chart color distinguishes series or encodes a sourced state, nothing more.
- Provide a labeled data table alternative for material chart data. Disable
  chart animation.
- Use tables for precise lookup, prose for one conclusion, and charts only
  for relationships that become faster to understand visually. Do not default
  to bars because values exist.

Proportional data bars carry their scale on the bar itself. Pass an explicit
domain, and when a bar stands alone or heads a comparison, turn on `showScale`
so quiet endpoint labels pin the domain minimum and maximum to the bar's own
edges in the caller's units; signed domains add a zero-position-aware midpoint
label and keep the visible zero baseline. Never let a bar float without
declared endpoints or a unit the reader can reach.

Interaction is evidence, not decoration. Controls that manipulate assumptions
(cap scenarios, trade construction) own one canonical state model: pre-render
the default result, update dependent outputs atomically, preserve invalid
entries and the last valid result rather than silently clamping. Keep the
working tool dominant in the viewport when using it is the user's main job;
do not precede it with a ceremonial static version of the same answer.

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
- Streaming tool activity renders as ONE quiet status line that names the
  live query ("Querying shots, 2024-25") and collapses to "Used N sources"
  when finished; per-tool detail lives behind the expander, not in spinners.
- Motion is purposeful: it explains what changed or where something went.
  Nothing loops, nothing decorates.

## Voice

Write like a trusted colleague who watches the games: clear, competent,
direct. Sparse, precise, active, basketball-native. Name the player, the
action, the number.

- Sentence-case headings that state the specific claim or the user's
  question — never all-caps eyebrows, decorative labels, or genre names.
  A useful title says what happened, what changed, or what decision is
  needed; it does not name the section type.
- Concrete nouns and active verbs. Numerals with comma separators from four
  digits. Exact cap figures, not "flexibility concerns".
- Banned: revolutionary, powerful, seamless, robust, blazing, supercharge,
  unleash, unlock, game-changing, cutting-edge, next-generation, world-class,
  best-in-class, simply, just — and exclamation marks. No rhetorical
  questions, no "It's not X, it's Y" reframes, no em dashes in UI copy,
  no emoji.
- Simplify language, never the claim. "Out of the rotation", not "diminished
  role". Preserve the qualifier that changes meaning: "in games he finished",
  "through December 1", "per possession, not per game".
- Never write front-office cosplay the data cannot back.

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
  `timeline`, `memo`, `trade_verdict`, `cap_summary` — never generated JSX or a second
  chat runtime. Artifact rendering follows this document's type, radius,
  color, density, and evidence rules exactly like hand-built UI.
- Agent-authored prose follows the same voice rules: exact figures with exact
  margins, qualifiers preserved, no hype. A verdict states the arithmetic
  ("$209,989,325 exceeds the first apron by $974,325"), never just the verdict.

## Product-wide quality gates

These gates apply to every surface — product UI, landing pages, agent-authored
prose, notebooks, artifact copy, docs — not only to the screen that prompted
them. A standard noted once is a standard everywhere, permanently.

- **Writing is designed, not generated.** Interface copy and agent prose pass
  a writing review before merge: every sentence pulls weight, the density is
  neither too much nor too little, the register is human and confident rather
  than corporate. No filler orientation copy inside the product; the interface
  explains itself through structure.
- **Slop indicators are reject-on-sight.** Hype adjectives (revolutionary,
  game-changer, cutting-edge, seamless, powerful), marketing exclamation,
  decorative cards with no function, unimplemented controls, fictional data
  outside labeled fixtures, stock imagery, AI-artifact visual styles, and
  walls of explanatory text where the design should carry the meaning. Any of
  these in a diff blocks the PR regardless of where they appear.
- **Minimal like the reference products.** The bar is the calm density of the
  best agent interfaces: generous whitespace, hairline borders, muted
  metadata, content as the interface. When in doubt, delete words and add
  whitespace. Cobalt blue is the brand accent in the product and stays
  present; restraint never means neutralizing identity. Marketing surfaces
  (the landing page) follow their own system — currently monochrome,
  Notion-referenced — rather than the product palette.
- **The interface should feel expensive.** Weight, restraint, precision:
  nothing cheap-looking anywhere. Typography is calibrated, spacing is
  rhythmic, borders are hairline and exact, motion is restrained and
  purposeful, and every element looks deliberate. If a surface would look at
  home in a template marketplace, it fails this gate.
- **Micro-interactions carry the feel.** Press, hover, focus and popover
  behavior follow the emil-design-eng checklist on every control, product-wide,
  not only on surfaces currently being redesigned.
- **Name the concept when citing a gate.** Reviews and lane briefs use the
  shared craft vocabulary instead of re-deriving principles ad hoc: async
  states (optimistic vs honest-pending, rollback), input forgiveness
  (edit-and-resend, undo over confirm), copy clarity (action labels, concise
  interface language), truth and evidence (claims traceable to measurement),
  layout stability (no content jump on load or stream). Reference: the
  software-craft glossary (github.com/Learnmore-smart/software-craft-glossary)
  sections ux/async-states-and-feedback, ux/copy-and-content-clarity,
  ux/input-forgiveness-and-errors, logic-and-measurement/truth-evidence-and-metrics,
  ux/layout-stability. A finding tagged with the named concept is actionable;
  an untagged vibe is not.

## Contrast

Emphasis pairings pass WCAG AAA in both themes: accent fills pair with their
`accent-ink`/`primary-foreground` counterparts as designed in `globals.css`,
and text tokens hold AAA against their surfaces. Never pair a filled emphasis
with bare white text unless the token pairing guarantees it in dark mode too.
Body text needs 4.5:1; focus indicators need 3:1. Test both themes.

## Alignment details

Rails, panels and menus share a small set of vertical edges: leading icons in
one fixed icon box, labels on one text line, trailing badges on one trailing
edge. Fix alignment in the container's padding, not with `mr-*` on the last
child. Elements that truncate inside a flex row need `min-w-0`.

## Workflow states

1. **Ask:** the question and composer stay prominent. Model selection and
   tools support the task; they never overwhelm it. Keyboard actions respond
   immediately.
2. **Run:** distinguish queued, running, canceled and failed. Keep the draft
   on an error. Show activity only for actual work, never permanent animated
   decoration.
3. **Read:** conclusions legible at reading width (760px), evidence adjacent
   to claims. Workspaces can grow to 1200px. Never stretch prose to fill an
   ultrawide screen.
4. **Inspect:** source overlays preserve the user's place. Every claim keeps
   one evidence home; a second summary must not restate the same answer at
   equal prominence. The artifact rail is a compact list at rest; expanding
   an artifact widens the rail within a cap instead of squeezing evidence
   into list width, and collapsing returns it to the narrow strip.
5. **Continue:** name the next action precisely. Saving, exporting and
   sharing are different operations. Never show fictional success for a
   missing endpoint.

Every feature considers normal, hover, focus-visible, pressed, pending,
disabled, empty, error, long-content and narrow-width states. Field labels
are persistent; placeholders are examples, not labels. A loading button keeps
its label and geometry and blocks repeat activation. Status uses words as
well as color. On touch layouts, text inputs are at least 16px so iOS does
not zoom the page on focus. Check 390px, dark mode, and keyboard.

## Agent reference: depth ladder, accent scarcity, type targets

Distilled from the awesome-design-md catalog analyses (Linear, Notion, OpenAI).
Hard constraints when generating or reviewing UI.

### Depth ladder

Depth is carried by the surface ladder plus hairlines — never decorative
shadows.

| Level | Treatment | Use |
|---|---|---|
| 0 flat | No shadow, no border | Body type, page canvas |
| 1 hairline | 1px soft line border, no shadow | Cards, table frames |
| 2 raised | Hairline + hairline shadow | Sticky toolbars, active panels |
| 3 overlay | Overlay shadow + border | Menus, popovers, drawers |
| 4 focus | 2px accent outline | Focus-visible only |

### Accent scarcity

The accent appears ONLY on: primary actions, focus rings, active/selected
state, link emphasis. Never as section background, card fill, decorative
wash, or a second chromatic accent in the same surface. Semantic color
(verdict green/red, apron state) is the only other chromatic presence and
always carries meaning — never decoration.

### Touch and type targets

- Interactive controls hold >= 32px tap height on desktop, >= 44px on touch
  viewports (the `max-md:min-h-11` pattern).
- Display type pairs weight 600-700 with body 400 — never 700+ display over
  bold body text.
- Negative letter-spacing on display sizes only; body and metadata run at
  natural tracking.
- Numeric columns: `tabular-nums`, right-aligned, unit-bearing headers.

### Iteration guide for agents

1. Change one component at a time and name the token you use; a literal
   color or ad-hoc radius in a screen file is a violation.
2. Hierarchy through typography first, surfaces second, color last.
3. If you add a shadow, name its depth-ladder level and why the surface
   ladder was insufficient.
4. Empty, loading and error states are part of the component — show them in
   `/design-system` when changing shared pieces.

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
panel shadow, Lucide icons, motion tokens, voice, and the evidence rules.
