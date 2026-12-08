# Cost-to-outcome frontier analysis

## Decision

Dime should not ship hidden difficulty routing yet. The trace evidence supports a measurement-first change: the product now has an offline frontier report that separates outcome reliability, terminal cost, wall-time dispersion, infrastructure failure and per-task score dispersion across the drill and DAB corpora.

A product router would currently rest on three weak assumptions: that a query family can be classified without prohibited keyword routing, that benchmark difficulty labels predict outcomes, and that more intelligence is the limiting input. The first assumption is against the repository boundary, the second is only weakly supported by measured DAB outcomes, and the third is false for the grindy families whose dominant failures are timeout and loop termination.

## Corpus and method

The drill corpus under `/home/ubuntu/synthetic-users/rc-drill` contains 2,577 metadata rows and 2,522 SSE streams across eight repeated task families. The corpus mixes product revisions and lanes. Directory names split it into 2,333 `d-runs`, 216 `g-runs`, and 28 other runs. The current driver source identifies the `g` cohort as `gemini:gemini-3.5-flash-lite`; historical `d` directory metadata does not carry the model, so cohort differences are evidence rather than a clean causal lane comparison.

The DAB history corpus contains 12,601 archived task rows. After quarantining the 1,144 rows marked infra-failed by the benchmark, 11,457 scored rows remain. Those rows also mix models, product arms and dates, so they measure the observed outcome frontier rather than isolate any one causal factor.

Drill usage events are cumulative within a run. The report uses the terminal/maximum input, output and generation values instead of summing events; summing them would multiply-count cost. Correctness is an outcome metric: a missing or failed answer is incorrect. `correct/completed` is reported separately so exactness conditional on termination stays visible.

The exact scorers cover the four drill families with declared truth:

- `rc1-trade`: payroll `$219,763,627`, second apron `$221,686,000`, room `$1,922,373`, and a negative affordability conclusion.
- `rc2-capsheet`: payroll `$206,935,956`, first apron `$209,015,000`, and derived room `$2,079,044`.
- `rc3-fast`: Luka Dončić and `35.8` points per game.
- `rc5-adversarial`: payroll `$160,105,139` and rejection of the second-apron premise.

`rc4`, `rc6`, `rc7` and `rc8` do not have declared truth in the drill battery. The report measures their termination and cost but does not invent correctness labels.

Reproduce the measurements with:

```bash
python backend/scripts/frontier_trace_report.py \
  --drill-root /home/ubuntu/synthetic-users/rc-drill \
  --drill-battery /home/ubuntu/synthetic-users/rc-drill/rc-drill.json \
  --dab-history /home/ubuntu/repos/dime-internal/benchmarks/dab-v1/history \
  --out frontier-report.json
```

## Drill frontier

| family | outcome class evidence | runs | completed | correct/all | correct/completed | wall median / p90 | tools median / p90 | input tokens median |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `rc1-trade` | high-variance, high-stakes multi-step analysis | 329 | 89.1% | 25.2% | 28.3% | 298.5s / 478.0s | 16 / 32 | 494,694 |
| `rc2-capsheet` | deterministic lookup shape, not yet operationally solved | 325 | 94.2% | 70.5% | 74.8% | 112.1s / 211.0s | 10 / 19 | 345,535 |
| `rc3-fast` | deterministic lookup shape, cheapest family | 325 | 93.5% | 70.8% | 75.7% | 66.1s / 171.8s | 7 / 20 | 216,825 |
| `rc4-artifacts` | multi-step table/artifact synthesis, correctness unmeasured | 325 | 94.2% | — | — | 191.9s / 407.2s | 14 / 31 | 436,188 |
| `rc5-adversarial` | exact lookup plus premise rejection | 324 | 94.4% | 76.5% | 81.1% | 84.7s / 176.0s | 8 / 18 | 247,546 |
| `rc6-scaffold-canary` | infrastructure/grind bound | 323 | 82.7% | — | — | 269.2s / 454.9s | 32 / 67 | 657,824 |
| `rc7-termination-probe` | infrastructure/grind bound | 325 | 80.9% | — | — | 322.4s / 491.9s | 37 / 60 | 756,395 |
| `rc8-notebook-adoption` | deliverable composition, correctness unmeasured | 303 | 88.5% | — | — | 304.0s / 488.6s | 18 / 40 | 594,478 |

Wall time is saturation-contaminated and informational. The dispersion is still diagnostic: the simple lookup families have low medians but long p90 tails, while `rc6` and `rc7` are expensive even before judging answer quality.

### Lane-cohort contrast on scored families

| family | `d-runs` correct/all | `d-runs` correct/completed | `d-runs` wall median | `g-runs` correct/all | `g-runs` correct/completed | `g-runs` wall median |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `rc1-trade` | 21.4% | 23.8% | 315.1s | 74.1% | 80.0% | 43.3s |
| `rc2-capsheet` | 69.5% | 73.5% | 116.6s | 85.2% | 92.0% | 34.9s |
| `rc3-fast` | 69.5% | 73.7% | 74.4s | 88.9% | 96.0% | 20.8s |
| `rc5-adversarial` | 75.9% | 80.2% | 88.0s | 88.9% | 92.3% | 32.5s |

This is the central cost-to-outcome signal. `rc1` is not merely slow: its outcome varies sharply by cohort, while exact simple lookups become much more reliable on the stronger/faster cohort. But the comparison is confounded by time and host revision, and even `rc2` is only 92.0% correct among completed `g` answers. That is not the near-perfect reliability required before bypassing the analyst with a deterministic fast path.

## DAB outcome evidence

| difficulty | scored rows | weighted mean | weighted median | all-pass | deterministic anchor mean | latency median | timeout-like share |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| medium | 2,749 | 0.398 | 0.312 | 5.2% | 0.532 | 257.5s | 38.1% |
| hard | 6,877 | 0.342 | 0.167 | 7.1% | 0.399 | 360.2s | 55.7% |
| frontier | 1,831 | 0.299 | 0.125 | 5.3% | 0.348 | 360.3s | 60.3% |

Timeout-like means recorded latency of at least 350 seconds; the median hard and frontier row sits at the 360-second timeout region. Across all non-infra rows the weighted mean is 0.348, median 0.200, all-pass rate 6.4%, deterministic-anchor mean 0.423, and timeout-like share 52.2%.

Difficulty is directionally informative but not sufficient as a router input. Medium, hard and frontier overlap heavily, and repeated per-task dispersion is large. Examples with at least eight scored repetitions include:

| task | track | difficulty | repetitions | mean | standard deviation | range |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| `dab-v1-001` | multi-hop reconciliation | hard | 89 | 0.413 | 0.454 | 0.000–1.000 |
| `dab-v1-165` | leader cuts | hard | 165 | 0.442 | 0.426 | 0.000–1.000 |
| `dab-v1-003` | multi-hop reconciliation | hard | 115 | 0.529 | 0.420 | 0.000–1.000 |
| `dab-v1-168` | leader cuts | medium | 53 | 0.461 | 0.418 | 0.000–1.000 |
| `dab-v1-115` | statistical modeling Python | frontier | 87 | 0.388 | 0.413 | 0.000–1.000 |

Those swings are arm- and lane-confounded, so they do not prove pure model nondeterminism. They do prove that static difficulty alone is not a reliable cost allocation policy: outcomes need to be measured by task family and lane under controlled revisions.

## Routing classification

### Fast deterministic or cheap-intelligence candidates

`rc3-fast` is the cleanest cheap-intelligence candidate: single entity, one leaderboard fact, lowest median wall and tool count, and 96.0% correct among completed `g` answers. `rc2-capsheet` is also structurally deterministic: team plus season plus payroll/apron arithmetic. It is not yet solved enough to bypass the analyst: the stronger cohort still misses exactness in 8.0% of completed answers, and the broad drill corpus is only 74.8% correct among completions.

These families should eventually be served by warehouse-backed product surfaces or tightly scoped decision logic rather than a general LLM chain. Today the routing trigger is the blocker. Inferring team, season and metric from arbitrary prose would either duplicate entity-resolution logic or become prohibited keyword/regex routing. A hidden brittle fast path is worse than a slower inspectable analyst path.

### High-variance, high-stakes analysis

`rc1-trade` deserves the most capable lane and the strongest domain tools. It combines exact cap state, apron interpretation, salary matching and a consequential roster decision. Its broad-corpus correctness is only 28.3% among completions, while the stronger cohort reaches 80.0%. Its aggregate Bernoulli variance is 0.203, close to the 0.25 maximum for a binary outcome, and its aggregate input cost per correct attempt is about 2.07 million cumulative input tokens. This is exactly where the framework says to spend intelligence: outcomes vary and the stakes are high.

### Infrastructure-bound work

`rc6` and `rc7` are not primarily intelligence-routing problems. Their medians are 32 and 37 tool calls, their p90 tool counts reach 67 and 60, and their completion rates are only 82.7% and 80.9%. Drill terminal failures concentrate in `loop_stop` and `timeout`: `rc6` records 23 loop stops and 14 timeouts, while `rc7` records 15 loop stops and 26 timeouts. DAB independently shows timeout-like latency in 55.7% of hard and 60.3% of frontier scored rows. A larger model cannot compensate for fanout, missing high-grain tools, runaway orchestration or saturated lanes. The investment should go to task decomposition, purpose-built tools, budget-aware termination and lane reliability, then be measured again.

### Unmeasured deliverables

`rc4` and `rc8` cannot be routed honestly yet. They terminate often enough, but termination is not outcome quality. `rc4` needs exact lineup/table anchors; `rc8` needs scorer coverage for notebook compile/adoption plus exact scorer/use-rate anchors. Without those checks, a router would optimize cost toward a class whose business outcome is unknown.

## Shipped implementation

This branch adds `backend/scripts/frontier_trace_report.py`, an offline measurement harness that:

- parses drill `.meta.json` and SSE streams without contacting a provider;
- treats usage rows as cumulative run totals and reports terminal input/output/generation cost;
- separates completion, correctness among all attempts, correctness among completions, audit failures, failure kinds, tool dispersion, wall dispersion and input/output cost per correct outcome;
- groups drill measurements by family and cohort;
- parses compressed DAB history archives, quarantines benchmark-marked infrastructure failures, and summarizes weighted score, deterministic anchor accuracy, latency and timeout-like rates by difficulty and track;
- emits per-task outcome dispersion for repeated DAB tasks so future routers can optimize measured reliability rather than task vibes.

`backend/tests/test_frontier_trace_report.py` covers exact drill scoring, cumulative token accounting and DAB infrastructure quarantining. `backend/scripts/README.md` documents the command.

No runtime host behavior changed. That is deliberate: the evidence justifies measurement infrastructure now, not a hidden model or fast-path router.

## Promotion gates for a future router

A deterministic or cheap-lane fast path should require all of the following on a controlled current host, same revision, fixed warehouse and predeclared task set:

1. At least 100 paired repetitions for the target family.
2. At least 99% correct among all attempts, not only completions, for two consecutive batches.
3. No regression in audit rejections, source provenance or artifact completeness.
4. A trigger derived from structured product intent or user selection rather than keyword/regex routing.
5. A measured cost reduction large enough to matter after orchestration overhead; token cost alone is not enough while wall time is infra-dominated.

A difficulty-aware model router should require a controlled lane matrix showing that the expensive lane materially improves high-variance families while not regressing solved lookup families. DAB labels can be a prior, but the routing decision should use measured outcome dispersion by family, lane and host revision.

## Immediate measurement gaps

1. Add declared truth or deterministic rubrics for `rc4`, `rc6`, `rc7` and `rc8`.
2. Record lane/model explicitly in drill metadata rather than inferring it from directory names.
3. Run controlled same-revision paired cohorts before comparing lanes.
4. Add per-family artifact completeness and notebook adoption checks.
5. Separate provider saturation from product wall time so p90 cost is not misread as reasoning difficulty.
