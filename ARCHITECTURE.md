# Architecture

Dime's TypeScript application host (`backend/analyst`) owns HTTP, CLI, model policy, conversation state, projects, workspaces, thread workspaces, and source artifacts. It embeds the Pi SDK (`@earendil-works/pi-coding-agent`) in the Node process and connects over stdio MCP to a Python NBA data and compute engine (`backend/analyst/python_tools.py` + `backend/shared`).

## Project workspace

The web app opens a single analyst’s project at `/project`. The browser sends its workspace identity to the host. SQLite stores projects, versioned sources, notebooks and dashboard pins. The dashboard reads the same saved cells as the notebook. An edit, a restored revision or a reviewed set of changes produces a new version. Concurrent edits carry the last seen revision so a stale tab cannot silently replace newer work.

1. **Import.** [Sources](INTEGRATIONS.md) record the selected content and origin. A refresh creates a new snapshot. Existing queries can keep reading the original rows.
2. **Calculate.** `project-sql.ts` resolves source references within the owner’s workspace. `project_sql.py` exposes the selected snapshots to a read-only query. The default launcher sets `DIME_IMPORTS_ONLY=1` so this path works without a warehouse. `/api/health` reports this mode. `/healthz` checks warehouse readiness separately.
3. **Ask.** The agent can use `find_project_work`, `read_project_work` and `query_project_source` across the analyst’s projects. `edit_notebook` and `compile_notebook` create restorable local work. These operations use the same saved versions as the browser. Failed calculations carry their error instead of the previous result.
4. **Review.** The client runs candidate dashboard queries against an explicit new version. It keeps the preview separate until the analyst accepts the changes. A canceled review leaves the saved version intact.
5. **Export.** Downloaded snapshots carry results and labels for offline reading. An external write uses a separate, short-lived, single-use confirmation tied to the destination and content. A model call cannot supply that confirmation.

### Web and Mac

The [web launcher](scripts/start.sh) starts the Next.js development server and the analyst host on separate loopback ports. A browser profile and origin identify the same single-analyst workspace on return. A browser identity is not an access-control system.

[Dime for Mac](desktop/README.md) embeds the production client in WebKit. An AppKit process starts [one loopback service](desktop/server.mjs) for both the client and analyst API. [Session handling](desktop/session.mjs) checks a fresh per-launch credential and the request origin. Workspace files are separate from the app bundle. Keychain holds provider credentials across workspaces.

[Saved-work transfer](desktop/saved-work.mjs) carries versioned source rows, projects and saved objects. The Mac app validates the selection again against the reviewed file digest, imports into a separate workspace and can reopen the original. A notebook template carries the query and layout for another analyst’s files. A snapshot carries a fixed result for readers.

### Saving and recovery

The notebook editor keeps an unsaved local draft until the host confirms a revision. A newer edit can supersede a pending save. A failed save stays available for retry. The cap, trade and roster editors keep their work tied to its originating project across navigation. Opening an existing scenario is a read. Changing it schedules a save.

Queries can target the latest table or a fixed source version. The dashboard stages affected queries and preserves a comparison’s earlier baseline when refreshing the current side. User acceptance creates a new revision. Film captures retain the version of each observation and the link or local-file reference. The video itself stays outside the stores.

## Request path

1. The frontend posts to `/api/v2/chat/stream`. `backend/analyst/http-router.ts` handles the HTTP envelope and origin checks. `http.ts` validates the request, applies mode and rate checks, and tracks the run ID. A saved thread can finish after its stream disconnects. Reopening it recovers pending work or its saved answer. Stop targets the active run for that client and thread. It cannot undo an already committed edit.
2. `createAnalyst().stream()` in `backend/analyst/analyst.ts` resolves the model policy, loads prior conversation turns and source summaries from SQLite, and provisions the thread workspace at `backend/data/pi-private/workspaces/<owner-thread hash>`.
3. `backend/analyst/pi-execution.ts` and `backend/analyst/runtime.ts` start a Pi `AgentSession` with QuickJS Codemode (`mode: "only"`), semantic tool namespaces across the 114 Python MCP tools, progressive skill disclosure via `load_skill`, prior-run inspection via `read_source`, and structured deliverable submission via `submit_answer`.
4. Python enforces DuckDB immutability at the `READ_ONLY` connection boundary, executes validated SQL and curated NBA domain tools, runs isolated subprocess Python (`duckdb`, `polars`, `numpy`, `scipy`, `scikit-learn`, `statsmodels`, `matplotlib`) inside the thread workspace, and returns structured results with actionable `recovery_hint` diagnostics on failure.
5. The TypeScript host persists source records, full user/assistant turns, optional provenance anchors, and an append-only JSONL run trace, emitting SSE events (`token`, `reasoning`, `tool_call`, `tool_result`, `custom_data`, `work_log`, `status`, `suggestions`, `usage`, `final_answer`, `graph_end`, plus terminal `error`/`failure`) consumed by the Next.js frontend and DAB evaluation harness.

## Ownership

| TypeScript application host (`backend/analyst`) | Python data & compute engine (`backend/shared` + `backend/analyst/tools`) | Pi SDK (`@earendil-works/pi-coding-agent`) |
| --- | --- | --- |
| HTTP validation, CORS, rate limits, and SSE | Read-only DuckDB warehouse queries and schema introspection | Agent loop and model turn orchestration |
| Provider catalog, credentials, and token-window policy | Curated NBA metrics, CBA/trade checks, spatial/shot tools, and ratings | QuickJS Codemode multi-tool batching and `store`/`load` |
| SQLite conversations, projects, and workspace tokens | Subprocess `run_python` statistical modeling and artifact generation | Progressive context compaction |
| Source ledger, thread workspace lifecycle, and `load_skill` | Explicit direct product endpoints (`direct_data.py`) | Skill prompt indexing |
| Warehouse evidence cache keyed by `(warehouse revision, tool, canonical args)` | Warehouse revision fingerprinted by file identity (device/inode/mtime/size) | |
| Owner-scoped evidence memory extraction, retrieval, and invalidation | Season/unit metadata and structured error `recovery_hint` payloads | |
| `submit_answer` validation, plan ledger, CLI, and startup manifest | | |

## Evidence cache

`backend/analyst/evidence-cache.ts` persists successful read-only warehouse tool results in a sidecar SQLite store (`backend/data/evidence-cache.sqlite3`, override with `DIME_EVIDENCE_CACHE_STORE`), keyed by the SHA-256 of the warehouse file fingerprint, tool name, and canonicalized arguments (SQL whitespace/case-normalized, object keys order-independent). Network-backed, live-fallback, wall-clock-relative, state-bearing, and freeform-compute tools are never cached; results carrying live-fetch markers are never stored. Entries are bounded by count and size with least-recently-hit eviction, and a warehouse mutation or replacement invalidates every key because the fingerprint changes. Cache hits are served as ordinary source records registered in the run ledger (refs `evc_*`), so `read_source` hydration, evidence cards, and the duplicate guard compose unchanged; the duplicate guard's repeat interception carries the evidence card and the hydration path for its reused ref.

## Evidence memory

Completed thread runs deterministically extract structured memory rows from resolved submission artifacts: entity, season, metric, bounded claim, source refs, run/thread identity and creation time. Rows live in the product SQLite store scoped by namespaced owner, capped per run, replaced when a newer row carries the same normalized entity/metric/season key, and dropped after 30 days. Retrieval requires an entity phrase or alias in the new ask, applies season narrowing when the ask declares a season, and injects at most five rows in the compact `entity — metric — season — claim (refs)` form. Structured matches replace the legacy raw cross-thread digest for that run; when no rows match, the legacy digest remains the fallback for a thread without history.

## Artifact catalog

`backend/analyst/artifact-catalog.json` is the single machine-readable source of truth for the generative-answer artifact catalog: the model-emittable kinds and their emission modes (`payload`, `host-resolved`, `ref-only`), the host-injected kinds (`report_link`, `notebook_link`, never model-emittable), and canonical field semantics such as the `shot_chart` zone `pct` scale (`0-100`, matching `get_shot_chart` output; fractional `0-1` input is only tolerated and normalized at the submit boundary). Every copy of the catalog — the `submit_answer` tool kind list and description, the runtime prompt, the visual-artifacts skill frontmatter and selection matrix, the frontend `DimeArtifact` union and resolver map, `DESIGN.md`, `GLOSSARY.md`, and the artifact-kind contract test — is kept in parity by `backend/scripts/artifact_catalog_parity.py`, wired into repo-quality CI. Add or retire a kind by editing the catalog file first, then updating every copy until the parity check passes.

## Quality gates

The checks on `dev` include the following.
- `scripts/gate.py` ratchets oversized files/functions toward the `<= 1,000` LOC file and `<= 150` line function limits, rejects duplicated team arrays/local `DataBar` implementations, and keeps warehouse-guide table contracts unique.
- `backend/scripts/no_comments.py` zero restating comments rule.
- `backend/scripts/deadcode_scan.py` rejects provably dead shared functions.
- `backend/scripts/ts_deadcode_scan.py` ratchets unused TypeScript files, exports, and exported types through pinned knip scans.
- `scripts/pr_hygiene.py` rejects cleanup diffs that repeat deletions already absent on `dev`.
- Markdown links, frontend design-system constraints, and merge-conflict markers.
- The local workspace checks exercise installation, project queries and desktop session boundaries without provider credentials or a warehouse. The analyst and frontend jobs build and test their respective packages.
- Trusted backend jobs run the sharded Python suite against a checksum-verified warehouse. Fork pull requests use the public checks. The container smoke job builds a disposable fixture. Publishing an image containing the private warehouse requires an explicit maintainer dispatch.
