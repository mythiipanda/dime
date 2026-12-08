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

`frontier_trace_report.py` analyzes archived drill SSE/meta traces and compressed DAB history without contacting a provider. From the repository root:

```bash
python backend/scripts/frontier_trace_report.py \
  --drill-root /path/to/rc-drill \
  --drill-battery /path/to/rc-drill/rc-drill.json \
  --dab-history /path/to/dab-v1/history \
  --out frontier-report.json
```

The report separates completion, exact-outcome correctness, cumulative token cost, wall-time dispersion and infrastructure-quarantined benchmark rows for cost-to-outcome routing analysis. See the [cost-to-outcome frontier analysis](../../COST-TO-OUTCOME-FRONTIER.md) for the measured routing decision.
