# Backend scripts

Run the diff-scoped lane gate from the repository root before opening a PR:

```bash
python backend/scripts/lane_preflight.py
```

The gate inspects the diff and runs the applicable regeneration, lockfile,
critical-path, and comment-policy checks. Its output names any missing command
or acknowledgment flag. `--full` escalates critical shared-path warnings into
the full noncanonical backend suite; `--json` emits machine-readable results.

Lane coordination, review state, and merge authorization stay outside this
mechanical gate.
