# Operations

Runbook for maintaining the data warehouse behind Dime. The pipeline is
`backend/scripts/refresh_warehouse.py`; everything below is sourced from it.
For architecture and ownership boundaries see [ARCHITECTURE.md](ARCHITECTURE.md).

## What a refresh does

A refresh is one end-to-end pass:

1. **Baseline pull** — downloads the current published warehouse from the
   Hugging Face dataset (`mythiix/dime-warehouse` by default, override with
   `--dataset` or `DIME_WAREHOUSE_DATASET`) into a work dir, snapshots row
   counts per table and per season-slice, and writes a rollback copy. With
   `--from-local` it seeds the local `backend/data/warehouse.duckdb` copy
   instead of pulling.
2. **Seeding** — runs the seeder chain (56 seeders) in dependency order against
   the copy. Seeders are upsert-incremental: daily seeders pull what is new,
   historical seeders are mostly no-ops once backfilled. A transient-network
   failure signature earns one automatic retry after 60s; `stints` runs as
   parallel season slices.
3. **Row-count gate** — no table may lose rows versus baseline (and no
   historical season-slice may shrink), unless the loss is documented in the
   repair ledger. On failure nothing is published: the pre-seed copy is
   restored, but the seeded state is preserved at `warehouse.seeded.duckdb`
   and the checkpoint is kept, so seeding work is not lost.
4. **Post-seed migrations and repairs** — dedupe, provenance labeling, game-id
   and season-tag normalization, player-key backfills, and reconciliation
   passes run automatically. Their intentional row removals are written to the
   repair ledger.
5. **Invariant gates** — internal-consistency invariants (thin seeding, count
   inflation, missing columns, partial coverage, registration, provenance
   contracts) are hard gates: a violation refuses publish outright. The
   runtime warehouse (`warehouse-runtime.duckdb`) is synced and gated too.
   Freshness and currency failures are softer: fresh data is still published
   and the stale tables are named in the output.
6. **Publish** — one commit to the Hugging Face dataset carrying
   `warehouse.duckdb`, the runtime copy, the checksum, the manifest, the
   dataset card, and the data dictionary. Publishing requires `HF_TOKEN`.
   If the remote sha256 already matches, the commit is skipped.

## How often

The freshness contract lives in `FRESHNESS_RULES`
(`backend/shared/tools/league/briefings.py`) and classifies every table:

- **Daily in season** (36-hour max age; treated as weekly in offseason
  months): scoreboard, standings, boxscores, gamelogs, shots, injuries,
  news, transactions, future picks, leaders, team ratings, lineups, wowy,
  on/off, clutch, hustle, schedule, rosters, advanced metrics, four factors.
  In season, refresh daily; the scoreboard family is what users notice first.
- **Weekly** (7-day max age): salaries, cap players/room, contracts, free
  agents, prospects, combine.
- **Seasonal** (400-day): tracking seeds, preseason projections, playoffs,
  playoff gamelogs, draft boards, playtypes, player dimension, coaches,
  officials.
- **Static / derived** (no age limit): historical seeds and offline-derived
  tables (`silver_player_impact`, stints, draft value curve, games missed,
  wowy_derived). These only change when their seeder or derivation
  changes — refresh them after landing a seeder fix, not on a schedule.

A silver table missing from `FRESHNESS_RULES` fails the registration gate, so
new tables must declare a class when they are added.

## Commands

Run from the repo root with the backend venv. `HF_TOKEN` must be set for the
pull and publish steps.

```sh
# Full refresh — all 56 seeders, publish at the end
cd backend && .venv/bin/python scripts/refresh_warehouse.py

# Targeted refresh — one or a few seeders, comma-separated
.venv/bin/python scripts/refresh_warehouse.py --seeders current_season,scoreboard

# Seed the local copy instead of pulling the published baseline
.venv/bin/python scripts/refresh_warehouse.py --from-local --skip-publish

# Inspect without writing: seeders that support it run with --dry-run
.venv/bin/python scripts/refresh_warehouse.py --dry-run
```

Seeder names are the first element of each tuple in the `SEEDERS` list at the
top of `refresh_warehouse.py` — e.g. `current_season`, `boxscores_incremental`,
`player_impact`, `wowy`. A targeted selection auto-expands with the downstream
derivations declared in `SEEDER_DEPENDS`, so a surgical run cannot rewrite a
table while leaving its derivations stale: each auto-included seeder is named
in the output with what it derives from, and the expansion is part of the
checkpoint fingerprint.

## Interruptions and failures

Keep the work dir (`--work-dir`); it holds the checkpoint, the rollback copy,
and the repair ledger. An auto-created work dir is pruned after 48h, or
regardless of age when free disk drops below 4GB.

```sh
# Resume an interrupted run — completed seeders are skipped
.venv/bin/python scripts/refresh_warehouse.py --resume --work-dir /path/to/dime-refresh-XXXX

# After a row-count gate failure: validate the vanished rows named in the
# output. If they are intentional removals, record per-table counts in the
# repair ledger, then continue without reseeding:
echo '{"silver_example": 123}' > /path/to/workdir/warehouse.duckdb.repairs.json
.venv/bin/python scripts/refresh_warehouse.py --continue-seeded --work-dir /path/to/workdir
```

The checkpoint carries a fingerprint of the dataset, season, seeder subset,
and local/remote mode — `--resume` and `--continue-seeded` refuse to continue
a run started with different arguments.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | success (or `--skip-publish` staging complete) |
| 2 | local warehouse missing with `--from-local` |
| 3 | a seeder failed — fix and `--resume`; failed/skipped seeders rerun |
| 4 | row-count gate failed — nothing published, seeded state preserved |
| 5 | publish produced no commit |
| 6 | freshness hard failure — fresh data WAS published, stale tables named |
| 7 | invariant gate refused publish, or bad `--resume`/`--continue-seeded` args |
| 8 | preflight: upstream hosts unreachable — allowlist or wait out the outage |

## Notes

- The season defaults to the current one; override with `--season`.
- `--allow-shrink` bypasses the row-count gate entirely — almost never right;
  prefer the repair ledger, which documents exactly what was removed and why.
- `--skip-publish` stages a refreshed warehouse in the work dir without
  publishing — the right mode for validating a seeder change locally.
- Freshness warnings name tables whose upstream sources are blocked; the
  publish still completes because stale-but-honest data beats no data.

## Known upstream boundary: silver_contracts is a frozen snapshot

`silver_contracts` comes from a HuggingFace mirror of the HoopsHype salaries
endpoint captured 2026-07-07 — the first week of free agency. HoopsHype is
now paywalled end to end (HTTP 402 on both the HTML pages and the GraphQL
endpoint, verified 2026-12-18), so the mirror can never refresh. Coverage of
post-snapshot signings is gap-filled live: `seed_recent_market.py` overlays
rows from basketball-reference's per-team contracts pages for players the
snapshot lacks entirely, stamped with their access date. Frozen rows are
never revised — bbref reports post-trade team-paid amounts while cap sheets
track cap hits, so overlaying corrections would be unverifiable judgment
calls. Dedupe is by resolved player id, since the two sources use different
name forms.

What this does NOT affect: the cap sheet, payroll, and trade-matching paths
read `silver_salaries` (scraped live from basketball-reference by
`seed_salaries.py`), which is current. What it does affect: agent SQL queries
against `silver_contracts` directly, two-way metadata, cap-hold inference
(already disclosed as incomplete), the trade replay oracle, and the payroll
invariant. Corrections for individual players go through
`scripts/contract_overrides.py` with a citation and proof.

Post-migration residual (verified 2026-12-18): 21 deep-bench players remain
uncovered — they are absent from basketball-reference even after
suffix-insensitive matching (`normalize_name` strips Jr./Sr./II/III/IV on both
sides). bbref contracts pages carry standard NBA contracts only, so post-snapshot
two-way and camp signings are covered by neither source; this is a true upstream
boundary, not a parsing gap.

The real root fix is migrating `silver_contracts` to derive from the same
live basketball-reference ingestion that powers `silver_salaries` — a schema
migration (options, two-way flags, per-season rows), not a re-pull.

## Landing media

The landing's product crops (`site/public/media/crop-*.png`) and link-preview
card (`site/public/og.png`) are photographs of the running product, not
illustrations. Any change to a crop-visible surface — layout restructuring,
token or type shifts, icon-set migrations, copy inside the captured region —
staleness-checks them; a crop showing a product that no longer exists is worse
than none.

Recapture procedure (verified 2026-12-18): boot the backend host and frontend
dev server per the quickstart, drive a Chromium session over CDP with
Playwright, hide scrollbars (`*::-webkit-scrollbar{display:none}` plus
`scrollbar-width:none`) in an init script.

- Desktop crops: viewport 1160x580 at deviceScaleFactor 2, screenshot clipped
  to the `main` bounding box (928x580 logical) — output 1856x1160.
- Mobile crops: viewport 390x2400 at deviceScaleFactor 2 full-page, then
  PIL-crop a 768x480 device-pixel window positioned on the numbers region of
  each surface, matching the existing compositions (hero card for cap, verdict
  banner for trades, net-edge block for scout, outcome numbers for scenarios,
  results table for notebooks, metric rows for compare).
- State reproduction: `/cap?team=DAL` and scout auto-populate; trades clicks
  the Kyrie Irving and Jalen Brunson rows; scenarios types into the two
  `Player to send` fields and commits each with Enter (plain fill does not
  stick — the typeahead selection is required), then Add move; compare takes
  `players=203999:2025-26,203954:2025-26` in the URL. Notebooks are
  thread-scoped: create, fill, run, expand source, and capture in a single
  browser session, because a fresh context sees an empty notebook list.
- og.png: serve the static export with its base path intact (symlink `out`
  as `dime` inside a scratch directory and serve that), then capture the hero
  at viewport 1200x630.

Values in crops must stay consistent with the numbers the landing copy quotes
(cap room, trade-matching shortfall, net rating edges, compare stat lines) —
the copy and the evidence should never disagree.
