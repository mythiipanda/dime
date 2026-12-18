# Visual pattern library — basketball analytics, rewritten for Dime

Distilled from direct study of dunksandthrees.com/epm, cleaningtheglass.com,
bball-index.com, and basketball-reference.com (December 2025 captures). Each
pattern is rewritten in Dime's design language: semantic tokens from
`app/globals.css`, beui/Plus Jakarta Sans/IBM Plex Sans type, low-emphasis chrome,
monochrome-plus-one-accent. Nothing here is decoration — every pattern earns
its place only when it answers a question words or plain numbers cannot.

Tony's standing rule applies throughout: visuals only when helpful, never
decoration. The "earned when" line is the gate; if a surface cannot meet it,
ship the plain table.

---

## 1. Leaderboard row anatomy

**Source:** dunksandthrees.com/epm — the gold standard stat-dense leaderboard.

**What they do:** each row is a fixed-height strip: rank number in a right-hand
gutter, player identity column first (see pattern 2), then a long
run of right-aligned metric columns. The one metric the table is sorted by is
visually emphasized (heavier weight, slight tint), and its column header
carries the active sort arrow. Column clusters sit under grouped super-headers
(Role / Scoring / Shooting / Rebounds / Handle / Defense) so twenty-plus
columns stay scannable. The header row repeats at the bottom of the table for
long lists.

**Earned when:** the reader's task is rank-order lookup and comparison across
many players at once — leaderboard artifacts, season leaderboards, comparison
tables of ten or more rows.

**How it renders in Dime:**

- Row height compact but not cramped; hairline `line` row separators, no zebra
  fill. Zebra striping is noise once `tabular-nums` alignment does its job.
- Rank gutter: `--ink-3`, `--font-mono` `tabular-nums`, right-aligned, no "#"
  glyph, no medal colors. Rank is data, not celebration.
- Exactly one emphasized column: the sorted key. Emphasis is `ink` weight
  600 plus a whisper of `accent-tint` column wash — never a filled header,
  never green/red.
- Super-headers: `ink-3` uppercase micro-labels spanning their column group,
  separated by `line` at the group boundary only. Groups replace the need for
  column-level icons.
- Bottom-of-table repeated header only when the list exceeds one viewport;
  otherwise it is chrome spam.
- Surfaces: leaderboard artifacts, `RecordsTable` derivatives, league-wide
  comparison views.

## 2. Headshot + identity column composition

**Source:** dunksandthrees (every row), bball-index player cards.

**What they do:** small square/circle headshot at the left edge of the first
column, then two lines: player name in body weight, and a muted metadata line
packing team, position, and height/age into one low-emphasis string ("SAS, F-C 7'4"
235, 22"). The identity column stays pinned when the table scrolls.

**Earned when:** rows are people and the reader is scanning by recognition,
not only name — leaderboards, comparison rows, comp searches. Never in pure
team or cap tables.

**How it renders in Dime:**

- Headshot 28–32px, rounded per the global radius token, no ring, no drop
  shadow, no team-color tint behind it. Flat neutral `inset` placeholder when
  no image resolves.
- Name `ink` weight 500, single line, truncated with ellipsis — never wrapped.
- Metadata line `ink-3` at caption size, comma-separated, one line: team,
  position, one physical/age datum at most. Glyph separators are slop —
  commas or whitespace carry the grouping. Resist stuffing the bio in.
- This is the pinned first identity column the table-overflow rule already
  requires; the fade at the scroll edge applies to it unchanged.
- Surfaces: player leaderboard rows, compare head-to-head rows, player_card
  artifact header (already close — align the metadata packing).

## 3. Value-over-percentile dual-layer cells

**Source:** dunksandthrees/epm — every numeric cell carries the raw value
large and a small percentile rank directly beneath it.

**What they do:** two-tier cell: "46.4" in cell-size numerals with "99" in
much smaller, muted type below. The reader gets magnitude and league context
in one glance without a second table.

**Earned when:** percentile context changes the interpretation of the number —
impact metrics, shooting efficiency, rarity claims ("only three players…").
Not earned in counting stats where raw magnitude is the whole story.

**How it renders in Dime:**

- Value line: `tabular-nums`, right-aligned, `--font-ui` (the mono role
  aliases the UI family per DESIGN.md; table numerals ride IBM Plex Sans
  tabular).
- Percentile line: `ink-3`, caption size, plain integer, no "th" suffix, no
  percent sign — density depends on the reader learning the grammar once from
  a column footnote or units line in the table header.
- No color scale on the percentile itself. The number is the encoding; tint
  comes only from pattern 4 where the whole column is scaled.
- Surfaces: player_card metrics, leaderboard cells for impact stats.

## 4. Diverging z-score / rank cell tint

**Source:** cleaningtheglass (orange/blue rank chips per cell), bball-index
LEBRON leaders (continuous blue-positive/red-negative scaled cells),
dunksandthrees (subtle green/red on +/- splits).

**What they do:** cells carry a background tint scaled to the value's rank or
z-score within the column, so the table surface itself becomes a heatmap of
strengths and weaknesses. CTG discretizes into rank chips; BBI uses a
continuous fill.

**Earned when:** the reader scans many columns for the shape of a player or
team — where is this row unusually strong or weak. Never for a single column
or a yes/no fact. DESIGN.md already bans green-for-favorable; a diverging
scale encodes *unusualness*, not goodness, and must say so.

**How it renders in Dime:**

- This is a labelled continuous data scale — the one place a gradient wash is
  legal per DESIGN.md. Use a real diverging scale (their blue/orange reads
  well in both themes); extremes get the saturated end, the league-average
  midpoint is transparent, not white-on-white.
- Keep cell text `ink` for contrast in both themes; never invert text to white
  inside tinted cells without checking the token pairing in dark mode.
- Legend is mandatory once, in the table footer or units line: "cells tinted
  by percentile within column." Without the label it reads as decoration.
- Cap the chroma: tint alpha low enough that the hairline row separators still
  read. If the table looks like a candy wrapper, the alpha is too high.
- Prefer column-wise normalization and declare it; mixing row-wise and
  column-wise scaling in one table is a lie.
- Surfaces: four-factors-style team tables, player profile strength/weakness
  grids, lineup comparison tables.

## 5. Pinned league-average reference row

**Source:** cleaningtheglass — an italic "Average" row pinned above all team
rows, outside the sort order.

**What they do:** the first body row is the league average, visually distinct
(italic there) and immune to sorting, so every other row can be mentally
diffed against it at any scroll position near the top.

**Earned when:** rows are meaningfully compared against a baseline — league
average, positional average, salary-cap line. Not earned when the table is
already a ranking where rank 1 is self-evidently the reference.

**How it renders in Dime:**

- Reference row renders in `ink-2` weight 400 (not italic — italic is not in
  our type voice), separated from the body by `line-strong` instead of the
  usual `line` hairline.
- It never sorts, never counts in the row count, and its label is its name:
  "League average" or "Position average", not a bare "Avg".
- Optionally freeze it with the header on vertical scroll; do not duplicate
  it at the bottom.
- Surfaces: team comparison tables, positional leaderboards, cap tables
  against the apron lines.

## 6. Sortable column header affordances

**Source:** dunksandthrees (click-anything headers, active sort column
tinted, arrow on the sorted key), basketball-reference (the shared-table
vernacular every analyst knows: click header to sort, no explicit arrows
until interacted).

**What they do:** the entire header cell is the click target; the sorted
column is the one emphasized column in the table (pattern 1); direction is
one small arrow glyph. Grouped super-headers don't sort — only leaf columns
do.

**Earned when:** the reader's question is reorderable — "who leads in X" for
several plausible X. A fixed-rank artifact (top-10 of one metric) does not
earn sorting chrome.

**How it renders in Dime:**

- Header cell is one button, full-cell hit area, keyboard-focusable with the
  visible accent focus ring. `aria-sort` on the active column.
- Arrow: single small caret in `ink-2`, ascending/descending; no arrow at all
  on unsorted columns until hover/focus reveals a faint one (`ink-3`). Never
  the double-headed unsorted glyph pair — it is chrome noise repeated twenty
  times per table.
- Sorted column emphasis as in pattern 1; there is exactly one sorted column
  at a time.
- Headers right-align above right-aligned numeric cells, matching the
  evidence rule already in DESIGN.md. Super-header groups (pattern 1) carry
  no sort behavior.
- Surfaces: every leaderboard table artifact, `RecordsTable` when rows
  exceed a screenful.

## 7. Dense numeric table typography

**Source:** all four sites converge on the same vernacular — this is the
shared-table language every analyst reads natively.

**What they do:** one decimal place everywhere (even whole numbers read
"32.0"), uniform precision down a column, compact but airy row rhythm,
uppercase micro column labels, units declared once in the header rather than
repeated per cell.

**How it renders in Dime (mostly already canonical — this pattern documents
the reasons):**

- `tabular-nums` always, right-aligned numerics with right-aligned headers,
  consistent precision per column, no fake precision. Thousands separators
  from four digits. These are DESIGN.md evidence rules; the external study
  confirms they are the analyst vernacular, not a taste choice.
- Column labels uppercase caption-size `ink-3` letterspaced micro-labels —
  the labels recede, the numbers lead.
- One decimal for rates and per-game stats; integers for counting stats;
  never mix inside a column.
- Dense means dense: padding comes out of cell padding, not font size. Body
  numerals stay at `--type-ui`; dropping below caption size for data is a
  rejection.
- There is no separate mono face: code, SQL, and live-updating numbers all
  set in IBM Plex Sans, since `--font-mono` aliases `--font-ui`. Table
  numerals are the same family with `tabular-nums` — bbref reads "mono-ish"
  because of alignment and density, not because of the typeface.
- Surfaces: all of them; this is the floor every numeric table stands on.

## 8. Distribution strip (beeswarm alongside the leaderboard)

**Source:** dunksandthrees/epm — a dot-strip panel beside the table plotting
every player's EPM as one dot along a z-score axis, forming a beeswarm that
shows the shape of the distribution (elite cluster, fat middle, long tail).

**What they do:** each row in the table has a dot; the strip makes "how far
ahead is #1" a visual fact instead of an arithmetic exercise.

**Earned when:** the distribution shape is the insight — outliers, tiers,
gaps between clusters, "there are only two players in this class." Never for
a uniform or small-N table where the strip is a straight line of dots.

**How it renders in Dime:**

- One column of dots, horizontal z-score axis, zero line as a `line-strong`
  rule, axis tick labels in mono `ink-3` at the margins only.
- Dots small, `ink-2` at partial alpha so overlap builds density naturally;
  the rows currently visible in the companion table highlight in `accent` —
  that is the one legal use of accent in the strip, because selection is
  action, not data hue.
- No color-by-value on dots: position already encodes value; double-encoding
  with hue is decoration.
- Surfaces: impact-metric leaderboard sidecar, comp-search results, draft or
  free-agent class shape questions. Lives beside the table in wide layouts,
  collapses behind a toggle in narrow ones.

## 9. Comparison rows (head-to-head pair layout)

**Source:** basketball-reference player pages and vs-finder vernacular,
bball-index head-to-head cards.

**What they do:** two players anchored at left and right (or as two rows
directly adjacent and pinned), shared column of metric labels, values
mirrored; the better value per row is sometimes bolded. The key move is that
the comparison is a *joined pair* — not two separate cards the reader must
diff by eye.

**Earned when:** the question is explicitly "A vs B" — trade comparisons,
comp candidates, free-agent decisions. Not earned for three or more entities;
that is a leaderboard and uses pattern 1.

**How it renders in Dime:**

- Two adjacent pinned rows in one shared table beat mirrored columns: shared
  headers, shared scale, shared tint normalization (pattern 4 compares
  honestly only within the same column scale).
- Row-level delta column optional at the right edge, signed, `tabular-nums`,
  no color — the sign and magnitude are the encoding.
- Identity columns per pattern 2; both headshots same size, same treatment —
  visual parity is part of honest comparison.
- Never bold the "winner" of each row automatically; bolding favorable
  figures is the banned celebration pattern in another costume. If a verdict
  is warranted, it is a prose line under the table.
- Surfaces: compare view, trade machine outgoing/incoming rows, comp
  artifacts.

## 10. Player-card grade-and-percentile tiles

**Source:** bball-index homepage player cards — headshot, role badges, then
offense/defense tiles pairing a letter grade ("A+") with a percentile
("99th") and the headline impact number with MPG in a footer strip.

**What they do:** compress a scouting profile into a card: identity, role
archetype labels, two or three graded dimensions, one headline number.

**Earned when:** the surface is a browsing/entry surface — pick a player to
dive into. Inside an analytical answer the evidence table beats the card;
cards summarize, tables prove.

**How it renders in Dime:**

- Card is flat: hairline `line` border or none, `surface` fill only if the
  card sits on `canvas`, no shadow (shadow is reserved for overlays).
- Letter grades are *not* our vocabulary — they import a school metaphor and
  hide the scale. Use the percentile integer itself, large, with the small
  dimension label ("offense", "defense") in `ink-3` — same information,
  honest units.
- Role badges are real metadata and may use outlined chips in `ink-3`;
  never pill spam — cap at two roles, the rest in prose.
- Headline metric footer: value in `tabular-nums` with its unit and sample
  context ("+5.34 LEBRON, 34.3 MPG"), one line, `ink-2`.
- Surfaces: player picker/browse surfaces, comp search results. Inside the
  chat artifact stream, player_card already owns this job — align it to this
  anatomy rather than growing a second card.

---

## Anti-patterns confirmed by the study

Things the reference sites do that Dime explicitly does not import:

- **Zebra striping plus full gridlines plus tint** (bbref busy tables): one
  horizontal hairline system is enough; pick at most one additional encoding.
- **Ads-shaped holes and video embeds mid-table** — obviously, but worth
  naming: nothing may interrupt the evidence flow of a table.
- **Team-color branding on player identity** (bbref/BBI accents): Dime stays
  monochrome; team identity lives in the word, not a hue.
- **Percentile color scales without legends** (D&T's red/green subscript
  numbers): any chromatic encoding without a declared scale is noise here.
- **Letter grades** (BBI): they compress honestly only for subscribers who
  learned the curve; we ship the percentile itself.
