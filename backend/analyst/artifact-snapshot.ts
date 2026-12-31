import { objectValue, sourceResult, type SourceRecord } from "./python-tools.js";

type Selector = {
    ref: string;
    rows?: number[];
    columns?: string[];
    byRow?: Map<number, Set<string>>;
};

const maxRows = 200;
const isProjectTool = (tool: unknown) => tool === "read_project_work" || tool === "query_project_source";

function selectorsFor(artifact: unknown): Selector[] {
    const shape = objectValue(artifact) ?? {};
    if (Array.isArray(shape.sources) && shape.sources.length)
        return shape.sources.map(item => {
            const source = objectValue(item);
            return {
                ref: typeof source?.ref === "string" ? source.ref : "",
                ...(Array.isArray(source?.rows) ? { rows: source.rows } : {}),
                ...(Array.isArray(source?.columns) ? { columns: source.columns } : {})
            };
        });
    if (typeof shape.sourceRef !== "string")
        return [];
    const grouped = new Map<string, Map<number, Set<string>>>();
    for (const entry of [shape, ...(Array.isArray(shape.sections) ? shape.sections : [])]) {
        const item = objectValue(entry);
        const ref = item?.sourceRef, row = item?.sourceRow;
        if (!item || typeof ref !== "string" || typeof row !== "number" || !Number.isInteger(row) || row < 0)
            continue;
        const byRow = grouped.get(ref) ?? new Map<number, Set<string>>();
        const columns = byRow.get(row) ?? new Set<string>();
        for (const name of [item.nameColumn, item.teamColumn]) {
            if (typeof name === "string") columns.add(name);
        }
        for (const fields of [item.metrics, item.fields]) {
            if (!Array.isArray(fields)) continue;
            for (const field of fields) {
                const column = objectValue(field)?.column;
                if (typeof column === "string") columns.add(column);
            }
        }
        byRow.set(row, columns);
        grouped.set(ref, byRow);
    }
    if (!grouped.size)
        return [{ ref: shape.sourceRef, rows: [] }];
    return Array.from(grouped, ([ref, byRow]) => ({ ref, rows: [...byRow.keys()], byRow }));
}

function projectRows(selector: Selector | undefined, picked: unknown[]) {
    const indices = selector?.rows;
    if (!selector || !indices || picked.length !== Math.min(indices.length, maxRows))
        return [];
    return picked.flatMap((value, index) => {
        const row = objectValue(value);
        const rowIndex = indices[index];
        if (!row || rowIndex === undefined || !Number.isSafeInteger(rowIndex) || rowIndex < 0)
            return [];
        const columns = selector.byRow?.get(rowIndex) ?? selector.columns;
        if (!columns)
            return [];
        const selected = Object.fromEntries([...columns].flatMap(key => {
            if (typeof key !== "string" || !Object.hasOwn(row, key)) return [];
            const cell = row[key];
            return cell === null || typeof cell === "string" || typeof cell === "number" || typeof cell === "boolean"
                ? [[key, cell]] : [];
        }));
        return [selected];
    });
}

export function artifactEvidence(artifact: unknown, sources: SourceRecord[]) {
    const records = new Map(sources.map(record => [record.ref, record]));
    return selectorsFor(artifact).map(selector => {
        const record = records.get(selector.ref);
        if (!record)
            return { ref: selector.ref, missing: true };
        const data = objectValue(sourceResult(record).structuredContent.result) ?? {};
        const rows = Array.isArray(data.rows) ? data.rows : [];
        const picked = (selector.rows ? selector.rows.map(i => rows[i]).filter(Boolean) : rows).slice(0, maxRows);
        if (isProjectTool(record.tool))
            return { ref: record.ref, tool: record.tool, rows: projectRows(selector, picked) };
        const meta = objectValue(data.meta);
        return { ref: record.ref, tool: record.tool, ...(meta ? { meta } : {}), rows: picked };
    });
}

export function projectArtifactForShare(value: unknown): unknown {
    const item = objectValue(value);
    if (!item) return value;
    const result = { ...item };
    if (typeof item.capability === "string" && item.capability.split(" + ").some(isProjectTool))
        delete result.sql;
    if (item.provenance) result.provenance = projectArtifactForShare(item.provenance);
    if (Array.isArray(item.evidence)) result.evidence = item.evidence.map(projectArtifactForShare);
    if (Array.isArray(item.sections)) result.sections = item.sections.map(projectArtifactForShare);
    return result;
}

export function artifactSnapshot(artifact: unknown, evidence: unknown) {
    const selectors = selectorsFor(artifact);
    const entries = Array.isArray(evidence) ? evidence : [];
    const projected = entries.map((entry, index) => {
        const item = objectValue(entry);
        if (!item || !isProjectTool(item.tool)) return entry;
        const selector = selectors[index];
        const rows = selector?.ref === item.ref && Array.isArray(item.rows) ? projectRows(selector, item.rows) : [];
        return { ref: item.ref, tool: item.tool, rows };
    });
    return { artifact: projectArtifactForShare(artifact), evidence: projected };
}

export function projectReportPayload(payload: unknown): unknown {
    const report = objectValue(payload);
    if (!Array.isArray(report?.sections)) return payload;
    const sections = report.sections.map(raw => {
        const section = objectValue(raw);
        const captured = objectValue(section?.captured);
        if (section?.kind !== "pin" || !captured) return raw;
        const data = objectValue(captured.payload);
        if (captured.kind === "artifact_ref" && data?.artifact)
            return { ...section, captured: { ...captured, payload: artifactSnapshot(data.artifact, data.evidence) } };
        if (captured.kind === "report")
            return { ...section, captured: { ...captured, payload: projectReportPayload(data) } };
        return raw;
    });
    return { ...report, sections };
}
