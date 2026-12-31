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

## Workspace walkthrough

Use a clean project and the [local launcher](README.md#quickstart). The payroll walkthrough needs no credentials.

1. Name the project **Boston team options**. Choose **Try Boston payroll**, leave the example tax line at $200,428,000 and choose **Create dashboard**.
2. Inspect the signed salaries, largest contracts and pending options. Open **Notebook** to show the source revision and SQL, then return to the dashboard.
3. In **Sources**, open the Boston contracts and choose **Download CSV**. Change only Jordan Walsh’s status from `Option` to `Signed`. Use **Refresh** with that file. Give the scenario a recognizable title if you rename it.
4. On the dashboard, choose **Review updates**. The four affected outputs should show $190,904,217 becoming $193,310,422 and $9,523,783 becoming $7,117,578. The all-contracts chart is unchanged. Save in one revision, inspect History and download the offline snapshot.
5. Use the dashboard as the poster. Check playback, captions and the new duration in the page and README. Keep the MP4, poster and WebVTT track together in `site/public/media/`.

## Agent recording

Use a separate, clean project for the recording. The [dashboard walkthrough](#workspace-walkthrough) works without a provider. Generating a fresh answer requires an approved model and may cost money.

1. Create the Boston payroll example without changing the contracts. In Ask, choose the December 2 contract source and ask “How much would it cost Boston to pick up all three team options? Show each salary and the total.”
2. Check the three option salaries directly in the file. Their sum is $7,818,189. Open the total and Jordan Walsh’s salary to confirm both refer to the selected revision. Check the saved answer after reloading.
3. Capture the actual submission and result at 1360 × 850. Keep the source, model and duration visible. Disclose edits to waiting time or a cut to the saved result. Never substitute a replay fixture. Keep the MP4, full-window poster and English captions together under `site/public/media/boston-options.*`.
4. Check both videos in `#harness` and `#walkthrough` after exporting the site. Verify captions, the dollar amounts and the README links on desktop and phone.

## Landing media

The screenshots in `site/public/media/crop-*.png` and [the README example](assets/readme/agent.png) come from the running app with the local example or warehouse. Refresh a screenshot when its controls, data or typography change. Use a clean workspace without private conversations, keys or personal data.

Start the app with [the quickstart](README.md#quickstart). Use Chromium in light mode with reduced motion and hidden scrollbars. Wait for fonts and data, then check the visible team, season, units and result against the page copy.

| Surface | Reproduce the state |
| --- | --- |
| Ask | Reopen the Boston options answer above. Inspect Jordan Walsh’s salary and show the source row, file name and revision. |
| Cap | Open `/cap?team=DAL` and include the contract years through 2029–30. |
| Trades | Open `/trades` and select Kyrie Irving and Jalen Brunson. Include the rule blocking the exchange. |
| Scenarios | Open `/scenarios`, select Derrick White and Michael Porter Jr. using the typeahead, then add the proposed move. |
| Scout | Open `/scout` and wait for the opponent report. |
| Notebooks | Create a notebook, run the query below and expand the source in the same thread. |
| Data | Open `/data` and show the table and season coverage being discussed. |

```sql
SELECT player AS Player, printf('%.1f PPG', pts / gp) AS Scoring
FROM silver_leaders_pts
WHERE _season = '2025-26' AND gp >= 58
ORDER BY pts / gp DESC
LIMIT 5
```

Capture workspace images at twice the CSS resolution. On a 1192 × 580 desktop viewport, the 264px sidebar leaves a 928 × 580 crop for the workspace. Export 1856 × 1160 pixels. For Ask, allow extra viewport height for the header and composer. On a 390px phone capture a 384 × 240 window centered on the decisive numbers and export 768 × 480 pixels. The README evidence panel uses the full 1440 × 940 app.

For the social card, open the landing export under `/dime/` at 1680 × 882 with device scale factor `1200 / 1680`. Capture the hero to `site/public/og.png` at 1200 × 630. Run `npm run verify` from `site/` after replacing media.
