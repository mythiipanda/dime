import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { join, basename } from "node:path";
import { Type, type TSchema, type Static } from "typebox";
import { Value } from "typebox/value";
import { validationDetails, validationDetail } from "./http-validation.js";
import { writeChatEventStream } from "./http-terminal.js";
import { createAnalyst, analystRequestSchema, backendRoot, productPaths, newRunId, encodeEvent, runTimeoutMs } from "./analyst.js";
import { ProjectStore, WorkspaceStore } from "./catalog-stores.js";
import { IntegrationService, IntegrationStore, IntegrationError, integrationStorePath } from "./integrations.js";
import { ObjectStore, ObjectRevisionConflict, type StoredObject, validateObjectPayload, capScenarioMoveSchema, signingExceptionStateSchema, type ObjectKind } from "./object-store.js";
import { capScenarioPayloadSchema, comparisonBoardPayloadSchema } from "./object-payloads.js";
import { namespacedOwner } from "./product-store.js";
import { objectValue } from "./python-tools.js";
import { resolveSharedArtifact, resolveThreadTranscript, validateBoardPins, validateReportPins } from "./http-shared-objects.js";
import { RUN_ID_PATTERN } from "./run-journal.js";
import { RUN_CANCELLED } from "./pi-events.js";
import type { DirectData } from "./direct-data.js";
import { referencesSource, runProjectSql } from "./project-sql.js";
import { simulateScenario } from "./scenario-simulator.js";
export class HttpError extends Error {
    constructor(readonly status: number, readonly detail: unknown, readonly headers: Record<string, string> = {}) { super(typeof detail === "string" ? detail : "Request failed"); }
}
const text = (max = 2000) => Type.String({ minLength: 1, maxLength: max, pattern: "\\S" });
const isoDate = Type.String({ format: "date" });
const seasonKey = Type.String({ pattern: "^\\d{4}-\\d{2}$" });
const seasonAmounts = Type.Record(seasonKey, Type.Number());
const workspaceCreate = Type.Object({ name: text(256), owner: text(256), if_empty: Type.Optional(Type.Boolean()) }, { additionalProperties: false });
const members = Type.Optional(Type.Union([Type.Array(Type.String(), { maxItems: 1024 }), Type.Null()]));
const workspaceUpdate = Type.Object({
    name: Type.Optional(Type.Union([text(256), Type.Null()])),
    add_thread_ids: members, remove_thread_ids: members,
    add_brief_ids: members, remove_brief_ids: members,
    add_object_ids: members, remove_object_ids: members
}, { additionalProperties: false });
const branchCreate = Type.Object({ thread: text(80), client: text(80), parent_sequence: Type.Integer({ minimum: 1 }), branch_id: Type.Optional(Type.Union([text(64), Type.Null()])) }, { additionalProperties: false });
const threadRename = Type.Object({ client: text(80), title: Type.String({ minLength: 1, maxLength: 120, pattern: "\\S" }) }, { additionalProperties: false });
const threadArchive = Type.Object({ client: text(80), archived: Type.Boolean() }, { additionalProperties: false });
const cancelRun = Type.Object({ client: text(80), thread: text(80) }, { additionalProperties: false });
const tradeLegsSchema = Type.Object({ legs: Type.Array(Type.Object({ from: Type.String({ minLength: 2, maxLength: 4 }), to: Type.String({ minLength: 2, maxLength: 4 }), players: Type.Optional(Type.Union([Type.String(), Type.Array(Type.String())])), picks: Type.Optional(Type.Array(Type.Record(Type.String(), Type.Unknown()), { maxItems: 12 })) }, { additionalProperties: true }), { minItems: 1, maxItems: 8 }), season: Type.Optional(Type.String()), evaluation_date: Type.Optional(isoDate), tpes: Type.Optional(Type.Array(Type.Object({ team: Type.String({ minLength: 2, maxLength: 4 }), amount: Type.Integer({ minimum: 1 }), kind: Type.Optional(Type.String({ maxLength: 24 })), origin_year: Type.Optional(Type.Integer()), exactness: Type.Optional(Type.String({ maxLength: 32 })) }, { additionalProperties: false }), { maxItems: 30 })) }, { additionalProperties: false });
const tradeSchema = Type.Object({ team_a: Type.Optional(Type.String()), team_b: Type.Optional(Type.String()), players_a: Type.Optional(Type.Union([Type.String(), Type.Array(Type.String())])), players_b: Type.Optional(Type.Union([Type.String(), Type.Array(Type.String())])), season: Type.Optional(Type.String()), evaluation_date: Type.Optional(isoDate) }, { additionalProperties: false });
const capScenarioSchema = Type.Object({ team: Type.Optional(Type.String()), season: Type.Optional(Type.String()), waiver_date: Type.Optional(Type.String()), evaluation_date: Type.Optional(isoDate), exception_state: Type.Optional(signingExceptionStateSchema), moves: Type.Array(capScenarioMoveSchema, { minItems: 1, maxItems: 40 }) }, { additionalProperties: false });
const capProjectionMoveSchema = Type.Object({ kind: Type.String(), label: Type.Optional(Type.String()), amount: Type.Optional(Type.Number()), player: Type.Optional(Type.String()), exercise: Type.Optional(Type.Boolean()), stretch: Type.Optional(Type.Boolean()), season: Type.Optional(Type.String()), exception: Type.Optional(Type.String()), years: Type.Optional(Type.Integer({ minimum: 1, maximum: 5 })), first_year_amount: Type.Optional(Type.Number()), group: Type.Optional(Type.String({ maxLength: 48 })), protection_schedule: Type.Optional(seasonAmounts), subsequent_compensation: Type.Optional(Type.Number()), subsequent_compensation_by_season: Type.Optional(seasonAmounts), subsequent_contract_years: Type.Optional(Type.Integer({ minimum: 1, maximum: 20 })), years_of_service_at_termination: Type.Optional(Type.Integer({ minimum: 0, maximum: 30 })), termination_season: Type.Optional(seasonKey), extension_type: Type.Optional(Type.String({ maxLength: 32 })), higher_max_criteria_met: Type.Optional(Type.Boolean()), max_percentage: Type.Optional(Type.Number({ minimum: 0, maximum: 100 })), years_of_service: Type.Optional(Type.Integer({ minimum: 0, maximum: 30 })), waiver_date: Type.Optional(isoDate), date: Type.Optional(isoDate), original_contract_end: Type.Optional(seasonKey) }, { additionalProperties: false });
const capProjectionSchema = Type.Object({ team: Type.Optional(Type.String()), season: Type.Optional(Type.String()), waiver_date: Type.Optional(Type.String()), horizon: Type.Optional(Type.Integer({ minimum: 1, maximum: 3 })), moves: Type.Array(capProjectionMoveSchema, { minItems: 0, maxItems: 40 }), tpes: Type.Optional(Type.Array(Type.Object({ team: Type.String({ minLength: 2, maxLength: 4 }), amount: Type.Integer({ minimum: 1 }), kind: Type.Optional(Type.String({ maxLength: 24 })), origin_year: Type.Optional(Type.Integer()), exactness: Type.Optional(Type.String({ maxLength: 32 })) }, { additionalProperties: false }), { maxItems: 30 })) }, { additionalProperties: false });
const partnersSchema = Type.Object({ player: Type.Optional(Type.String()), season: Type.Optional(Type.String()), teams: Type.Optional(Type.Union([Type.String(), Type.Array(Type.String())])), max_packages: Type.Optional(Type.Integer({ minimum: 1, maximum: 10 })), evaluation_date: Type.Optional(isoDate) }, { additionalProperties: false });
const watchSchema = Type.Object({ entity_type: Type.String(), entity_id: Type.String(), season: Type.Optional(Type.String()) });
const boardSeason = Type.Optional(Type.String({ pattern: "^\\d{4}-\\d{2}$" }));
const boardMetric = Type.String({ minLength: 1, maxLength: 80 });
const boardFill = Type.Object({ season: boardSeason, player_ids: Type.Array(Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }), { maxItems: 50 }), metric_ids: Type.Array(boardMetric, { maxItems: 30 }) }, { additionalProperties: false });
const boardSeed = Type.Object({ season: boardSeason, metric_id: boardMetric, n: Type.Optional(Type.Integer({ minimum: 1, maximum: 25 })), min_gp: Type.Optional(Type.Union([Type.Integer({ minimum: 0 }), Type.Null()])), min_mpg: Type.Optional(Type.Union([Type.Number({ minimum: 0 }), Type.Null()])) }, { additionalProperties: false });
const CORS_ALLOWED_METHODS = ["GET", "POST", "PATCH", "DELETE"];
const CORS_ALLOWED_METHODS_HEADER = CORS_ALLOWED_METHODS.join(", ");
export function parseBody<S extends TSchema>(schema: S, input: unknown): Static<S> {
    if (!Value.Check(schema, input))
        throw new HttpError(422, validationDetails(schema, input));
    return input;
}
const MAX_BODY_BYTES = Number(process.env.DIME_MAX_BODY_BYTES ?? 1_048_576);

async function body(req: IncomingMessage): Promise<unknown> {
    let value = "";
    for await (const chunk of req) {
        value += String(chunk);
        if (value.length > MAX_BODY_BYTES) {
            throw new HttpError(413, [validationDetail("payload_too_large", ["body"], `body exceeds ${MAX_BODY_BYTES} bytes`, null)]);
        }
    }
    try {
        return JSON.parse(value);
    }
    catch (error) {
        const message = error instanceof Error ? error.message : "JSON decode error";
        const match = /position (\d+)/.exec(message);
        const loc: (string | number)[] = match ? ["body", Number(match[1])] : ["body"];
        throw new HttpError(422, [validationDetail("json_invalid", loc, "JSON decode error", {}, { error: message })]);
    }
}
type GzipTagged = ServerResponse & { dimeGzipOk?: boolean };
function json(res: ServerResponse, value: unknown, status = 200) { const body = JSON.stringify(value); if ((res as GzipTagged).dimeGzipOk && body.length > 1024) { res.writeHead(status, { "content-type": "application/json", "content-encoding": "gzip" }); res.end(gzipSync(body)); return; } res.writeHead(status, { "content-type": "application/json" }); res.end(body); }
function identity(url: URL) {
    const owner = (url.searchParams.get("client") ?? "").trim().slice(0, 80), thread = (url.searchParams.get("thread") ?? "").trim().slice(0, 80);
    if (!owner || !thread)
        throw new HttpError(400, "thread and client required");
    return { owner, thread };
}
function integer(url: URL, name: string, fallback: number, min?: number, max?: number) {
    const raw = url.searchParams.get(name);
    if (raw === null)
        return fallback;
    const n = Number(raw);
    const fail = (type: string, msg: string, ctx?: Record<string, unknown>) => { throw new HttpError(422, [validationDetail(type, ["query", name], msg, raw, ctx)]); };
    if (!/^[+-]?\d+(?:\.0+)?$/.test(raw.trim()) || !Number.isInteger(n))
        fail("int_parsing", "Input should be a valid integer, unable to parse string as an integer");
    if (min !== undefined && n < min)
        fail("greater_than_equal", `Input should be greater than or equal to ${min}`, { ge: min });
    if (max !== undefined && n > max)
        fail("less_than_equal", `Input should be less than or equal to ${max}`, { le: max });
    return n;
}
function queryBoolean(url: URL, name: string) {
    const raw = url.searchParams.get(name);
    if (raw === null)
        return false;
    if (["1", "true", "on", "yes", "y", "t"].includes(raw.toLowerCase()))
        return true;
    if (["0", "false", "off", "no", "n", "f"].includes(raw.toLowerCase()))
        return false;
    throw new HttpError(422, [validationDetail("bool_parsing", ["query", name], "Input should be a valid boolean, unable to interpret input", raw)]);
}
function seasonParam(url: URL, fallback: string) {
    const raw = url.searchParams.get("season");
    if (raw === null || raw === "")
        return fallback;
    if (!/^\d{4}-\d{2}$/.test(raw.trim()))
        throw new HttpError(422, [validationDetail("season_format", ["query", "season"], "season must match YYYY-YY (e.g. 2025-26)", raw)]);
    return raw.trim();
}
function draftClassParam(url: URL) {
    const legacySeason = seasonParam(url, "");
    const raw = url.searchParams.get("class_year") ?? url.searchParams.get("draft_year") ?? "";
    if (raw) {
        const value = raw.trim();
        if (!/^\d{4}$/.test(value))
            throw new HttpError(422, [validationDetail("draft_class_format", ["query", "class_year"], "class_year must be a four-digit draft year", raw)]);
        return value;
    }
    return legacySeason ? String(Number(legacySeason.slice(0, 4)) + 1) : "";
}
function enabled(env: NodeJS.ProcessEnv) {
    const mode = (env.DIME_RUNTIME_V2 ?? "").trim().toLowerCase();
    if (!["", "on", "off", "shadow", "action_loop"].includes(mode))
        throw new Error("unknown DIME_RUNTIME_V2 value");
    return ["", "on", "action_loop"].includes(mode);
}
class RateWindow {
    private hits = new Map<string, number[]>();
    take(key: string, limit: number, seconds: number) {
        const now = Date.now() / 1000, active = (this.hits.get(key) ?? []).filter(t => now - t < seconds);
        this.hits.set(key, active);
        if (active.length >= limit)
            return Math.max(1, Math.ceil(active[0] + seconds - now));
        active.push(now);
        return 0;
    }
}
export function createProductServer(options: {
    env: NodeJS.ProcessEnv;
    data: DirectData;
    analyst: ReturnType<typeof createAnalyst>;
    python?: string;
    manifest: Record<string, unknown>;
    cardsDir?: string;
    integrations?: IntegrationService;
}) {
    const { env, data, analyst } = options;
    const projects = new ProjectStore(env.DIME_PROJECT_STORE ?? join(backendRoot, "data/v2-projects.sqlite3"));
    const workspaces = new WorkspaceStore(env.DIME_WORKSPACE_STORE ?? join(backendRoot, "data/workspaces.sqlite3"));
    const integrations = options.integrations ?? new IntegrationService(
        new IntegrationStore(integrationStorePath(env, backendRoot)), env, options.python ?? env.DIME_PI_PYTHON ?? "python",
    );
    const resolveArtifactRef = (payload: unknown) => resolveSharedArtifact(analyst.store, payload);
    const objects = new ObjectStore(env.DIME_OBJECT_STORE ?? join(backendRoot, "data/v2-objects.sqlite3"), resolveArtifactRef);
    const chatRate = new RateWindow(), sqlRate = new RateWindow();
    const activeRuns = new Map<string, { client: string; thread: string; stop?: () => void }>();
    const requireProjects = () => {
        if (!enabled(env))
            throw new HttpError(404, "not found");
    };
    type Context = {
        req: IncomingMessage;
        res: ServerResponse;
        url: URL;
        params: string[];
    };
    type Handler = (ctx: Context) => Promise<void>;
    const routes: {
        method: string;
        pattern: RegExp;
        run: Handler;
    }[] = [];
    const route = (method: string, pattern: RegExp, run: Handler) => routes.push({ method, pattern, run });
    for (const [path, file, contentType] of [["/openapi.json", "openapi.json", "application/json"], ["/docs", "docs.html", "text/html; charset=utf-8"], ["/redoc", "redoc.html", "text/html; charset=utf-8"], ["/docs/oauth2-redirect", "oauth2-redirect.html", "text/html; charset=utf-8"]]) {
        route("GET", new RegExp("^" + path.replaceAll(".", "\\.") + "$"), async ({ res }) => { res.writeHead(200, { "content-type": contentType }); res.end(await readFile(join(backendRoot, "analyst/http-assets", file))); });
    }
    route("GET", /^\/$/, async ({ res }) => json(res, { ok: true, docs: "/docs", runtime: "v2" }));
    route("GET", /^\/api\/revision$/, async ({ res }) => json(res, options.manifest));
    route("GET", /^\/api\/models$/, async ({ res }) => {
        await analyst.models.checkEndpoints();
        json(res, analyst.models.catalog());
    });
    route("GET", /^\/api\/health$/, async ({ res }) => json(res, { ok: true, imports_only: env.DIME_IMPORTS_ONLY === "1", providers: analyst.models.catalog().available }));
    route("GET", /^\/api\/boards\/metrics$/, async ({ res }) => json(res, await data.call("product_board_metrics", {})));
    route("POST", /^\/api\/boards\/(fill|seed)$/, async ({ req, res, params }) => {
        const operation = params[0] === "fill" ? "product_board_fill" : "product_board_seed";
        const payload = parseBody(params[0] === "fill" ? boardFill : boardSeed, await body(req));
        const result = await data.call(operation, { payload });
        if (result.ok === false) throw new HttpError(result.status === 422 ? 422 : 503, result.error ?? "Boards warehouse unavailable");
        json(res, result);
    });
    route("GET", /^\/api\/warehouse\/basis$/, async ({ res }) => {
        if (env.DIME_IMPORTS_ONLY === "1") {
            json(res, { ok: false, error: "The NBA warehouse is unavailable in imports-only mode." }, 503);
            return;
        }
        const path = productPaths(env).warehouse;
        const info = await stat(path).catch(() => null);
        if (!info) { json(res, { ok: false, error: "Warehouse unavailable", detail: [validationDetail("warehouse_unavailable", ["warehouse"], "warehouse file missing or unreadable", null)] }, 503); return; }
        json(res, { ok: true, warehouse_revision: info.mtime.toISOString() });
    });
    route("GET", /^\/api\/healthz$/, async ({ res }) => { const result = await data.call("product_warehouse_health", {}); json(res, result, result.ok ? 200 : 503); });
    route("GET", /^\/api\/datasets\/freshness$/, async ({ res }) => json(res, await data.call("product_freshness", {})));
    route("GET", /^\/api\/home$/, async ({ res }) => json(res, await data.call("product_home", {})));
    route("GET", /^\/api\/warehouse\/tables$/, async ({ res }) => json(res, await data.call("product_warehouse_catalog", {})));
    route("GET", /^\/api\/warehouse\/tables\/([^/]+)$/, async ({ res, url, params }) => {
        if (!/^(?:silver|gold)_[a-z0-9_]+$/.test(params[0])) { json(res, { ok: false, error: "Table not found", detail: [{ type: "not_found", loc: ["table", params[0]], msg: "warehouse tables are silver_* or gold_* snake_case", url: "" }] }, 404); return; }
        const result = await data.call("product_table_detail", { table: params[0], season: seasonParam(url, ""), offset: integer(url, "offset", 0, 0), limit: integer(url, "limit", 50, 1, 100) });
        json(res, result, result.ok ? 200 : 404);
    });
    route("GET", /^\/api\/datasets\/([^/]+)$/, async ({ res, url, params }) => {
        const q = (name: string, fallback = "") => url.searchParams.get(name) ?? fallback;
        const result = await data.call("product_dataset", { name: params[0], season: q("season", ""), player_id: integer(url, "player_id", 0), team_id: integer(url, "team_id", 0), game_id: q("game_id"), game_date: q("game_date"), stat: q("stat", "PTS"), ids: q("ids"), player_a: q("player_a"), player_b: q("player_b"), fmt: q("fmt", "json") });
        if (result.encoding === "base64" && typeof result.body === "string" && typeof result.media_type === "string") {
            res.writeHead(200, { "content-type": result.media_type + (result.media_type.startsWith("text/") ? "; charset=utf-8" : "") });
            res.end(Buffer.from(result.body, "base64"));
        }
        else
            json(res, result);
    });
    route("GET", /^\/api\/threads$/, async ({ res, url }) => json(res, await data.call("product_threads", { owner: (url.searchParams.get("client") ?? "").slice(0, 80), query: (url.searchParams.get("query") ?? "").slice(0, 120), archived: (url.searchParams.get("archived") ?? "").slice(0, 16), width: Math.max(32, Math.min(200, Number(url.searchParams.get("width")) || 120)) })));
    route("PATCH", /^\/api\/threads\/([^/]+)$/, async ({ req, res, params }) => {
        const input = parseBody(threadRename, await body(req));
        const result = await data.call("product_rename_thread", { thread: (params[0] ?? "").slice(0, 80), owner: input.client.trim().slice(0, 80), title: input.title });
        json(res, result, result.ok === false ? (typeof result.status === "number" ? result.status : 422) : 200);
    });
    route("PATCH", /^\/api\/threads\/([^/]+)\/archive$/, async ({ req, res, params }) => {
        const input = parseBody(threadArchive, await body(req));
        const result = await data.call("product_archive_thread", { thread: (params[0] ?? "").slice(0, 80), owner: input.client.trim().slice(0, 80), archived: input.archived });
        json(res, result, result.ok === false ? (typeof result.status === "number" ? result.status : 422) : 200);
    });
    route("GET", /^\/api\/threads\/([^/]+)$/, async ({ res, url, params }) => {
        const result = await data.call("product_thread_detail", { thread: (params[0] ?? "").slice(0, 80), owner: (url.searchParams.get("client") ?? "").slice(0, 80) });
        json(res, result); });
    route("GET", /^\/api\/threads\/([^/]+)\/runs$/, async ({ res, url, params: [thread] }) => {
        const client = url.searchParams.get("client") ?? "";
        // Read live turns first so one finishing during the database read can't disappear between snapshots.
        const pending = [];
        for (const [id, active] of activeRuns) {
            if (active.client === client && active.thread === thread)
                pending.push({ id, stoppable: !!active.stop });
        }
        const result = await data.call("product_runs", { owner: client.slice(0, 80), thread });
        res.setHeader("cache-control", "no-store");
        json(res, { ...result, pending_runs: pending });
    });
    route("GET", /^\/api\/threads\/([^/]+)\/export$/, async ({ res, url, params }) => {
        const result = await data.call("product_runs", { owner: (url.searchParams.get("client") ?? "").slice(0, 80), thread: params[0] });
        const runs = Array.isArray(result.runs) ? result.runs : [];
        const lines = [`# Dime analysis thread ${params[0]}`, ""];
        for (const raw of runs.reverse()) {
            const run = objectValue(raw);
            if (!run)
                throw new Error("Invalid run");
            lines.push(`## Q: ${run.question}`, "", String(run.answer ?? ""), "");
            for (const table of Array.isArray(run.tables) ? run.tables : []) {
                const value = objectValue(table);
                if (value)
                    lines.push(...exportTable(value));
            }
            lines.push("");
        }
        res.writeHead(200, { "content-type": "text/markdown; charset=utf-8" });
        res.end(lines.join("\n"));
    });
    route("POST", /^\/api\/v2\/branches$/, async ({ req, res }) => {
        requireProjects();
        const input = parseBody(branchCreate, await body(req));
        try {
            json(res, analyst.store.createBranch({ owner: input.client.trim(), thread: input.thread.trim() }, input.parent_sequence, input.branch_id), 201);
        }
        catch (error) {
            const message = error instanceof Error ? error.message : "Invalid branch";
            throw new HttpError(message.includes("duplicate branch") ? 409 : 400, message);
        }
    });
    route("GET", /^\/api\/v2\/branches$/, async ({ res, url }) => { requireProjects(); json(res, { branches: analyst.store.branches(identity(url)) }); });
    route("GET", /^\/api\/v2\/branches\/([^/]+)$/, async ({ res, url, params }) => {
        requireProjects();
        const owner = identity(url), branch = analyst.store.branches(owner).find(item => item.branch_id === params[0]);
        if (!branch)
            throw new HttpError(404, "branch not found");
        json(res, { branch, ...analyst.store.branchCounts(owner, params[0]) });
    });
    route("POST", /^\/api\/v2\/runs\/([^/]+)\/cancel$/, async ({ req, res, params }) => {
        requireProjects();
        const { client, thread } = parseBody(cancelRun, await body(req));
        const active = activeRuns.get(params[0]);
        if (!active?.stop || active.client !== client || active.thread !== thread)
            throw new HttpError(404, "not found");
        active.stop();
        json(res, { ok: true });
    });
    route("GET", /^\/api\/v2\/runs\/([^/]+)\/sources$/, async ({ res, url, params }) => {
        requireProjects();
        const owner = identity(url);
        const scope = url.searchParams.get("scope") ?? "thread";
        if (scope !== "thread" && scope !== "answer")
            throw new HttpError(422, "scope must be thread or answer");
        try {
            json(res, analyst.store.readSources(owner, params[0], scope));
        }
        catch {
            throw new HttpError(404, "not found");
        }
    });
    route("GET", /^\/api\/v2\/runs\/([^/]+)\/trace$/, async ({ res, url, params }) => {
        requireProjects();
        if (!RUN_ID_PATTERN.test(params[0]))
            throw new HttpError(422, [validationDetail("run_id_format", ["params", "run_id"], "Invalid run id", params[0])]);
        const trace = await analyst.journal.trace(params[0], { sinceSeq: integer(url, "since_seq", 0, 0), limit: integer(url, "limit", 1000, 1, 5000) });
        if (!trace)
            throw new HttpError(404, "not found");
        json(res, trace);
    });
    route("POST", /^\/api\/projects$/, async ({ req, res }) => { requireProjects(); const input = parseBody(Type.Object({ goal: text() }, { additionalProperties: false }), await body(req)); json(res, projects.create(input.goal), 201); });
    route("GET", /^\/api\/projects$/, async ({ res }) => { requireProjects(); json(res, { projects: projects.list() }); });
    route("GET", /^\/api\/projects\/([^/]+)$/, async ({ res, params }) => {
        requireProjects();
        const result = projects.get(params[0]);
        if (!result)
            throw new HttpError(404, "project not found");
        json(res, result);
    });
    const projectFor = (owner: string, id?: string) => {
        if (!id) return undefined;
        const project = workspaces.get(id);
        if (!project || project.owner !== owner)
            throw new HttpError(404, "project not found");
        return project;
    };
    route("GET", /^\/api\/workspaces$/, async ({ req, res }) => {
        json(res, { workspaces: workspaces.list(objectOwner(req)) });
    });
    route("POST", /^\/api\/integrations$/, async ({ req, res }) => {
        const owner = objectOwner(req);
        if (req.headers.origin && !origins.includes(req.headers.origin))
            throw new HttpError(403, "Set an explicit application origin to use integrations");
        const input = await body(req);
        const listed = objectValue(input)?.action === "list" ? new Set(workspaces.list(owner).map(project => project.id)) : undefined;
        try {
            json(res, await integrations.handle(owner, input, id => listed?.has(id) ?? workspaces.get(id)?.owner === owner));
        }
        catch (error) {
            if (error instanceof IntegrationError)
                throw new HttpError(error.status, error.message);
            throw error;
        }
    });
    route("POST", /^\/api\/workspaces$/, async ({ req, res }) => {
        const input = parseBody(workspaceCreate, await body(req));
        if (input.if_empty || req.headers["x-dime-owner"] !== undefined) {
            const owner = objectOwner(req);
            if (owner !== input.owner)
                throw new HttpError(403, "owner does not match");
            const existing = input.if_empty && workspaces.list(owner)[0];
            if (existing) {
                json(res, existing);
                return;
            }
        }
        const result = workspaces.create(input.name, input.owner);
        json(res, { ...workspaces.public(result.workspace), owner_token: result.token }, 201);
    });
    const authorizedWorkspace = (req: IncomingMessage, id: string, tokenRequired = false) => {
        const workspace = workspaces.get(id);
        if (!workspace)
            throw new HttpError(404, "workspace not found");
        const token = req.headers["x-owner-token"];
        if (!tokenRequired && token === undefined && req.headers["x-dime-owner"] === workspace.owner)
            return workspace;
        if (token === undefined)
            throw new HttpError(401, "owner token required");
        if (typeof token !== "string" || !workspaces.verify(workspace, token))
            throw new HttpError(403, "owner token rejected");
        return workspace;
    };
    route("GET", /^\/api\/workspaces\/([^/]+)$/, async ({ req, res, params }) => {
        json(res, workspaces.public(authorizedWorkspace(req, params[0])));
    });
    route("PATCH", /^\/api\/workspaces\/([^/]+)$/, async ({ req, res, params }) => {
        const input = parseBody(workspaceUpdate, await body(req));
        const workspace = authorizedWorkspace(req, params[0]);
        for (const id of input.add_object_ids ?? []) {
            const object = objects.get(id);
            if (!object || object.archived || object.owner !== namespacedOwner(workspace.owner))
                throw new HttpError(404, "object not found");
        }
        try {
            json(res, workspaces.public(workspaces.update(workspace, input)));
        }
        catch (error) {
            throw new HttpError(422, error instanceof Error ? error.message : "Invalid workspace");
        }
    });
    route("DELETE", /^\/api\/workspaces\/([^/]+)$/, async ({ req, res, params }) => { authorizedWorkspace(req, params[0], true); workspaces.delete(params[0]); json(res, { ok: true, id: params[0] }); });
    const objectCreate = Type.Object({ kind: Type.String({ minLength: 1, maxLength: 40 }), title: Type.String({ minLength: 1, maxLength: 256 }), payload: Type.Unknown(), project_id: Type.Optional(text(80)) }, { additionalProperties: false });
    const revision = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
    const objectRestore = Type.Object({ expected_revision: revision }, { additionalProperties: false });
    const objectPatch = Type.Object({ expected_revision: Type.Optional(revision), title: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })), payload: Type.Optional(Type.Unknown()), archived: Type.Optional(Type.Boolean()), pinned: Type.Optional(Type.Boolean()) }, { additionalProperties: false });
    const objectIdShape = /^obj-[a-f0-9]{32}$/;
    const readTokenShape = /^[A-Za-z0-9_-]{32,64}$/;
    const objectOwner = (req: IncomingMessage) => {
        const owner = req.headers["x-dime-owner"];
        if (typeof owner !== "string" || !owner.trim())
            throw new HttpError(401, "owner identity required");
        return owner.trim().slice(0, 80);
    };
    const ownerToken = (req: IncomingMessage) => {
        const token = req.headers["x-owner-token"];
        if (typeof token !== "string" || !token)
            throw new HttpError(401, "owner token required");
        return token;
    };
    const objectRate = new RateWindow();
    const objectWriteRate = (req: IncomingMessage) => {
        const wait = objectRate.take(req.socket.remoteAddress ?? "unknown", positive(env.DIME_OBJECT_WRITE_RATE_LIMIT, 60), 60);
        if (wait)
            throw new HttpError(429, "Too Many Requests", { "Retry-After": String(wait) });
    };
    const publicObject = (value: { kind: string; title: string; payload: unknown; schema_version: number; updated_at: string; archived: boolean }) => ({ kind: value.kind, title: value.title, payload: value.payload, schema_version: value.schema_version, updated_at: value.updated_at, archived: value.archived });
    const ownedObject = ({ object_id, kind, title, payload, revision, schema_version, created_at, updated_at, archived, read_token }: StoredObject) => ({
        object_id, kind, title, payload, revision, schema_version, created_at, updated_at, archived, read_token
    });
    const authorizedObject = (req: IncomingMessage, id = "") => {
        if (!objectIdShape.test(id))
            throw new HttpError(422, [validationDetail("object_id_format", ["params", "object_id"], "Invalid object id", id)]);
        const token = ownerToken(req);
        const value = objects.get(id);
        if (!value)
            throw new HttpError(404, "object not found");
        if (!objects.verify(value, token))
            throw new HttpError(403, "owner token rejected");
        return value;
    };
    const stampThreadGrant = async (owner: string, payload: unknown) => {
        const shape = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
        const thread = typeof shape.thread === "string" ? shape.thread.trim().slice(0, 120) : "";
        if (!thread)
            throw new HttpError(422, [validationDetail("payload_invalid", ["body", "payload"], "thread grant payload requires a thread id", null)]);
        const runs = await data.call("product_runs", { thread, owner });
        if (!Array.isArray(runs.runs) || runs.runs.length === 0)
            throw new HttpError(422, [validationDetail("thread_not_owned", ["body", "payload", "thread"], "thread has no runs for this owner", null)]);
        return { thread, owner, granted_before: new Date().toISOString() };
    };
    const stampArtifactRef = (owner: string, payload: unknown) => {
        const shape = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
        const runId = typeof shape.run_id === "string" ? shape.run_id.trim().slice(0, 60) : "";
        const thread = typeof shape.thread === "string" ? shape.thread.trim().slice(0, 120) : "";
        const index = typeof shape.artifact_index === "number" && Number.isInteger(shape.artifact_index) ? shape.artifact_index : -1;
        if (!runId || !thread || index < 0)
            throw new HttpError(422, [validationDetail("payload_invalid", ["body", "payload"], "artifact ref payload requires run_id, thread and artifact_index", null)]);
        let resolved;
        try {
            resolved = analyst.store.readSources({ owner, thread }, runId);
        }
        catch {
            throw new HttpError(422, [validationDetail("run_not_owned", ["body", "payload", "run_id"], "run not found for this owner and thread", null)]);
        }
        const artifacts = resolved.submission && Array.isArray((resolved.submission as Record<string, unknown>).artifacts) ? (resolved.submission as Record<string, unknown>).artifacts as unknown[] : [];
        if (index >= artifacts.length)
            throw new HttpError(422, [validationDetail("artifact_index_out_of_range", ["body", "payload", "artifact_index"], "artifact index out of range for the run submission", null)]);
        return { run_id: runId, artifact_index: index, thread, owner };
    };
    route("POST", /^\/api\/objects$/, async ({ req, res }) => {
        objectWriteRate(req);
        const owner = objectOwner(req);
        const input = parseBody(objectCreate, await body(req));
        const project = projectFor(owner, input.project_id);
        const payload = input.kind === "thread_grant" ? await stampThreadGrant(owner, input.payload) : input.kind === "artifact_ref" ? stampArtifactRef(owner, input.payload) : input.payload;
        const invalid = validateObjectPayload(input.kind, payload);
        if (invalid)
            throw new HttpError(422, [validationDetail("payload_invalid", ["body", "payload"], invalid, null)]);
        const pinInvalid = input.kind === "board" ? validateBoardPins(objects, owner, payload) : input.kind === "report" ? validateReportPins(objects, owner, payload) : null;
        if (pinInvalid)
            throw new HttpError(422, [validationDetail("payload_invalid", ["body", "payload"], pinInvalid, null)]);
        const created = objects.create({ kind: input.kind as ObjectKind, owner, title: input.title, payload });
        if (project && input.kind !== "thread_grant")
            workspaces.update(project, { add_object_ids: [created.object_id] });
        const value = objects.get(created.object_id);
        if (!value)
            throw new Error("object create lost");
        if (value.kind === "artifact_ref") {
            const resolvedRef = resolveArtifactRef(value.payload);
            if (!resolvedRef.unavailable && resolvedRef.artifact) {
                try {
                    objects.writeArtifactSnapshot(value.object_id, { artifact: resolvedRef.artifact, evidence: resolvedRef.evidence, captured_at: value.created_at });
                }
                catch (error) {
                    console.warn("artifact snapshot write failed; link falls back to live resolution", error);
                }
            }
        }
        json(res, { ...ownedObject(value), owner_token: created.owner_token }, 201);
    });
    route("GET", /^\/api\/objects$/, async ({ req, res, url }) => {
        const owner = objectOwner(req);
        const kind = url.searchParams.get("kind") ?? undefined;
        const search = url.searchParams.get("search") ?? undefined;
        const sort = url.searchParams.get("sort") ?? undefined;
        const order = url.searchParams.get("order") ?? undefined;
        if (sort !== undefined && !["updated_at", "created_at", "title"].includes(sort))
            throw new HttpError(422, [validationDetail("sort_invalid", ["query", "sort"], "sort must be updated_at, created_at, or title", sort)]);
        if (order !== undefined && !["asc", "desc"].includes(order))
            throw new HttpError(422, [validationDetail("order_invalid", ["query", "order"], "order must be asc or desc", order)]);
        const rawLimit = url.searchParams.get("limit");
        const rawOffset = url.searchParams.get("offset");
        const limit = rawLimit === null ? undefined : integer(url, "limit", 200, 1, 500);
        const offset = rawOffset === null ? undefined : integer(url, "offset", 0, 0);
        json(res, { objects: objects.list(owner, kind, queryBoolean(url, "include_archived"), { search, sort, order, limit, offset }) });
    });
    route("GET", /^\/api\/objects\/([^/]+)$/, async ({ req, res, params }) => {
        json(res, ownedObject(authorizedObject(req, params[0])));
    });
    route("POST", /^\/api\/objects\/([^/]+)\/regrant$/, async ({ req, res, params }) => {
        objectWriteRate(req);
        const owner = namespacedOwner(objectOwner(req));
        const id = params[0];
        if (!objectIdShape.test(id))
            throw new HttpError(422, [validationDetail("object_id_format", ["params", "object_id"], "Invalid object id", id)]);
        const value = objects.get(id);
        if (!value)
            throw new HttpError(404, "object not found");
        if (value.owner !== owner)
            throw new HttpError(403, "object owner mismatch");
        json(res, { object_id: id, owner_token: objects.rotateOwner(value) });
    });
    const validateObjectEdit = (value: StoredObject, payload: unknown) => {
        if (value.kind === "thread_grant" || value.kind === "artifact_ref")
            throw new HttpError(422, [validationDetail("payload_immutable", ["body", "payload"], "grant and artifact ref payloads are immutable — archive and re-create instead", null)]);
        const invalid = validateObjectPayload(value.kind, payload);
        if (invalid)
            throw new HttpError(422, [validationDetail("payload_invalid", ["body", "payload"], invalid, null)]);
        const pinInvalid = value.kind === "board" ? validateBoardPins(objects, value.owner, payload) : value.kind === "report" ? validateReportPins(objects, value.owner, payload) : null;
        if (pinInvalid)
            throw new HttpError(422, [validationDetail("payload_invalid", ["body", "payload"], pinInvalid, null)]);
    };
    const saveEdit = (res: ServerResponse, save: () => StoredObject) => {
        try {
            json(res, ownedObject(save()));
        }
        catch (error) {
            if (!(error instanceof ObjectRevisionConflict))
                throw error;
            json(res, { detail: error.message, revision: error.revision }, 409);
        }
    };
    const objectVersion = (objectId: string, seq = "") => {
        if (!/^[1-9]\d*$/.test(seq) || !Number.isSafeInteger(Number(seq)))
            throw new HttpError(422, "Invalid version number");
        const version = objects.versionAt(objectId, Number(seq));
        if (!version)
            throw new HttpError(404, "version not found");
        return version;
    };
    route("PATCH", /^\/api\/objects\/([^/]+)$/, async ({ req, res, params }) => {
        objectWriteRate(req);
        const data = await body(req);
        const value = authorizedObject(req, params[0]);
        const input = parseBody(objectPatch, data);
        if (input.payload !== undefined)
            validateObjectEdit(value, input.payload);
        saveEdit(res, () => objects.update(value, input));
    });
    route("GET", /^\/api\/objects\/([^/]+)\/versions$/, async ({ req, res, params }) => {
        const value = authorizedObject(req, params[0]);
        const versions = objects.versions(value.object_id);
        json(res, { revision: versions.find(v => v.revision !== null)?.revision ?? value.revision, versions });
    });
    route("GET", /^\/api\/objects\/([^/]+)\/versions\/([^/]+)$/, async ({ req, res, params }) => {
        const value = authorizedObject(req, params[0]);
        json(res, objectVersion(value.object_id, params[1]));
    });
    route("POST", /^\/api\/objects\/([^/]+)\/versions\/([^/]+)\/restore$/, async ({ req, res, params }) => {
        objectWriteRate(req);
        const data = await body(req);
        const value = authorizedObject(req, params[0]);
        const input = parseBody(objectRestore, data);
        const version = objectVersion(value.object_id, params[1]);
        validateObjectEdit(value, version.payload);
        saveEdit(res, () => objects.restore(value, version.seq, input.expected_revision));
    });
    route("POST", /^\/api\/objects\/([^/]+)\/pin-share$/, async ({ req, res, params }) => {
        objectWriteRate(req);
        const value = authorizedObject(req, params[0]);
        let seq: number;
        try {
            seq = objects.pinShare(value);
        }
        catch (error) {
            throw new HttpError(422, [validationDetail("capture_failed", ["body"], error instanceof Error ? error.message : "capture failed", null)]);
        }
        json(res, { object_id: value.object_id, shared_version_seq: seq });
    });
    route("POST", /^\/api\/objects\/([^/]+)\/rotate-share$/, async ({ req, res, params }) => {
        objectWriteRate(req);
        const value = authorizedObject(req, params[0]);
        try {
            json(res, { object_id: value.object_id, read_token: objects.rotateShare(value) });
        }
        catch (error) {
            throw new HttpError(422, [validationDetail("capture_failed", ["body"], error instanceof Error ? error.message : "capture failed", null)]);
        }
    });
    route("POST", /^\/api\/fork$/, async ({ req, res }) => {
        objectWriteRate(req);
        const input = parseBody(Type.Object({
            project_id: Type.Optional(text(80)),
            read_token: Type.Optional(Type.String({ maxLength: 120 })),
            object_id: Type.Optional(Type.String({ maxLength: 60 }))
        }, { additionalProperties: false }), await body(req));
        let source;
        if (input.read_token) {
            source = objects.getByReadToken(input.read_token.trim());
        }
        else if (input.object_id) {
            source = authorizedObject(req, input.object_id);
        }
        else {
            throw new HttpError(422, [validationDetail("payload_invalid", ["body"], "fork requires a read_token or an object_id", null)]);
        }
        if (!source)
            throw new HttpError(404, "object not found");
        if (source.archived)
            throw new HttpError(410, "object archived");
        if (source.kind !== "cap_scenario" && source.kind !== "trade_scenario" && source.kind !== "report" && source.kind !== "ranked_board" && source.kind !== "artifact_ref" && source.kind !== "notebook" && source.kind !== "comparison_board" && source.kind !== "matchup_dossier" && source.kind !== "workflow_template" && source.kind !== "custom_workflow")
            throw new HttpError(422, [validationDetail("kind_not_forkable", ["body"], `fork is not supported for ${source.kind} objects. Fork covers analytical artifacts, cap scenarios, trade constructions, reports, ranked boards, notebooks, comparison boards, matchup dossiers, workflow templates and custom workflows`, source.kind)]);
        const owner = objectOwner(req);
        const project = projectFor(owner, input.project_id);
        const created = objects.fork(source, owner);
        if (project)
            workspaces.update(project, { add_object_ids: [created.object_id] });
        const copy = objects.get(created.object_id);
        if (!copy)
            throw new Error("object fork lost");
        if (source.kind === "artifact_ref") {
            let copied = false;
            try {
                copied = objects.copyArtifactSnapshot(source.object_id, copy.object_id);
            }
            catch (error) {
                console.warn("artifact snapshot copy failed during fork", error);
            }
            if (!copied) {
                const resolvedRef = resolveArtifactRef(source.payload);
                if (!resolvedRef.unavailable && resolvedRef.artifact) {
                    try {
                        objects.writeArtifactSnapshot(copy.object_id, { artifact: resolvedRef.artifact, evidence: resolvedRef.evidence, captured_at: copy.created_at });
                    }
                    catch (error) {
                        console.warn("artifact snapshot write failed during fork", error);
                    }
                }
            }
        }
        json(res, { object_id: created.object_id, owner_token: created.owner_token, read_token: copy.read_token, forked_from: source.object_id }, 201);
    });
    route("GET", /^\/s\/([^/]+)$/, async ({ res, params }) => {
        if (!readTokenShape.test(params[0]))
            throw new HttpError(422, [validationDetail("read_token_format", ["params", "read_token"], "Invalid share token", params[0])]);
        let value = objects.getByReadToken(params[0]);
        if (!value)
            throw new HttpError(404, "not found");
        let pinnedCapturedAt: string | null = null;
        const pinSeq = value.shared_version_seq;
        if (typeof pinSeq === "number") {
            const pinned = objects.versionAt(value.object_id, pinSeq);
            if (pinned) {
                pinnedCapturedAt = pinned.captured_at;
                value = { ...value, payload: pinned.payload, title: pinned.title };
            }
        }
        let newerExists = false;
        if (typeof pinSeq === "number") {
            const latest = objects.versions(value.object_id)[0];
            newerExists = latest !== undefined && latest.seq > pinSeq;
        }
        const shared = { ...publicObject(value), ...(pinnedCapturedAt ? { pinned: true, pinned_at: pinnedCapturedAt, newer_exists: newerExists } : {}) };
        if (value.archived) {
            json(res, { ...shared, title: "Archived", payload: {} });
            return;
        }
        if (value.kind === "board") {
            const shape = value.payload && typeof value.payload === "object" ? value.payload as Record<string, unknown> : {};
            const pins = Array.isArray(shape.pins) ? shape.pins as { kind?: string; object_id?: string; note?: string }[] : [];
            const resolvedPins = pins.map(pin => {
                const target = typeof pin.object_id === "string" ? objects.get(pin.object_id) : undefined;
                if (!target || target.kind !== pin.kind)
                    return { kind: pin.kind, object_id: pin.object_id, ...(pin.note ? { note: pin.note } : {}), status: "missing" };
                if (target.archived)
                    return { kind: pin.kind, object_id: pin.object_id, ...(pin.note ? { note: pin.note } : {}), status: "archived" };
                const base = { kind: pin.kind, object_id: pin.object_id, ...(pin.note ? { note: pin.note } : {}), status: "ok", title: target.title };
                if (pin.kind === "artifact_ref") {
                    const snapshot = objects.readArtifactSnapshot(target.object_id);
                    if (snapshot)
                        return { ...base, artifact: snapshot.artifact, artifact_unavailable: false };
                    const resolvedRef = resolveArtifactRef(target.payload);
                    return { ...base, artifact: resolvedRef.artifact, artifact_unavailable: resolvedRef.unavailable };
                }
                return { ...base, payload: target.payload };
            });
            json(res, { ...shared, pins: resolvedPins });
            return;
        }
        if (value.kind === "report") {
            json(res, { ...shared, payload: objects.resolveReportLive(value) });
            return;
        }
        if (value.kind === "thread_grant") {
            const transcript = await resolveThreadTranscript(data, value.payload);
            json(res, { ...shared, payload: { thread: true }, transcript });
            return;
        }
        if (value.kind === "artifact_ref") {
            const shape = value.payload && typeof value.payload === "object" ? value.payload as Record<string, unknown> : {};
            const index = typeof shape.artifact_index === "number" ? shape.artifact_index : -1;
            const snapshot = objects.readArtifactSnapshot(value.object_id);
            if (snapshot) {
                json(res, {
                    ...shared,
                    payload: { artifact_index: index },
                    artifact: snapshot.artifact,
                    evidence: snapshot.evidence,
                    captured_at: snapshot.captured_at || value.created_at
                });
                return;
            }
            const resolvedRef = resolveArtifactRef(value.payload);
            if (resolvedRef.unavailable) {
                json(res, { ...shared, payload: { artifact_index: index }, artifact: null, evidence: [], unavailable: true });
                return;
            }
            json(res, {
                ...shared,
                payload: { artifact_index: index },
                artifact: resolvedRef.artifact,
                evidence: resolvedRef.evidence,
                captured_at: typeof shape.granted_before === "string" ? shape.granted_before : value.created_at
            });
            return;
        }
        json(res, shared);
    });
    route("POST", /^\/api\/sql\/rerun$/, async ({ req, res }) => {
        const input = parseBody(Type.Object({ sql: Type.Optional(Type.String()), offset: Type.Optional(Type.Integer({ minimum: 0, maximum: 1000000 })), limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })) }, { additionalProperties: false }), await body(req));
        res.setHeader("access-control-expose-headers", "Retry-After");
        const wait = sqlRate.take(req.socket.remoteAddress ?? "unknown", positive(env.DIME_SQL_RERUN_RATE_LIMIT, 30), positive(env.DIME_SQL_RERUN_RATE_WINDOW_S, 60));
        if (wait)
            throw new HttpError(429, "Too Many Requests", { "Retry-After": String(wait) });
        const sql = (input.sql ?? "").trim();
        if (!sql || sql.length > 8000) {
            json(res, { ok: false, error: sql ? "sql too long" : "sql required", detail: sql ? "sql too long" : "sql required", error_kind: "validation", rows: {} }, 422);
            return;
        }
        const imported = referencesSource(sql);
        if (imported && req.headers.origin && !origins.includes(req.headers.origin))
            throw new HttpError(403, "Set an explicit application origin to query sources");
        const owner = imported ? objectOwner(req) : "";
        const context = imported ? { owner, allowedProjectIds: new Set(workspaces.list(owner).map(project => project.id)) } : { owner };
        const out = await runProjectSql(data, integrations.store, context, { ...input, sql });
        const rows = {
            tables: out.tables,
            sources: out.sources,
            columns: out.columns,
            rows: out.rows,
            ms: out.ms ?? 0,
            capped: out.capped ?? false,
            bytes_capped: out.bytes_capped ?? false,
            total_rows: out.total_rows,
            offset: out.offset,
            limit: out.limit,
            returned_rows: out.returned_rows,
        };
        json(res, out.ok ? { ok: true, rows } : {
            ok: false,
            error: out.error ?? "rerun failed",
            error_kind: out.error_kind ?? "execution",
            error_type: out.error_type,
            error_line: out.error_line,
            error_column: out.error_column,
            parser_message: out.parser_message,
            rows: {},
        });
    });
    route("GET", /^\/api\/resolve$/, async ({ res, url }) => json(res, await data.call("product_resolve", { query: (url.searchParams.get("q") ?? "").slice(0, 80) })));
    route("POST", /^\/api\/trade\/check$/, async ({ req, res }) => { const input = parseBody(tradeSchema, await body(req)); const players = (value: string | string[] | undefined) => Array.isArray(value) ? value.map(s => s.trim()).filter(Boolean).join(", ") : value ?? ""; const result = await data.call("product_trade", { team_a: input.team_a ?? "", team_b: input.team_b ?? "", players_a: players(input.players_a), players_b: players(input.players_b), season: input.season ?? "2026-27", evaluation_date: input.evaluation_date ?? "" }); json(res, result, result.ok === false ? 422 : 200); });
    route("GET", /^\/api\/cap\/sheet$/, async ({ res, url }) => {
        const result = await data.call("product_cap_sheet", { team: (url.searchParams.get("team") ?? "").slice(0, 12), season: seasonParam(url, "2026-27") });
        json(res, result, result.ok === false ? 422 : 200);
    });
    route("GET", /^\/api\/cap\/league$/, async ({ res, url }) => {
        const result = await data.call("product_league_cap_explorer", { season: seasonParam(url, "2026-27") });
        json(res, result, result.ok === false ? 422 : 200);
    });
    route("POST", /^\/api\/cap\/projection$/, async ({ req, res }) => {
        const input = parseBody(capProjectionSchema, await body(req));
        const result = await data.call("product_cap_projection", { payload: { team: input.team ?? "", season: input.season ?? "2026-27", waiver_date: input.waiver_date ?? "", moves: input.moves ?? [], horizon: input.horizon, tpes: input.tpes } });
        json(res, result, result.ok === false ? 422 : 200);
    });
    route("POST", /^\/api\/cap\/scenario$/, async ({ req, res }) => {
        const input = parseBody(capScenarioSchema, await body(req));
        const result = await data.call("product_cap_scenario_eval", { payload: { team: input.team ?? "", season: input.season ?? "2026-27", waiver_date: input.waiver_date ?? "", evaluation_date: input.evaluation_date ?? "", exception_state: input.exception_state, moves: input.moves } });
        json(res, result, result.ok === false ? 422 : 200);
    });
    route("POST", /^\/api\/scenarios\/simulate$/, async ({ req, res }) => {
        const input = parseBody(capScenarioPayloadSchema, await body(req));
        const result = await simulateScenario(data, input);
        json(res, result, result.ok === false ? 422 : 200);
    });
    route("GET", /^\/api\/trade\/assets$/, async ({ res, url }) => {
        const result = await data.call("product_trade_assets", { team: (url.searchParams.get("team") ?? "").slice(0, 12), season: seasonParam(url, "2026-27") });
        json(res, result, result.ok === false ? 422 : 200);
    });
    route("POST", /^\/api\/trade\/partners$/, async ({ req, res }) => {
        const input = parseBody(partnersSchema, await body(req));
        const teams = (value: string | string[] | undefined) => Array.isArray(value) ? value.map(s => s.trim()).filter(Boolean).join(", ") : value ?? "";
        const result = await data.call("product_trade_partners", { player: input.player ?? "", season: input.season ?? "2026-27", teams: teams(input.teams), max_packages: input.max_packages ?? 3, evaluation_date: input.evaluation_date ?? "" });
        json(res, result, result.ok === false ? 422 : 200);
    });
    route("POST", /^\/api\/trade\/legs$/, async ({ req, res }) => { const input = parseBody(tradeLegsSchema, await body(req)); const result = await data.call("product_trade_legs", { legs: JSON.stringify(input.legs), season: input.season ?? "2026-27", evaluation_date: input.evaluation_date ?? "", tpes: input.tpes ? JSON.stringify(input.tpes) : "" }); json(res, result, result.ok === false ? 422 : 200); });
    route("GET", /^\/api\/history\/career$/, async ({ res, url }) => { const result = await data.call("product_history_career", { player: (url.searchParams.get("player") ?? "").slice(0, 80) }); json(res, result, result.ok === false ? 422 : 200); });
    route("GET", /^\/api\/history\/era-comps$/, async ({ res, url }) => { const result = await data.call("product_history_era_comps", { player_id: integer(url, "player_id", 0, 0), season: seasonParam(url, ""), k: integer(url, "k", 8, 1, 25), player: url.searchParams.get("player") ?? "", start_season: url.searchParams.get("start") ?? "", end_season: url.searchParams.get("end") ?? "" }); json(res, result, result.ok === false ? 422 : 200); });
    route("GET", /^\/api\/history\/leaders$/, async ({ res, url }) => { const result = await data.call("product_history_leaders", { season: seasonParam(url, ""), category: url.searchParams.get("category") ?? "pts" }); json(res, result, result.ok === false ? 422 : 200); });
    route("GET", /^\/api\/morning$/, async ({ res, url }) => {
        const result = await data.call("product_morning", { team: (url.searchParams.get("team") ?? "").slice(0, 12), season: seasonParam(url, "") });
        json(res, result, result.ok === false ? 422 : 200);
    });
    route("GET", /^\/api\/draft$/, async ({ res, url }) => {
        const result = await data.call("product_draft", { team: (url.searchParams.get("team") ?? "").slice(0, 12), season: draftClassParam(url) });
        json(res, result, result.ok === false ? 422 : 200);
    });
    route("GET", /^\/api\/draft\/prospects$/, async ({ res, url }) => {
        const players = (url.searchParams.get("players") ?? "").trim().slice(0, 500);
        const result = await data.call("product_prospect_compare", { prospect_names: players, draft_year: draftClassParam(url) });
        json(res, result, result.ok === false ? 422 : 200);
    });
    route("GET", /^\/api\/debate-card$/, async ({ res, url }) => {
        const a = (url.searchParams.get("a") ?? "").trim().slice(0, 80), b = (url.searchParams.get("b") ?? "").trim().slice(0, 80);
        if (!a || !b) {
            json(res, { ok: false, error: "two player names required" });
            return;
        }
        const value = await data.call("product_debate", { a, b, season: seasonParam(url, "") });
        const result = objectValue(value.result);
        if (!result?.ok) {
            json(res, { ok: false, error: result?.error ?? value.error ?? "debate card failed" });
            return;
        }
        const rows = objectValue(result.rows), path = basename(String(rows?.path ?? "")), players = rows?.players ?? [a, b], link = `/api/debate-card/file?name=${path}`;
        json(res, { ok: true, path, players, url: link, rows: { path, players, url: link }, meta: { season: value.season } });
    });
    route("GET", /^\/api\/debate-card\/file$/, async ({ res, url }) => {
        const name = url.searchParams.get("name") ?? "";
        if (!/^debate_[A-Za-z0-9]+_vs_[A-Za-z0-9]+_[0-9]+\.html$/.test(name))
            throw new HttpError(400, "invalid file name");
        const path = join(options.cardsDir ?? join(backendRoot, "data/cards"), name);
        let info;
        try {
            info = await stat(path);
        }
        catch {
            throw new HttpError(404, "not found");
        }
        if (!info.isFile())
            throw new HttpError(404, "not found");
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=3600", "content-length": info.size, "last-modified": info.mtime.toUTCString(), "etag": createHash("md5").update(String(info.mtimeMs / 1000) + "-" + info.size).digest("hex") });
        res.end(await readFile(path));
    });
    route("GET", /^\/api\/today$/, async ({ res, url }) => json(res, await data.call("product_today", { season: seasonParam(url, "") })));
    route("GET", /^\/api\/matchups$/, async ({ res, url }) => json(res, await data.call("product_matchups", { season: seasonParam(url, "") })));
    route("GET", /^\/api\/awards$/, async ({ res, url }) => json(res, await data.call("product_awards", { season: seasonParam(url, "") })));
    route("GET", /^\/api\/scout-dossier$/, async ({ res, url }) => { const result = await data.call("product_scout_dossier", { team: (url.searchParams.get("team") ?? "").slice(0, 24), opponent: (url.searchParams.get("opponent") ?? "").slice(0, 24), season: seasonParam(url, "") }); json(res, result, result.ok === false ? 422 : 200); });
    route("GET", /^\/api\/watchlist$/, async ({ res, url }) => json(res, await data.call("product_watchlist", { season: seasonParam(url, "") })));
    route("POST", /^\/api\/watchlist$/, async ({ req, res }) => { const input = parseBody(watchSchema, await body(req)); json(res, await data.call("product_watchlist_add", { ...input, season: input.season ?? "" })); });
    route("DELETE", /^\/api\/watchlist$/, async ({ res, url }) => {
        const entity_type = url.searchParams.get("entity_type"), entity_id = url.searchParams.get("entity_id");
        if (entity_type === null || entity_id === null)
            throw new HttpError(422, [["entity_type", entity_type], ["entity_id", entity_id]].filter(([, value]) => value === null).map(([name]) => validationDetail("missing", ["query", String(name)], "Field required", null)));
        json(res, await data.call("product_watchlist_remove", { entity_type, entity_id }));
    });
    route("GET", /^\/api\/movers$/, async ({ res, url }) => json(res, await data.call("product_movers", { season: seasonParam(url, ""), days: integer(url, "days", 7, 1, 30) })));
    route("GET", /^\/api\/briefing$/, async ({ res, url }) => json(res, await data.call("product_briefing", { season: seasonParam(url, "") })));
    route("POST", /^\/api\/comparison-boards\/evaluate$/, async ({ req, res }) => {
        const payload = parseBody(comparisonBoardPayloadSchema, await body(req));
        const result = await data.call("product_comparison_board_evaluate", { payload });
        json(res, result, result.ok === false ? (result.status === 422 ? 422 : 503) : 200);
    });
    route("GET", /^\/api\/lineups\/search$/, async ({ res, url }) => {
        const result = await data.call("product_lineup_search", {
            query: (url.searchParams.get("query") ?? "").slice(0, 120),
            season: seasonParam(url, ""),
            team: (url.searchParams.get("team") ?? "").slice(0, 4),
            limit: integer(url, "limit", 8, 1, 20),
        });
        json(res, result, result.ok === false ? (result.status === 422 ? 422 : 503) : 200);
    });
    route("GET", /^\/api\/compare$/, async ({ res, url }) => {
        const result = await data.call("product_compare", { players: url.searchParams.get("players") ?? "", season: seasonParam(url, "") });
        json(res, result, result.ok === false ? 422 : 200);
    });
    route("GET", /^\/api\/shots\/chart$/, async ({ res, url }) => {
        const result = await data.call("product_shot_chart", {
            player: url.searchParams.get("player") ?? "",
            team: url.searchParams.get("team") ?? "",
            season: seasonParam(url, ""),
            playoffs: queryBoolean(url, "playoffs"),
            opponent: url.searchParams.get("opponent") ?? "",
        });
        json(res, result, result.ok === false ? 422 : 200);
    });
    const chat: Handler = async ({ req, res, url }) => {
        const rawInput = req.method === "POST" ? await body(req) : { q: url.searchParams.get("q") ?? "", model: url.searchParams.get("model"), thread: url.searchParams.get("thread"), client: url.searchParams.get("client") ?? (url.searchParams.has("thread") ? req.headers["x-dime-client"] ?? null : null), diagnostics: queryBoolean(url, "diagnostics") };
        if (req.method === "GET" && !Value.Check(analystRequestSchema, rawInput))
            throw new Error("Invalid GET chat");
        const input = parseBody(analystRequestSchema, rawInput);
        if (input.thread && !input.client) {
            if (req.method === "GET")
                throw new Error("Invalid GET identity");
            throw new HttpError(422, [validationDetail("value_error", ["body"], "Value error, thread and client must be provided together", rawInput, { error: {} })]);
        }
        const limited = chatRate.take(req.socket.remoteAddress ?? "unknown", Number(env.CHAT_RATE_PER_MINUTE ?? 20), 60);
        if (limited) {
            res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
            res.end(encodeEvent({ type: "failure", data: { kind: "rate_limited", message: "rate limited, retry soon" } }) + encodeEvent({ type: "error", data: { message: "rate limited, retry soon" } }) + encodeEvent({ type: "graph_end", data: {} }));
            return;
        }
        requireProjects();
        if (input.project_id) {
            if (!input.client || !input.thread)
                throw new HttpError(422, "a project requires a client and thread");
            const project = projectFor(input.client, input.project_id);
            const thread = input.thread;
            if (project && !project.member_thread_ids.includes(thread)) {
                if (workspaces.list(input.client).some(item => item.member_thread_ids.includes(thread)))
                    throw new HttpError(409, "Open this conversation in its original project.");
                workspaces.update(project, { add_thread_ids: [thread] });
            }
        }
        const run = newRunId(), controller = new AbortController();
        const onTerminal = () => {
            const active = activeRuns.get(run);
            if (active) delete active.stop;
        };
        const finish = () => activeRuns.delete(run);
        const abort = () => { finish(); controller.abort(); };
        let detached = false;
        let heartbeat: ReturnType<typeof setTimeout> | undefined;
        const detach = () => { detached = true; clearTimeout(heartbeat); };
        res.on("close", () => {
            detach();
            if (!input.thread || !input.client)
                abort();
        });
        const timeoutMs = runTimeoutMs(env);
        const timer = setTimeout(abort, timeoutMs);
        const resetHeartbeat = () => {
            clearTimeout(heartbeat);
            if (detached) return;
            heartbeat = setTimeout(() => {
                res.write(encodeEvent({ type: "ping", data: { ok: true } }));
                resetHeartbeat();
            }, 15000);
        };
        resetHeartbeat();
        try {
            // Disconnecting a thread leaves it running. Only Stop cancels the exact request.
            if (input.thread && input.client) activeRuns.set(run, {
                client: input.client, thread: input.thread,
                stop() {
                    finish();
                    detach();
                    clearTimeout(timer);
                    controller.abort(RUN_CANCELLED);
                    if (!res.destroyed && !res.writableEnded)
                        res.end(encodeEvent({ type: "failure", data: { kind: "cancelled", message: "Response stopped." } })
                            + encodeEvent({ type: "graph_end", data: {} }));
                }
            });
            res.writeHead(200, {
                "content-type": "text/event-stream; charset=utf-8",
                "access-control-expose-headers": "X-Dime-Run-Id, X-Dime-Run-Timeout-Ms",
                "x-dime-run-id": run, "x-dime-run-timeout-ms": String(timeoutMs)
            });
            res.flushHeaders();
            await writeChatEventStream({
                res,
                events: analyst.stream(input, controller.signal, run, { runTimeoutMs: timeoutMs, onTerminal }),
                detached: () => detached,
                resetHeartbeat,
                aborted: () => controller.signal.aborted,
            });
        }
        finally {
            finish();
            clearTimeout(timer);
            clearTimeout(heartbeat);
            if (!res.writableEnded) res.end();
        }
    };
    route("GET", /^\/api\/v2\/chat\/stream$/, chat);
    route("POST", /^\/api\/v2\/chat\/stream$/, chat);
    const origins = (env.CORS_ALLOWED_ORIGINS ?? "http://localhost:3000,http://127.0.0.1:3000").split(",").map(s => s.trim());
    return createServer((req, res) => {
        void (async () => {
            const origin = req.headers.origin;
            const wildcard = origins.includes("*");
            if (origin && wildcard)
                res.setHeader("access-control-allow-origin", "*");
            if (origin && ((!wildcard && origins.includes(origin)) || (wildcard && req.headers.cookie))) {
                res.setHeader("vary", "Origin");
                res.setHeader("access-control-allow-origin", origin);
            }
            if (origin && req.method === "OPTIONS" && req.headers["access-control-request-method"]) {
                if (!wildcard)
                    res.setHeader("vary", "Origin");
                else
                    res.removeHeader("vary");
                res.setHeader("access-control-allow-methods", CORS_ALLOWED_METHODS_HEADER);
                res.setHeader("access-control-max-age", "600");
                const requested = req.headers["access-control-request-headers"];
                if (requested)
                    res.setHeader("access-control-allow-headers", requested);
                const failures = [];
                if (!wildcard && !origins.includes(origin))
                    failures.push("origin");
                if (!CORS_ALLOWED_METHODS.includes(String(req.headers["access-control-request-method"])))
                    failures.push("method");
                res.writeHead(failures.length ? 400 : 200, { "content-type": "text/plain; charset=utf-8" });
                res.end(failures.length ? "Disallowed CORS " + failures.join(", ") : "OK");
                return;
            }
            const url = new URL(req.url ?? "/", "http://localhost");
            const found = routes.find(route => route.method === req.method && route.pattern.test(url.pathname));
            if (!found)
                throw new HttpError(routes.some(route => route.pattern.test(url.pathname)) ? 405 : 404, routes.some(route => route.pattern.test(url.pathname)) ? "Method Not Allowed" : "Not Found");
            const match = found.pattern.exec(url.pathname);
            (res as GzipTagged).dimeGzipOk = (req.headers["accept-encoding"] ?? "").includes("gzip");
            await found.run({ req, res, url, params: match?.slice(1).map(decodeURIComponent) ?? [] });
        })().catch(error => {
            if (res.headersSent) {
                res.end();
                return;
            }
            if (error instanceof HttpError) {
                for (const [name, value] of Object.entries(error.headers))
                    res.setHeader(name, value);
                json(res, { detail: error.detail }, error.status);
            }
            else {
                res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
                res.end("Internal Server Error");
            }
        });
    });
}
function positive(value: string | undefined, fallback: number) { const n = Number(value); return Number.isFinite(n) && n > 0 ? n : fallback; }
function exportTable(table: Record<string, unknown>) {
    const lines = [`Source table: ${table.tool ?? "?"}`], meta = objectValue(table.meta) ?? {};
    const evidence = [meta.source ? `source ${meta.source}` : "", meta.season ? `season ${meta.season}` : "", meta.fetched_at ? `fetched ${String(meta.fetched_at).slice(0, 10)}` : ""].filter(Boolean);
    if (evidence.length)
        lines.push("Evidence: " + evidence.join(", "));
    const limits = [meta.qualification, meta.coverage, ...(Array.isArray(meta.warnings) ? meta.warnings.map(String) : [])];
    for (const limit of limits)
        if (typeof limit === "string" && limit.trim())
            lines.push("Limit: " + limit);
    return lines;
}
