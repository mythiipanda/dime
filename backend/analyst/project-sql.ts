import type { DirectData, DirectOperations } from "./direct-data.js";
import type { IntegrationStore } from "./integration-store.js";

export type ProjectSqlContext = {
    owner: string;
    project_id?: string;
    allowedProjectIds?: ReadonlySet<string>;
    requirePinnedSources?: boolean;
};

type SqlSource = {
    table: string;
    id: string;
    revision: number;
    project_id: string;
    title: string;
    row_count: number;
    updated_at: string;
};

type SqlInput = { sql: string; offset?: number; limit?: number };
const sourceName = /^src_([a-f0-9]{32})(?:_v([1-9][0-9]*))?$/;
const unavailable = "That source or revision is unavailable in your projects.";
const failure = (error: string) => ({ ok: false, error, error_kind: "validation" });

export function referencesSource(sql: string) {
    return /\bsrc_[a-f0-9]{32}(?:_v[1-9][0-9]*)?\b/i.test(sql);
}

export async function runProjectSql(data: Pick<DirectData, "call">, store: IntegrationStore,
    context: ProjectSqlContext, input: SqlInput, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const sql = input.sql.trim();
    if (!sql || sql.length > 8000)
        return failure("Provide a query of up to 8,000 characters.");
    const args: DirectOperations["product_rerun"] = { sql };
    if (input.offset !== undefined || input.limit !== undefined) {
        const offset = input.offset ?? 0;
        const limit = input.limit ?? 50;
        if (!Number.isInteger(offset) || offset < 0 || offset > 1_000_000 || !Number.isInteger(limit) || limit < 1 || limit > 200)
            return failure("Invalid pagination bounds.");
        Object.assign(args, { offset, limit });
    }
    if (!referencesSource(sql))
        return data.call("product_rerun", args, signal);

    const plan = await data.call("product_rerun", { sql, inspect_sources: true }, signal);
    if (!plan.ok) return plan;
    const names = plan.source_tables;
    if (!Array.isArray(names) || names.length > 4)
        return failure("Use at most four imported tables per query.");
    if (!names.length)
        return data.call("product_rerun", args, signal);
    const tables: NonNullable<typeof args.source_tables> = {};
    const sources: SqlSource[] = [];
    let bytes = 0;
    for (const table of names) {
        const match = typeof table === "string" && sourceName.exec(table);
        if (!match || !match[1] || !context.owner.trim()) return failure(unavailable);
        const revision = match[2] ? Number(match[2]) : undefined;
        if (context.requirePinnedSources && revision === undefined)
            return failure("Use the exact versioned src_*_vN table from the selection or read_project_work for every imported source.");
        if (revision !== undefined && !Number.isSafeInteger(revision)) return failure(unavailable);
        const source = store.get(context.owner, match[1], revision);
        if (!source || !(context.allowedProjectIds?.has(source.project_id) ?? context.project_id === source.project_id))
            return failure(unavailable);
        const { columns, rows, id, project_id, title, row_count, updated_at } = source;
        tables[table] = { columns, rows };
        bytes += Buffer.byteLength(JSON.stringify(tables[table]));
        if (bytes > 2 * 1024 * 1024)
            return failure("Select fewer or smaller imported tables.");
        sources.push({ table, id, revision: source.revision, project_id, title, row_count, updated_at });
    }
    const result = await data.call("product_rerun", { ...args, source_tables: tables }, signal);
    return result.ok ? { ...result, sources } : result;
}
