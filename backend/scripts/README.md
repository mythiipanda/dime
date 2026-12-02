# Backend scripts

## Lane preflight

Run the diff-scoped lane gate from the repository root before opening a PR:

```bash
python backend/scripts/lane_preflight.py
```

The script diffs the current worktree against the merge-base of `origin/dev` and runs only the checks applicable to that diff:

- tool schema or description inputs regenerate `backend/tests/tool_schema_golden.json` through `backend/scripts/write_tool_schema_golden.py --write-golden` and require the committed artifact to be byte-identical to live regeneration
- `SKILL.md` changes regenerate `backend/tests/skill_content_pins.json` through `backend/scripts/write_skill_content_pins.py --write-pins` with the same committed-artifact requirement
- tool schema inputs run `python -m pytest backend/tests/test_tool_schema_payload_budget.py -x -q`
- `frontend/package.json` changes validate `frontend/bun.lock` with `npx bun@1.4.5 install --frozen-lockfile --dry-run --ignore-scripts`, validate `frontend/package-lock.json` with `npm ci --dry-run --ignore-scripts --no-audit --no-fund`, and compare root dependency versions across the two lockfiles. CI validates the Bun lock through its frozen install; the npm lockfile has no separate CI validation, so the lane gate checks it locally instead of relying on CI coverage
- possession, WPA, clutch, or cap modules under `backend/shared` warn that the full noncanonical backend suite is required
- every diff runs `python backend/scripts/no_comments.py`

Useful forms:

```bash
python backend/scripts/lane_preflight.py --json
python backend/scripts/lane_preflight.py --full
python backend/scripts/lane_preflight.py --acknowledge-warn
```

`--full` runs `python -m pytest backend/tests -q -m "not canonical_warehouse"` when the diff touches critical shared modules. Without it, that condition is a WARN. A WARN blocks the zero exit code unless `--acknowledge-warn` is passed. Exit 1 means a required check failed or a warning was not acknowledged; exit 0 means all checks passed or warnings were explicitly acknowledged.
