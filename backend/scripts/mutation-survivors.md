# Scoped mutation lanes — initial survivor report

Audit item 35: seeded-mutant harness over the audit-critical modules. The harness
is `backend/scripts/mutation_lane.py`, the catalog is
`backend/scripts/mutation_catalog.json` (31 mutants, 6 lanes as of the latest
catalog revision), and CI wiring lives
in `.github/workflows/mutation-lanes.yml` as a non-blocking job
(`continue-on-error: true`) scoped to pull requests that touch the lane files.
This is intentionally not a whole-repo gate.

The survivor tables below are a dated snapshot of the initial run (baseline
`origin/dev @ 642174407`, catalog at 26 mutants and 5 lanes). They are not
refreshed as the catalog grows; re-run the harness for current survivors.

## How to run

```sh
python backend/scripts/mutation_lane.py --validate-only   # catalog integrity
python backend/scripts/mutation_lane.py --self-test       # harness detects seeded mutants
python backend/scripts/mutation_lane.py --out report.json # full run (~4 min)
python backend/scripts/mutation_lane.py --lane cap-rules  # one lane
python backend/scripts/mutation_lane.py --mutant tl-const-tpe-cushion
```

TypeScript lanes rebuild `backend/analyst/dist` per mutant because the node test
suites import compiled output; the harness restores each source file
byte-identically after every mutant (verified in `test_mutation_lane.py`) and
rebuilds dist from clean sources at the end. Python lanes run the scoped pytest
files directly. A mutant is **killed** when the lane suite (or the TypeScript
build) fails or times out, **survived** when it passes.

## Baseline result (initial run, origin/dev @ 642174407)

**8 killed / 26 total, 18 survived, 0 errored.**

Killed: fp-arith-apron-room, fp-cond-roster-completeness, fp-comp-payroll-semantics,
cr-const-low-tier-cushion, cr-arith-high-tier, cr-arith-witness-high-tier,
tl-const-tpe-cushion, tl-comp-stepien-window.

Survivors are lane-scoped: a survivor means the lane's scoped suite does not
detect the mutation, not necessarily that no test in the repo would.

## Survivors mapped to concrete missing semantic tests

### verify-answer lane — 5/5 survived

| mutant | missing semantic test |
| --- | --- |
| va-const-money-expand-threshold | a prose claim carrying a bare number in [1 000, 100 000) (attendance, square footage) must not gain a spurious millions-scale candidate, while a bare salary-scale number ≥ 100 000 must; no current test exercises `expandMoney`'s suffix-less branch across that threshold |
| va-comp-percent-range-upper | boundary test at exactly ±100 for the decimal-as-fraction expansion (`num / 100` candidate); tests cover interior decimals but never the inclusive boundary |
| va-tolerance-payroll-margin | a figure 3–50 % away from payroll must not satisfy the cap-threshold disambiguation filter near line 1429; tests assert exact matches but never near-miss rejection inside the widened band |
| va-const-rounding-band | claims 10–20 % off evidence must be excused as rounding while 20–25 % off must be flagged; `verify-numeric-matrix` only exercises the 0.051 interior, never the upper band edge |
| va-cond-raw-dashdot | suspected **equivalent mutant**: `Number("-.")` is `NaN` and is filtered by the downstream `Number.isFinite` guard regardless of the literal exclusion; worth a regression test asserting degenerate tokens (`"-."`, `"+."`) never surface as claims, which would prove the equivalence or expose the gap |

### fastpath lane — 2/5 survived

| mutant | missing semantic test |
| --- | --- |
| fp-comp-cap-tax-ordering | degenerate cap frame with cap exactly equal to the tax line must be rejected by `capFrameOrdered`; existing ordering tests use strict inequalities only |
| fp-comp-payroll-positive | a `payroll` of exactly 0 must reject the fast-path read; tests cover null/negative but not the zero boundary |

### pi-submit-audit lane — 5/5 survived

All five survivors share one root cause: the lane's fixtures always stub
`dataToolCalls: () => 1` with populated sources/results and never step the audit
state machine to its rejection-cap boundaries.

| mutant | missing semantic test |
| --- | --- |
| psa-comp-zero-evidence | exercise `zeroEvidenceOnSubmit` end-to-end: zero data calls, zero sources, zero connected results on a data ask must hard-reject even with clean lexical flags |
| psa-comp-rejection-cap | step `submitAuditRejections` to exactly `SUBMIT_AUDIT_MAX_REJECTIONS` and assert acceptance-with-disclosure triggers at equality, not one later |
| psa-comp-resubmission-cap | identical-resubmission branch at exactly the cap: budget-exhaustion acceptance must fire for nonfatal gaps and never for fatal ones |
| psa-comp-stalled-signature | a second rejection carrying a *different* gap signature must not count as stalled repair; conversely the same signature must |
| psa-const-flag-cap | exact truncation content of `capAuditFlags` with five or more flags: assert the first four survive verbatim and the overflow suffix is exactly `+N more of the same class` |

### cap-rules lane — 3/6 survived

| mutant | missing semantic test |
| --- | --- |
| cr-comp-lowmax-tier | outgoing salary exactly equal to `band["low_max"]` must select the 200 %-plus-$250k rule label (inclusive boundary); tier tests use interior values only |
| cr-comp-transition-window | the 2023-24 transitional 110 % matching applicability window: incoming above vs below `outgoing * 1.1` must flip `applicable`; no test drives the transition branch at all in this lane |
| cr-tolerance-nearest-thousand | scaled expanded-TPE cushions for post-2026 seasons must round at the $500 half-step exactly; tests pin exact season constants but never the scaled-fallback rounding |

### trade-legality lane — 3/5 survived

| mutant | missing semantic test |
| --- | --- |
| tl-comp-bird-raise | boundary test at exactly a 120 % raise (`new_salary * 5 == prior_salary * 6`) for the bird-type-raise apron trigger |
| tl-const-weekday-cutoff | deadline rolling must skip both Saturday (`weekday() == 5`) and Sunday; tests cover Sundays/holidays but never a Saturday deadline |
| tl-cond-tpe-cushion-active | expired or inactive TPEs must carry zero cushion in `_public_tpe`; tests exercise active exceptions only |

## Notes

- The harness is deterministic: the catalog is fixed strings, applied one at a
  time, and validation fails closed if any `find` string drifts (exactly-one
  occurrence required), so upstream edits to the five target files force catalog
  maintenance instead of silently skipping mutants.
- Killed mutants are not proof of suite quality in general — only of the scoped
  lane. Widening lane scope (more test files per lane) is a valid follow-up but
  must be weighed against runtime, since every TS mutant pays a full dist build.
- survivors.json artifacts upload in CI for diffing survivor drift across PRs.
