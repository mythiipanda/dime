# Agent-text ablation pre-registration

Registered before the first ablation run on 2026-12-06 ET.

## Units and tasks

Two held-in DAB v1 dev tasks, selected for low replicate variance and coverage of distinct skill domains:

- `dab-v1-002` — multi-hop warehouse reconciliation over `silver_hist_lineups` grain, deduplication, possession weighting, exact numeric anchors, and a required table artifact.
- `dab-v1-017` — statistical modeling in Python over `silver_hist_player_seasons`, WLS quadratic aging curve, exact numeric anchors, and a required table artifact.

Each replicate runs both tasks fresh against a newly booted host. The mutable run state directory is removed before each replicate. Warehouse files remain frozen byte-for-byte copies of the canonical d14a7bad warehouse.

## Conditions

The clean commits differ only in agent-facing text/skill files:

- **A — full current text**: unmodified `backend/analyst/runtime.ts` system prompt and all 18 analyst skills at base commit `1e12f64d`.
- **B — domain-only text**: a reduced system prompt retaining the operating contract plus NBA/warehouse/statistical domain guidance; all 18 analyst skills remain discoverable. Commit `4a83938d`.
- **C — minimal root text**: a reduced system prompt retaining only the operating contract; zero analyst skill files. Commit `f55c5150`.

The host, model, tools, task data, warehouse, timeout, and judges are otherwise identical.

## Lane and schedule

Model `uvarc:Kimi K2.5`, `--no-llm-judge`, timeout 600 seconds, two tasks per replicate, workers=2. At most two legs (four task streams) run concurrently, registered as `task512` in `benchmarks/dab-v1/lane-ledger.tsv`. Batch order: A1+B1, C1+A2, B2+C2, A3+B3, C3.

## Scoring and prune rule

Primary score: deterministic weighted criterion pass rate per task replicate, on a 0-100 scale. Condition score: median across all valid task-level replicate scores (6 per condition). Secondary probes: valid submission presence, deterministic anchor accuracy, artifact completeness, all-pass rate, tool-call count, elapsed time, and load_skill use.

A run is invalid only for host misconfiguration, warehouse mismatch, port hijack, DNS/connectivity failure, or provider 429/503. Model timeout, failure to submit, and bad answers score zero and are not excluded. Intention-to-treat totals are reported before any per-protocol slice.

Prune rule:

1. The full text set earns retention only if `median(A) >= median(B) + 2` points with no probe regression.
2. The domain-only text/skills earn retention only if `median(B) >= median(C) + 2` points with no probe regression.
3. If neither larger text set clears its margin, delete the larger text that fails and keep the smallest sufficient instruction set. If B clears C but A does not clear B, keep B-shaped domain text and delete A-only prose. Individual skills/files never opened in any successful run are deleted unless independently required by product code or a passing test.

## Blinding and judging

Automated scoring is blind by construction because task IDs are fixed and scoring code does not know condition labels. For qualitative review, final answers and artifacts will be exported under randomized labels with branch names, commit SHAs, run names, and condition names stripped. A separate uvarc Kimi judging context will score the blinded artifacts against the task rubrics; because Tony directed all lanes to uvarc, model-diversity checking does not run and that limitation will be disclosed.

Leak audit: run journals and traces will be examined for `load_skill` calls, file/skill names actually opened, cross-condition filesystem reads, git-history reads, and references to other runs. The product agent cannot open arbitrary repo files through its tool surface, so leak evidence is limited to host/run traces; anything not observable there is marked incomplete rather than trusted.
