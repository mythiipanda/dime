import type { SourceRecord } from "./python-tools.js";
import { auditSqlSeasonScope } from "./verify-answer.js";

type DraftCell = { kind: "markdown" | "sql"; source: string };

function chunkProse(prose: string, cap: number, maxChunks: number): string[] {
    const chunks: string[] = [];
    let rest = prose;
    while (rest.length > cap && chunks.length < maxChunks) {
        let cut = rest.lastIndexOf("\n\n", cap);
        if (cut < Math.floor(cap / 2))
            cut = cap;
        chunks.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trimStart();
    }
    if (rest.trim())
        chunks.push(rest.trim());
    return chunks.filter(chunk => chunk.length > 0);
}

export function draftNotebookCells(question: string, prose: string, compileSources: readonly SourceRecord[]): DraftCell[] {
    const seenSql = new Set<string>();
    const sqlCells: { kind: "sql"; source: string }[] = [];
    for (const record of compileSources) {
        const sql = typeof record.args?.sql === "string" ? record.args.sql.trim() : "";
        const key = record.tool === "query_project_source" ? sql : sql.replace(/\s+/g, " ").toLowerCase();
        if (!sql || seenSql.has(key))
            continue;
        seenSql.add(key);
        if (auditSqlSeasonScope(question, sql).length > 0)
            continue;
        sqlCells.push({ kind: "sql", source: sql.slice(0, 8000) });
        if (sqlCells.length >= 8)
            break;
    }
    const [intro, ...remaining] = chunkProse(prose, 7800, 30);
    const cells: DraftCell[] = [];
    if (intro !== undefined)
        cells.push({ kind: "markdown", source: intro });
    cells.push(...sqlCells);
    for (const chunk of remaining)
        cells.push({ kind: "markdown", source: chunk });
    return cells;
}

export function draftReportSections(prose: string) {
    return chunkProse(prose, 3800, 40).map(body => ({ kind: "text", body, authored: "agent" } as const));
}
