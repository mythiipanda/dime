# Backend scripts

Run the diff-scoped lane gate from the repository root before opening a PR:

```bash
python backend/scripts/lane_preflight.py
```

The gate inspects the diff and runs the applicable regeneration, lockfile,
critical-path, and comment-policy checks. Its output names any missing command
or acknowledgment flag. `--full` escalates critical shared-path warnings into
the full noncanonical backend suite; `--json` emits machine-readable results.

Tool schema inputs regenerate `backend/tests/tool_schema_golden.json` through `backend/scripts/write_tool_schema_golden.py --write-golden` and require the committed artifact to be byte-identical to live regeneration. Skill inputs are checked by semantic contracts in `backend/tests/test_skill_content_pins.py`; there is no exact-hash artifact to regenerate because prose edits must be reviewed for meaning rather than pinned byte-for-byte.

Lane coordination, review state, and merge authorization stay outside this
mechanical gate.

`backend/scripts/prose_lint.py` enforces the DESIGN.md voice rules on tracked
prose surfaces: the banned hype and hedge vocabulary (`revolutionary`, `seamless`,
`robust`, `unlock`, `simply`, `just` and kin) in markdown docs, skills, agent prompts
and frontend or site copy, plus exclamation marks in markdown prose. Code
blocks, inline code, HTML comments and meta files that define the vocabulary
(DESIGN.md, the prose-craft skill, the linter and its test) are exempt;
`leverage` and `elevate` stay out of the repo scan because they are domain
terms in leverage-index and shooting contexts, though the explicit-file mode
still flags them for generated answers. Passing file paths lints those files
with the full slop-tell and density rules instead of scanning the repo.

`backend/scripts/ts_strictness_gate.py` ratchets the TypeScript strictness of
`backend/analyst` beyond the `strict` baseline: `tsconfig.strict.json` enables
`noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`, and the gate compares
per-file error counts against `ts_strictness_baseline.json`. Counts may only shrink;
a grown count or a file missing from the baseline fails the analyst CI lane. When
fixes land, regenerate the ledger with `python backend/scripts/ts_strictness_gate.py --write-baseline`
and commit the shrunken baseline in the same PR.

## silver_player_impact (Floorprint)

`seed_player_impact.py` materializes the Floorprint player-impact table: points
per 100 possessions versus league average, blending the box-score SPM component
with possession-level lineup evidence. The seeder recomputes shrinkage, the SPM
fit, the prior blend and the final blend inline, but reads four versioned input
artifacts from `backend/data/floorprint/` (override with
`DIME_FLOORPRINT_ARTIFACTS`):

- `impact_box_inputs_raw.parquet` — player-season box/hustle/PBP feature inputs
- `impact_rapm_window.parquet` — trailing-three-season ridge RAPM training targets
- `impact_rapm_single_season.parquet` — single-season in-house RAPM lineup component
- `_positions_modal.parquet` — modal positions per player-season

These artifacts are immutable historical derivations (possession-level RAPM fits
and play-by-play feature parses over completed seasons) produced by the fully
scripted lane pipeline — possession extraction and ridge fits, box/hustle/PBP
feature derivations, mean-regression and the SPM fit — whose validation results
are recorded in the metric spec and lane reports. They distribute through the
`mythiix/dime-warehouse` HuggingFace dataset under `floorprint/`: when any is
absent locally the seeder downloads it automatically, so refresh hosts need no
manual staging. They regenerate only when a season completes. For the
in-progress season the seeder uses `silver_on_off_derived` as the lineup proxy
(`lineup_component_source='onoff_proxy'`); as soon as `silver_hist_possessions`
gains current-season rows it fits single-season RAPM inline and the source flips
to `possession_rapm` automatically. Walk-forward validation numbers and the
calibration and proxy caveats are in the pull request that introduced the table.
