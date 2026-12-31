import type { Static } from "typebox";
import { Value } from "typebox/value";
import { notebookPayloadSchema } from "./object-payloads.js";
import { referencesSource } from "./project-sql.js";
import { objectValue, sourceResult, type SourceRecord } from "./python-tools.js";

type Cell = Static<typeof notebookPayloadSchema>["cells"][number];

export function withProjectResult(cell: Cell, records: SourceRecord[]): Cell {
    if (cell.kind !== "sql" || !referencesSource(cell.source)) return cell;
    // Case or whitespace changes inside quoted values can change the selected rows.
    const sql = cell.source.trim();
    const matches = records.filter(record => record.tool === "query_project_source"
        && typeof record.args?.sql === "string" && record.args.sql.trim() === sql).reverse();
    const record = matches.find(item => !item.args?.offset) ?? matches[0];
    const response = record && sourceResult(record);
    const data = response && !response.isError && objectValue(response.structuredContent.result);
    if (!data || !Array.isArray(data.sources) || !data.sources.length ||
        !data.sources.every(item => item && item.table === `src_${item.id}_v${item.revision}`))
        throw new Error("Run each imported query with query_project_source using versioned tables, then reuse its exact SQL.");
    const { columns, rows, sources, tables, ms, capped, bytes_capped, total_rows, offset, limit, ran_at } = data;
    if (!Array.isArray(columns) || !columns.every(column => typeof column === "string") || !Array.isArray(rows))
        throw new Error("Run the imported query again to obtain its columns and rows.");
    const result = {
        columns, rows: rows.map(row => columns.map(column => row[column])),
        sources, tables, ms, capped, bytes_capped, total_rows, offset, limit,
    };
    const payload: unknown = { cells: [{ ...cell, result, ran_at }] };
    if (!Value.Check(notebookPayloadSchema, payload))
        throw new Error("The imported query result does not fit a notebook cell. Select fewer columns or shorter values.");
    return payload.cells[0];
}
