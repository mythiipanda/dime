# Backend scripts

## Lane preflight

Run the diff-scoped lane gate from the repository root before opening a PR:

```bash
python backend/scripts/lane_preflight.py
```

The script diffs the current worktree against the merge-base of `origin/dev`, includes untracked lane files, and runs only the checks applicable to that diff:

- tool schema or description inputs regenerate `backend/tests/tool_schema_golden.json` through `backend/scripts/write_tool_schema_golden.py --write-golden` and require the committed artifact to be byte-identical to live regeneration
- pinned skill inputs regenerate `backend/tests/skill_content_pins.json` through `backend/scripts/write_skill_content_pins.py --write-pins` with the same committed-artifact requirement; the pinned catalog is exactly `backend/analyst/skills/<name>/SKILL.md`, plus the pin artifact, pin test, and pin writer. Unpinned `.devin/skills` files do not trigger this check
- regeneration checks are probes: after each canonical generator finishes, the gate restores the artifact bytes that existed before the probe. It never leaves a regenerated golden or pin file behind as a hidden edit
- tool schema inputs run both `python -m pytest backend/tests/test_tool_schema_payload_budget.py -x -q` and `python -m pytest backend/tests/test_tool_schema_golden.py -x -q`; the latter includes the ban on description keys in `backend/analyst/tools/manifest.json`
- changes to any of `frontend/package.json`, `frontend/bun.lock`, or `frontend/package-lock.json` validate `frontend/bun.lock` with `npx bun@1.4.5 install --frozen-lockfile --dry-run --ignore-scripts`, validate `frontend/package-lock.json` with `npm ci --dry-run --ignore-scripts --no-audit --no-fund`, and compare root dependency versions across the two lockfiles. Lockfile-only drift therefore cannot bypass the gate
- Bun provisioning is deliberately pinned to `bun@1.4.5` for reproducible local validation even though CI uses unpinned `oven-sh/setup-bun@v2`. This is an explicit divergence from CI's floating runtime. The gate gives the cold `npx` download probe a separate 300-second budget, then gives the actual frozen-lockfile validation 120 seconds
- the Bun and npm validators are non-mutating dry runs. If either validator nevertheless changes a lockfile, the gate reports the mutation and attempts to restore the bytes that existed before validation
- explicitly owned critical shared paths warn that the full noncanonical backend suite is required. The exact allowlist is `CRITICAL_PATHS` in `lane_preflight.py`; it covers possession, WPA, clutch, cap holds/rules/sheets/lines/projections/scenarios, CBA cap logic, trade legality/value, and signing-rules modules without matching unrelated names such as `draft_capital.py`
- every diff runs `python backend/scripts/no_comments.py`

Useful forms:

```bash
python backend/scripts/lane_preflight.py --json
python backend/scripts/lane_preflight.py --full
python backend/scripts/lane_preflight.py --acknowledge-warn
```

`--full` runs `python -m pytest backend/tests -q -m "not canonical_warehouse"` when the diff touches critical shared modules. Without it, that condition is a WARN. A WARN blocks the zero exit code unless `--acknowledge-warn` is passed. Exit 1 means a required check failed or a warning was not acknowledged; exit 0 means all checks passed or warnings were explicitly acknowledged.

Blackboard claims, branch ownership scans, review state, and merge authorization are external lane-coordination state. They are intentionally out of scope for this mechanical gate: the script does not infer or enforce them, and lanes remain responsible for the fleet protocol separately.
