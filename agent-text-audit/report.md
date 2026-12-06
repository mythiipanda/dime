# Agent-facing text audit and blinded ablation

Date: 2026-12-06
Base: `1e12f64d` (`origin/dev`)
Lane: `uvarc:Kimi K2.5`; warehouse frozen at HF head `d14a7bad`

## Executive summary

Pending completion of the retrying uvarc replicates. The audit and executable-enforcement work is complete; the retention decision is deliberately not final until the pre-registered valid replicates finish.

## Inventory

No `.cursor` rule files exist in this checkout. `inventory-before.tsv` is the line/claim-level baseline inventory generated from the clean base commit. `inventory-after.tsv` is the same mechanical inventory regenerated over the current post-prune tree. Classifications are heuristic line-level categories, preserved with the matching text in the TSVs so individual rows can be audited.

Baseline totals:

| category | bytes | share |
| --- | ---: | ---: |
| Restates code or types | 234,345 | 61.3% |
| Mechanically enforceable | 51,879 | 13.6% |
| Irreducible judgment | 95,798 | 25.1% |
| **Total classified text** | **382,022** | **100%** |

Largest baseline files:

| file | classified bytes | primary finding |
| --- | ---: | --- |
| `.devin/skills/unslop/SKILL.md` | 31,553 | mostly design judgment/process; dead media-linked story-video section removed |
| `backend/analyst/skills/warehouse-guide/SKILL.md` | 29,526 | compressed warehouse semantics; retention depends on empirical skill value |
| `backend/analyst/runtime.ts::systemPrompt` | 29,446 | always-on operating/routing text; ablation target |
| `backend/analyst/skills/visual-artifacts/SKILL.md` | 25,541 | artifact contracts partly restate typed schemas |
| `DESIGN.md` | 23,031 | design tokens plus enforceable prohibitions |
| `backend/analyst/skills/statistical-modeling/SKILL.md` | 18,264 | statistical judgment plus restated implementation detail |
| `backend/analyst/skills/tool-routing-detail/SKILL.md` | 17,438 | routing facts; previous fleet evidence says canonical routing text can matter |

## Prose deleted or shrunk independent of the ablation

These changes remove dead, duplicated, stale, or already-enforced text without touching the runtime A/B/C evidence decision:

| file | before bytes | after bytes | action |
| --- | ---: | ---: | --- |
| `AGENTS.md` | 5,691 | 2,490 | removed duplicated architecture/design detail, stale command claims, and prose now covered by CI |
| `frontend/AGENTS.md` | 3,656 | 2,412 | compressed overlapping design-system rules while retaining non-obvious gotchas |
| `DESIGN.md` | 24,216 | 20,994 | removed duplicated agent reference/off-system sections and mechanical rules now enforced by lint |
| `backend/scripts/README.md` | 3,597 | 553 | replaced duplicated lane instructions with a pointer to the canonical internal runbook |
| `.devin/skills/unslop/SKILL.md` | 32,353 | 25,970 | removed the story-video procedure whose referenced example assets were absent |
| `.devin/skills/unslop/references/refs.md` | 2,458 | deleted | removed because every linked reference asset was absent |
| `README.md` | 7,008 | 6,949 | removed a stale link to a nonexistent design-system document |

`frontend/PATTERNS.md`, `GLOSSARY.md`, and the unslop reference files were audited but not ablated: they are dev-facing, on-demand design judgment rather than always-on analyst context. Their remaining content is primarily visual judgment that current lints cannot express.

## Rules converted to executable enforcement

| former prose rule | executable replacement | verification |
| --- | --- | --- |
| use the design system's semantic colors; no raw hex colors or purple/violet/indigo/fuchsia product colors | `backend/scripts/design_lint.py` plus `design_lint_baseline.json` | CI step and `backend/tests/test_design_lint.py` |
| use the four type roles and radius tokens rather than one-off arbitrary sizes/radii | same design lint | scanner self-test runs in CI |
| no one-off shadows, Sparkles icons, forbidden fonts, or Base UI | same design lint | scanner self-test runs in CI |
| local Markdown references must resolve | `backend/scripts/markdown_links.py` | CI step and `backend/tests/test_markdown_links.py` |
| font tokens must match actually installed families | `frontend/design-system.test.tsx` | focused frontend suite passed |
| stale quality-gate documentation | `ARCHITECTURE.md` now names the real CI checks | markdown-link and CI documentation check |

Oversize source-file and long-prose-line ratchets are intentionally not duplicated here because the concurrent weeds cleanup PR #2193 already implements the broader `scripts/gate.py` ratchet. Likewise, byte-for-byte skill-content pin removal is owned by concurrent PR #2195, which replaces those pins with semantic skill-contract tests. This branch coordinates by keeping only the non-overlapping design-token and markdown-link checks.

The design lint intentionally uses count-based baselines (`file|rule|snippet` counts), not line numbers, so unrelated edits do not create brittle failures while new violations and growth are still blocked.

## Ablation design

Pre-registration: `preregistration.md`, written before scoring.

Conditions differ only in agent-facing runtime text:

| arm | runtime text | analyst skill files | prompt bytes at build time |
| --- | --- | ---: | ---: |
| A | full current system prompt | all 18 | 30,882 |
| B | reduced domain/operating prompt | all 18 | 2,844 |
| C | minimal operating prompt | 0 | 1,204 |

Tasks: `dab-v1-002` (historical lineup grain reconciliation) and `dab-v1-017` (WLS aging-curve modeling), three fresh isolated replicates per condition. Deterministic anchors score correctness; a blinded uvarc judge grades stripped answer/artifact bundles. Transcripts are audited for `load_skill` use and leakage.

Pre-registered invalidation rule: host misconfiguration, warehouse mismatch, port hijack, DNS/connectivity failure, or provider 429/503/530 invalidates a replicate; model timeouts and bad answers score zero.

## Scorecard

Pending valid completion of B2, A3, and B3. B2's first completion is excluded because both tasks ended in Cloudflare Tunnel 530 with empty answers, which is connectivity infrastructure under the pre-registration, not model quality.

Partial deterministic task scores, valid runs only:

| arm | replicate | dab-v1-002 | dab-v1-017 |
| --- | ---: | ---: | ---: |
| A | 1 | 100.00 | 71.43 |
| A | 2 | 90.48 | 100.00 |
| B | 1 | 71.43 | 100.00 |
| C | 1 | 100.00 | 100.00 |
| C | 2 | 71.43 | 100.00 |
| C | 3 | 90.48 | 90.48 |

## Skill-use and leak audit

Valid completed runs so far show no phantom opens in C and no skill-name citation leakage in final answers. `load_skill` use is task-specific:

| arm | task | skills opened |
| --- | --- | --- |
| A | dab-v1-002 | `historical-grain-and-time`, `warehouse-reconciliation` |
| A | dab-v1-017 | `statistical-modeling` |
| B | dab-v1-002 | `historical-grain-and-time` |
| B | dab-v1-017 | `statistical-modeling` |
| C | both | none available/opened |

Within this two-task slice, the other 15 skill files were never opened. That is evidence of non-use for these tasks, not proof of worthlessness across the benchmark; they are unmeasured here. A separate completed fleet ablation on `dab-v1-249` found strong task-class-specific value in full CBA/routing prose, so this report does not treat absence from two warehouse/statistical tasks as a sufficient reason to delete unrelated CBA, draft, visual, or player-evaluation skills.


### Prior fleet evidence relevant to unmeasured skill classes

A completed 2026-12-05 uvarc text ablation (`agent-ops/hillclimb/reports-20261205/textab-verdict-20261205.md` in `dime-internal`) ran the same 3x3 shape on `dab-v1-166` and `dab-v1-249`:

| arm | dab-v1-166 mean WCR | dab-v1-249 mean WCR |
| --- | ---: | ---: |
| A full | 77.3 | 74.1 |
| B domain-only | 83.3 | 33.3 |
| C minimal | 80.3 | 29.6 |

That result refuted wholesale deletion for the CBA/routing task class: on `dab-v1-249`, A hit 88.9 in two of three replicates while neither stripped arm exceeded 44.4 in any replicate. It also found no phantom skill opens. This is why unrelated CBA/routing skills cannot be deleted from the current two-task negative result alone.

## Limitations

- The uvarc quick tunnel degraded repeatedly with 75-second mid-stream stalls and then returned Cloudflare 530. Invalid connectivity replicates are quarantined, and valid missing replicates retry only when `/models` is healthy.
- The runtime warehouse copies carry the harness's empty `silver_rookie_extensions` runtime stub while the canonical warehouse remains frozen; this is identical across arms and recorded in run metadata.
- Because Tony directed all lanes to uvarc, the blinded judge is also uvarc rather than a model-diverse judge panel.
- The two selected tasks primarily exercise warehouse grain and statistical modeling. They do not measure CBA, visual-artifact, player-evaluation, draft, or prose-craft skill value.
