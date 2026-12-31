# Analyst host

The application runs in Node and embeds Pi 1.4.0 directly. `createAnalyst().stream()` owns model selection, conversation reads/writes, source artifacts and session lifetime. HTTP and CLI call that iterable in the same process.

## Start the host

For the web app and host together, follow the [quickstart](../../README.md#quickstart). To run the host separately, start at the repository root with Node.js 22.19 or later, npm and uv. This setup uses imported files and needs no provider key or NBA warehouse.

```sh
cd backend
[ -x .venv/bin/python ] || uv venv --python 3.11 .venv
uv pip install --python .venv/bin/python -r requirements.txt
(cd analyst && npm ci --include=dev --ignore-scripts && npm run build)
export DIME_IMPORTS_ONLY=1
export DIME_EXPECTED_ASSET_MANIFEST="$PWD/manifest/expected_asset_manifest.json"
node --env-file-if-exists=.env analyst/dist/host.js manifest "$DIME_EXPECTED_ASSET_MANIFEST"
node --env-file-if-exists=.env analyst/dist/host.js
```

Check [host health](http://127.0.0.1:8000/api/health) for `"imports_only": true`. The separate `/api/healthz` warehouse check returns 503 in this mode. The host uses `backend/.venv/bin/python` by default. To override it, set `DIME_PI_PYTHON` to an absolute executable path.

For an [installed warehouse](../../README.md#run-against-the-warehouse), export `DIME_IMPORTS_ONLY=0` and set `DIME_WAREHOUSE` if the file is outside `backend/data/warehouse.duckdb`. Regenerate the manifest with the same environment before starting the server whenever the build or data changes.

## Ask a question from the CLI

The CLI sends a single question without the browser's project or chat context. Use the web app for questions about imported project sources. Model requests may incur charges.

For the Reflection example, copy the [environment template](../.env.example) to `backend/.env` if that file doesn't exist. Set `REFLECTION_API_KEY` and `DIME_ENABLE_REFLECTION=true` in `backend/.env`. Stop the server with Ctrl+C and run this from `backend` in the same shell.

```sh
node --env-file=.env analyst/dist/host.js chat 'Two contracts pay $3 million and $5 million. What is their combined salary?' --model reflection:beam-1
```

An explicit `--model` takes precedence over `DIME_V2_MODEL`. Unsupported selections fail without a provider fallback. Auto selects Reflection only when enabled with a key, no other built-in provider is available and no custom endpoint is configured.

The adapter uses known SDK token metadata and adds no request output ceiling. Nvidia's unsupported request options produce a configuration failure.

Provider generation streams are guarded at the assistant-event boundary. A stream that closes without a terminal response or emits no event for `DIME_STREAM_IDLE_TIMEOUT_MS` (default 90000) becomes a retryable transport error; the session retry reissues only that generation from the projected context, so completed tool results are carried forward and partial tool calls are never executed. Caller cancellation remains terminal.

`python_tools.py` serves explicit data operations. Pi receives only `sql_exec` and `warehouse_schema`; `read_source`, `submit_answer`, `run_status`, `update_plan` and `load_skill` are registered locally in Node. Internal product mutations remain outside codemode. Python retains the NBA domain implementation, warehouse semantics and existing DuckDB state-table functions. Provider credentials are excluded from the MCP environment.

`run_python` uses bubblewrap (`bwrap`) on Linux when it is installed: the worker runs without the network or capabilities as the unprivileged sandbox uid, with host mounts read-only, the warehouse explicitly read-only, a private `/tmp`, and the thread workspace writable; those two scratch locations are the only writable mounts. Before launching a sandboxed worker the host removes hardlinked regular files from the workspace because a pre-existing hardlink could otherwise alias a host file through that writable mount. CPU, address-space, file-size, process-count and file-descriptor hard limits are applied inside the worker before user code; the defaults are 300 seconds, 4096 MiB, 256 MiB, 4096 processes and 256 descriptors, with `DIME_PY_RLIMIT_CPU_S`, `DIME_PY_RLIMIT_MEMORY_MB`, `DIME_PY_RLIMIT_FSIZE_MB`, `DIME_PY_RLIMIT_NPROC` and `DIME_PY_RLIMIT_NOFILE` as explicit overrides. `DIME_PY_SANDBOX` controls degradation when `bwrap` is absent: the default `auto` explicitly degrades to unconfined execution and reports that backend in result metadata, `required` fails closed before execution, and `off` disables sandboxing. Any other value fails closed as a configuration error. The Python preflight remains a usability layer only; the sandbox and resource limits are the enforcement boundary.

Conversations, projects and workspaces retain their SQLite tables and disk defaults. Workspace tokens retain the existing SHA-256 identity binding and exact membership rules. Source files store new records and prior refs. Raw rows, failed results, units and provenance remain intact. Prior model context contains source metadata; scripts must call `read_source` to read prior rows. Completed thread runs also write owner-scoped evidence-memory rows extracted deterministically from resolved submission artifacts; matching future asks receive at most five compact rows, while the raw cross-thread digest remains the fallback when no structured memory matches. The public answer stays unassessed.

Every analyst run also appends a compact JSONL trace under `backend/data/run-journal/<run_id>.jsonl` (override with `DIME_RUN_JOURNAL_DIR`). Writes are queued asynchronously outside tool/model execution; rows carry schema version, sequence, timestamps, lifecycle state, transition kind, input hashes, context sizes, source refs, latency and compact submission drafts while redacting credential-shaped fields. `GET /api/v2/runs/{run_id}/trace` returns the durable rows with `since_seq`/`limit` paging for drill scoring, DAB triage and future replay consumers.

The plan ledger (`backend/analyst/plan-ledger.ts`) is the run's structured plan state: a goal, one step per sub-ask with a status (`pending`/`in_progress`/`evidence`/`verified`/`answered`/`blocked`/`dropped`), a deliverables checklist and a host-maintained log of every source ref produced in the run. The agent writes it through the direct `update_plan` tool; every update emits a `plan_ledger_update` trace row carrying the full snapshot into the run journal. The ledger is visibility-only instrumentation: it never gates, rejects or steers by itself. `update_plan` results are exempt from ref-aware tool-result compaction, and after a completed Pi-level compaction the host re-injects the verbatim ledger so the post-compaction context carries the open steps and pending deliverables. `verify_answer_numbers` appends the ledger progress summary as an informational `plan_ledger` field so the pre-submit audit can be read against the deliverables checklist.

Small behavior evals live in `backend/analyst/evals/behavior` as versioned JSON gold sets plus stored SSE replay fixtures. Gold cases cover routing decisions, omission detection and interpretation choices, with explicit calibration metadata for human review. The offline runner never calls a provider: after `npm run build`, use `node dist/behavior-evals-cli.js run --set evals/behavior/audit-rejection-routing.v1.json --arm local --model replay:stored-sse --reps 2` for one arm, or `run-paired` with separate base/candidate fixture directories. Run records carry the product SHA and prompt, skill and artifact-catalog SHA-256 digests; `diff` accepts two run JSON files and reports same-model, same-task, same-repetition outcome changes.

`npm run check` runs strict TypeScript checking. `npm test` chains the import-cycle check, the routing-catalog regeneration check, `verify.py`, and the `node --test` suites under `test/`. `verify.py` builds `dist/`, creates a synthetic owned warehouse and store set inside a temporary proof root (or a caller-supplied root path), and runs the host test suites (`runtime`, `policy`, `analyst`, `host`, `submit-answer`, `verify-answer`, the lane guards, and the property suites) against that root with the sandbox limits documented above. No live provider or answer-quality claim follows from the synthetic fixtures.
