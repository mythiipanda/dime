import { randomUUID } from "node:crypto";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import type { WorkspaceStore } from "./catalog-stores.js";
import type { DirectData } from "./direct-data.js";
import type { IntegrationStore } from "./integration-store.js";
import { dashboardPinSchema, notebookPayloadSchema } from "./object-payloads.js";
import { ObjectRevisionConflict, type ObjectStore } from "./object-store.js";
import { namespacedOwner, type ProductStore } from "./product-store.js";
import { objectValue, type SourceRecord } from "./python-tools.js";
import { withoutAccessTokens } from "./view-context.js";
import { auditAnswerNumbers, auditNotebookSqlSeasonScope } from "./verify-answer.js";

type ProjectServices = {
    workspaces: WorkspaceStore;
    objects: ObjectStore;
    sources: IntegrationStore;
    store: ProductStore;
    data?: DirectData;
};

const id = Type.String({ minLength: 1, maxLength: 80 });
const offset = Type.Optional(Type.Integer({ minimum: 0, maximum: 100000 }));
const title = Type.String({ minLength: 1, maxLength: 160, pattern: "\\S" });
const cellChange = Type.Object({
    cell_id: Type.Optional(id),
    kind: Type.Optional(Type.Union([Type.Literal("sql"), Type.Literal("markdown")])),
    source: Type.Optional(Type.String({ minLength: 1, maxLength: 8000, pattern: "\\S" })),
    dashboard: Type.Optional(Type.Union([dashboardPinSchema, Type.Null()]))
}, { additionalProperties: false });
export const editNotebook = Type.Object({
    id, revision: Type.Integer({ minimum: 1 }),
    title: Type.Optional(title),
    changes: Type.Array(cellChange, { maxItems: 40 })
}, { additionalProperties: false });
export const findWork = Type.Object({
    query: Type.Optional(Type.String({ maxLength: 120 })),
    project_id: Type.Optional(id),
    offset
}, { additionalProperties: false });
export const readWork = Type.Object({
    kind: Type.Union([Type.Literal("object"), Type.Literal("source"), Type.Literal("thread")]),
    id, offset, revision: Type.Optional(Type.Integer({ minimum: 1 }))
}, { additionalProperties: false });

export class ProjectSession {
    constructor(
        readonly owner: string,
        readonly projectId: string,
        readonly run: string,
        readonly services: ProjectServices,
    ) {
        if (services.workspaces.get(projectId)?.owner !== owner) throw new Error("Project unavailable");
    }

    capture(id: string) {
        const { objects, workspaces } = this.services;
        const item = objects.get(id);
        const project = workspaces.get(this.projectId);
        if (!project || project.owner !== this.owner || item?.owner !== namespacedOwner(this.owner))
            throw new Error("Cannot save work to this project");
        workspaces.update(project, { add_object_ids: [id] });
    }

    async list({ query, project_id, offset = 0 }: Static<typeof findWork>) {
        const { workspaces, objects, sources, data } = this.services;
        const projects = workspaces.list(this.owner);
        const linked = (field: "member_object_ids" | "member_thread_ids") =>
            new Map(projects.flatMap(p => p[field].map(value => [value, p.id] as const)));
        const docs = linked("member_object_ids");
        const conversations = linked("member_thread_ids");
        const threads = await data?.call("product_threads", { owner: this.owner, query: query ?? "", archived: "exclude" });
        const chats = (Array.isArray(threads?.threads) ? threads.threads : []).flatMap(entry => {
            const thread = objectValue(entry);
            if (typeof thread?.id !== "string") return [];
            return [{ id: thread.id, title: String(thread.title ?? "").slice(0, 120), kind: "thread", project_id: conversations.get(thread.id) ?? projects[0]?.id }];
        });
        const files = sources.list(this.owner).filter(file => projects.some(p => p.id === file.project_id))
            .filter(file => !query || file.title.toLowerCase().includes(query.toLowerCase()))
            .map(({ id, title, project_id, revision, row_count }) => ({ id, title, kind: "source", project_id, revision, row_count }));
        const items = objects.list(this.owner, undefined, false, { ...(query ? { search: query } : {}), limit: 500 })
            .filter(item => item.kind !== "thread_grant")
            .map(item => ({ id: item.object_id, title: item.title, kind: "object", type: item.kind,
                revision: item.revision, project_id: docs.get(item.object_id) ?? projects[0]?.id }));
        const matching = [...files, ...items, ...chats].filter(item => !project_id || item.project_id === project_id);
        return { active: this.projectId, projects: projects.map(({ id, name }) => ({ id, name })),
            items: matching.slice(offset, offset + 40), total: matching.length, offset };
    }

    async read({ kind, id, offset = 0, revision }: Static<typeof readWork>) {
        const { workspaces, objects, sources, data, store } = this.services;
        if (kind === "source") {
            const file = sources.get(this.owner, id, revision);
            if (!file || workspaces.get(file.project_id)?.owner !== this.owner) throw new Error("Source unavailable");
            const { title, columns, row_count, updated_at, selection } = file;
            const rows = file.rows.slice(offset, offset + 25);
            while (rows.length > 1 && JSON.stringify(rows).length > 18000) rows.pop();
            return { id, title, revision: file.revision, table: `src_${id}_v${file.revision}`, kind: file.kind, selection, row_count, columns, updated_at, offset, rows };
        }
        if (kind === "thread") {
            const response = await data?.call("product_thread_detail", { owner: this.owner, thread: id });
            const thread = objectValue(response?.thread);
            if (!thread || thread.archived) throw new Error("Conversation unavailable");
            const turns = store.read({ owner: this.owner, thread: id });
            return { id, title: thread.title, offset, turns: turns.slice(offset, offset + 6).map(({ role, content }) => ({
                role, content: content.replace(/^<dime-context [\s\S]*?<\/dime-context>\s*/, "").slice(0, 3000)
            })) };
        }
        const object = objects.get(id);
        if (!object || object.archived || object.owner !== namespacedOwner(this.owner) || object.kind === "thread_grant")
            throw new Error("Saved work unavailable");
        const header = { id, type: object.kind, title: object.title, revision: object.revision, updated_at: object.updated_at };
        let payload = object.payload;
        if (object.kind === "artifact_ref") payload = objects.readArtifactSnapshot(id);
        if (object.kind === "notebook" && Value.Check(notebookPayloadSchema, payload)) {
            const cells = payload.cells.slice(offset, offset + 4).map(({ id, kind, source, dashboard, ran_at, result, error, error_kind }) => ({
                id, kind, source, dashboard, ran_at, error, error_kind,
                tables: result?.tables, sources: result?.sources, offset: result?.offset, total_rows: result?.total_rows, columns: result?.columns,
                rows: error ? undefined : result?.rows?.slice(0, 3), answer: error ? undefined : result?.answer?.slice(0, 2000)
            }));
            return { ...header, cells, total: payload.cells.length, offset };
        }
        return { ...header, payload: withoutAccessTokens(payload) };
    }

    edit(input: Static<typeof editNotebook>, records: SourceRecord[], question: string) {
        const { objects, workspaces } = this.services;
        const notebook = objects.get(input.id);
        if (notebook?.kind !== "notebook" || notebook.owner !== namespacedOwner(this.owner) || notebook.archived
            || !Value.Check(notebookPayloadSchema, notebook.payload)) throw new Error("Notebook unavailable");
        const projects = workspaces.list(this.owner);
        const membership = projects.filter(p => p.member_object_ids.includes(input.id));
        if (!(membership.length ? membership : projects.slice(0, 1)).some(p => p.id === this.projectId))
            throw new Error("Switch to the notebook’s project before editing.");
        if (input.revision !== notebook.revision) throw new ObjectRevisionConflict(notebook.revision);
        const cells = [...notebook.payload.cells];
        const changes = [];
        for (const change of input.changes) {
            const index = change.cell_id ? cells.findIndex(cell => cell.id === change.cell_id) : cells.length;
            if (index === -1) throw new Error("This cell does not exist.");
            const prior = cells[index];
            if (prior && change.kind && change.kind !== prior.kind) throw new Error("Keep the existing cell kind.");
            const kind = prior?.kind ?? change.kind;
            const source = change.source ?? prior?.source;
            if (!kind || !source || (kind === "ask" && source !== prior?.source))
                throw new Error("New cells require a kind and source. Ask cells can only be pinned.");
            const cell = source === prior?.source ? { ...prior } : { id: prior?.id ?? randomUUID(), kind, source };
            if (source !== prior?.source) changes.push({ kind, source });
            const pin = change.dashboard === undefined ? prior?.dashboard : change.dashboard;
            if (pin) cell.dashboard = pin;
            else delete cell.dashboard;
            cells[index] = cell;
        }
        const prose = changes.filter(c => c.kind === "markdown").map(c => ({ text: c.source, anchors: [] }));
        const audit = auditAnswerNumbers({ blocks: prose, artifacts: [] }, records, question);
        if (audit.unsupported_claims.length) throw new Error("Ground notebook figures in the evidence before editing.");
        if (auditNotebookSqlSeasonScope(question, changes).length) throw new Error("Pin the requested season in the query.");
        const saved = objects.update(notebook, { expected_revision: input.revision, ...(input.title ? { title: input.title } : {}), payload: { cells } },
            { actor: "agent", run_id: this.run });
        return { object_id: saved.object_id, title: saved.title, revision: saved.revision };
    }
}
