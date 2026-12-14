type JsonObject = Record<string, unknown>;

const CONSTRAINT_KEYS = ["clause", "operator", "table", "column", "literal"];
const SEASON_COLUMN_KEYS = ["table", "column", "encoding", "format"];
const RESOLVED_LABEL_KEYS = ["table", "column", "encoding", "observed", "season_label"];
const CONTEXT_SCOPE_DROP_KEYS = new Set(["note", "season_lineage", "where", "where_truncated", "where_chars", "having", "having_truncated", "having_chars", "limit_sql", "limit_sql_truncated", "limit_sql_chars"]);
const CONTEXT_META_DROP_KEYS = new Set(["sql", "method", "coverage", "warehouse_sha256", "warehouse_id", "source", "dataset", "ms", "timeout_s", "result_type", "model_projection"]);
const EMPTY_REWRITE_KEYS = ["like_cast_rewrites", "season_literal_rewrites", "mmss_cast_rewrites", "on_off_column_rewrites"];
const MAX_CONSTRAINTS = 4;
const MAX_SEASON_ITEMS = 6;
const ROWS_COMPACT_TRIGGER_BYTES = 12288;
const ROWS_COMPACT_TARGET_BYTES = 10240;
const NESTED_ARRAY_ITEMS = 2;
const NESTED_OBJECT_KEYS = 24;
const LONG_STRING_CHARS = 512;
const MAX_VALUE_DEPTH = 5;
const CONTEXT_TRUNCATED = "__context_truncated";

function asObject(value: unknown): JsonObject | undefined {
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : undefined;
}

function pickCompact(value: unknown, keys: string[]): JsonObject | undefined {
    const item = asObject(value);
    if (!item)
        return undefined;
    const out: JsonObject = {};
    for (const key of keys)
        if (item[key] !== undefined)
            out[key] = item[key];
    return out;
}

function compactList(value: unknown, keys: string[], cap: number): { items: JsonObject[]; omitted: number } {
    if (!Array.isArray(value))
        return { items: [], omitted: 0 };
    const seen = new Set<string>();
    const items: JsonObject[] = [];
    let omitted = 0;
    for (const entry of value) {
        const compact = pickCompact(entry, keys);
        if (!compact)
            continue;
        const fingerprint = JSON.stringify(compact);
        if (seen.has(fingerprint))
            continue;
        seen.add(fingerprint);
        if (items.length < cap)
            items.push(compact);
        else
            omitted += 1;
    }
    return { items, omitted };
}

function serializedSize(value: unknown): number {
    try {
        return JSON.stringify(value)?.length ?? 2;
    }
    catch {
        return 0;
    }
}

type RowCompactState = { used: number; truncated: boolean };

function compactContextValue(value: unknown, depth: number, state: RowCompactState, targetBytes = ROWS_COMPACT_TARGET_BYTES): unknown {
    if (typeof value === "string" && value.length > LONG_STRING_CHARS) {
        state.truncated = true;
        return `${value.slice(0, LONG_STRING_CHARS)}…[+${value.length - LONG_STRING_CHARS} chars]`;
    }
    if (Array.isArray(value)) {
        if (depth >= MAX_VALUE_DEPTH) {
            state.truncated = true;
            return { [CONTEXT_TRUNCATED]: { kind: "array_depth" } };
        }
        const out: unknown[] = [];
        let omitted = 0;
        for (let index = 0; index < value.length; index += 1) {
            if (index >= NESTED_ARRAY_ITEMS || state.used >= targetBytes - 160) {
                omitted = value.length - index;
                break;
            }
            const compact = compactContextValue(value[index], depth + 1, state, targetBytes);
            const size = serializedSize(compact) + 1;
            if (state.used + size > targetBytes - 160 && out.length > 0) {
                omitted = value.length - index;
                break;
            }
            state.used += size;
            out.push(compact);
        }
        if (omitted > 0) {
            state.truncated = true;
            const marker = { [CONTEXT_TRUNCATED]: { kind: "array_items", omitted } };
            state.used += serializedSize(marker);
            out.push(marker);
        }
        return out;
    }
    const object = asObject(value);
    if (object) {
        if (depth >= MAX_VALUE_DEPTH) {
            state.truncated = true;
            return { [CONTEXT_TRUNCATED]: { kind: "object_depth" } };
        }
        const entries = Object.entries(object);
        const scalarEntries = entries.filter(([, item]) => item === null || (typeof item !== "object" && typeof item !== "undefined"));
        const complexEntries = entries.filter(([, item]) => item !== null && (typeof item === "object" || typeof item === "undefined"));
        const orderedEntries = [...scalarEntries, ...complexEntries];
        const out: JsonObject = {};
        let omitted = 0;
        for (let index = 0; index < orderedEntries.length; index += 1) {
            if (index >= NESTED_OBJECT_KEYS || state.used >= targetBytes - 160) {
                omitted = orderedEntries.length - index;
                break;
            }
            const entry = orderedEntries[index];
            if (!entry)
                break;
            const [key, item] = entry;
            const compact = compactContextValue(item, depth + 1, state, targetBytes);
            const size = serializedSize(compact) + key.length + 4;
            if (state.used + size > targetBytes - 160 && Object.keys(out).length > 0) {
                omitted = entries.length - index;
                break;
            }
            state.used += size;
            out[key] = compact;
        }
        if (omitted > 0) {
            state.truncated = true;
            out[CONTEXT_TRUNCATED] = { kind: "object_keys", omitted };
            state.used += serializedSize(out[CONTEXT_TRUNCATED]);
        }
        return out;
    }
    return value;
}

function compactContextRows(value: unknown, force = false, targetBytes = ROWS_COMPACT_TARGET_BYTES): unknown[] | undefined {
    if (!Array.isArray(value) || value.length === 0 || !value.every(row => asObject(row) !== undefined))
        return undefined;
    if (!force && !value.some(row => serializedSize(row) > ROWS_COMPACT_TRIGGER_BYTES))
        return undefined;
    const state: RowCompactState = { used: value.length * 2, truncated: false };
    const out: unknown[] = [];
    let omittedRows = 0;
    for (let index = 0; index < value.length; index += 1) {
        if (state.used >= targetBytes - 160) {
            omittedRows = value.length - index;
            break;
        }
        out.push(compactContextValue(value[index], 0, state, targetBytes));
    }
    if (omittedRows > 0) {
        state.truncated = true;
        out.push({ [CONTEXT_TRUNCATED]: { kind: "rows", omitted: omittedRows } });
    }
    return state.truncated ? out : undefined;
}

function compactResolvedLabels(value: unknown): { items: JsonObject[]; omitted: number } {
    if (!Array.isArray(value))
        return { items: [], omitted: 0 };
    const grouped = new Map<string, JsonObject[]>();
    for (const entry of value) {
        const compact = pickCompact(entry, RESOLVED_LABEL_KEYS);
        if (!compact)
            continue;
        const key = `${String(compact.table ?? "")}|${String(compact.column ?? "")}`;
        const items = grouped.get(key) ?? [];
        if (String(compact.observed) === String(compact.season_label))
            continue;
        if (items.length < 2)
            items.push(compact);
        grouped.set(key, items);
    }
    const selected: JsonObject[] = [];
    let omitted = Array.isArray(value) ? value.length - [...grouped.values()].reduce((total, items) => total + items.length, 0) : 0;
    for (const items of grouped.values()) {
        for (const item of items) {
            if (selected.length < MAX_SEASON_ITEMS)
                selected.push(item);
            else
                omitted += 1;
        }
    }
    return { items: selected, omitted };
}

function compactAmbiguities(value: unknown): JsonObject[] {
    if (!Array.isArray(value))
        return [];
    const out: JsonObject[] = [];
    for (const entry of value.slice(0, MAX_SEASON_ITEMS)) {
        const item = asObject(entry);
        if (!item)
            continue;
        const compact: JsonObject = {};
        if (item.column !== undefined)
            compact.column = item.column;
        const tables = item.candidate_tables;
        if (Array.isArray(tables) && tables.length > 1)
            compact.candidate_tables = tables.slice(0, 3);
        if (item.reason !== undefined)
            compact.reason = item.reason;
        out.push(compact);
    }
    return out;
}

function compactScope(value: unknown): unknown {
    const scope = asObject(value);
    if (!scope)
        return value;
    const out: JsonObject = {};
    for (const [key, item] of Object.entries(scope)) {
        if (CONTEXT_SCOPE_DROP_KEYS.has(key))
            continue;
        if (key === "season_constraints") {
            if (!asObject(scope.uniform_season)) {
                const compact = compactList(item, CONSTRAINT_KEYS, MAX_CONSTRAINTS);
                if (compact.items.length > 0)
                    out[key] = compact.items;
                if (compact.omitted > 0)
                    out.season_constraints_omitted = compact.omitted;
            }
            continue;
        }
        out[key] = item;
    }
    return out;
}

function compactSeasonSemantics(value: unknown): unknown {
    const semantics = asObject(value);
    if (!semantics)
        return value;
    const resolved = compactResolvedLabels(semantics.resolved_labels);
    const ambiguities = compactAmbiguities(semantics.ambiguities);
    const contradictions = Array.isArray(semantics.contradictions) ? semantics.contradictions.slice(0, MAX_SEASON_ITEMS) : [];
    const columns = compactList(semantics.season_columns, SEASON_COLUMN_KEYS, MAX_SEASON_ITEMS);
    if (columns.items.length === 0 && resolved.items.length === 0 && ambiguities.length === 0 && contradictions.length === 0)
        return undefined;
    const out: JsonObject = {};
    const certifiedColumns = columns.items.filter(item => typeof item.encoding === "string" && item.encoding && !(item.encoding === "canonical_label" && String(item.column ?? "").toLowerCase() === "_season"));
    if (certifiedColumns.length > 0)
        out.season_columns = certifiedColumns;
    if (resolved.items.length > 0)
        out.resolved_labels = resolved.items;
    if (ambiguities.length > 0)
        out.ambiguities = ambiguities;
    if (contradictions.length > 0)
        out.contradictions = contradictions;
    if (Object.keys(out).length === 0)
        return undefined;
    const omitted = columns.omitted + resolved.omitted + Math.max(0, (Array.isArray(semantics.ambiguities) ? semantics.ambiguities.length : 0) - ambiguities.length);
    if (omitted > 0)
        out.omitted = omitted;
    return out;
}

function compactProfile(value: unknown): unknown {
    const profile = asObject(value);
    if (!profile)
        return value;
    const out: JsonObject = {};
    if (profile.returned_rows !== undefined)
        out.returned_rows = profile.returned_rows;
    if (profile.scope !== undefined)
        out.scope = profile.scope;
    const columns = asObject(profile.columns);
    if (columns) {
        const partial: JsonObject = {};
        const total = typeof profile.returned_rows === "number" ? profile.returned_rows : undefined;
        let omitted = 0;
        for (const [name, item] of Object.entries(columns)) {
            const detail = asObject(item);
            if (total !== undefined && detail?.non_null === total)
                continue;
            if (Object.keys(partial).length < 8)
                partial[name] = item;
            else
                omitted += 1;
        }
        if (Object.keys(partial).length > 0)
            out.partial_columns = partial;
        if (omitted > 0)
            out.partial_columns_omitted = omitted;
    }
    return out;
}


function compactDeclaredSemantics(value: unknown): unknown {
    const declared = asObject(value);
    if (!declared)
        return value;
    const out: JsonObject = {};
    let omitted = 0;
    for (const [key, item] of Object.entries(declared)) {
        const detail = asObject(item);
        if (detail?.unit === "season" && String(detail.column ?? key).toLowerCase() === "_season") {
            omitted += 1;
            continue;
        }
        if (Object.keys(out).length < MAX_SEASON_ITEMS)
            out[key] = item;
        else
            omitted += 1;
    }
    if (Object.keys(out).length === 0)
        return undefined;
    if (omitted > 0)
        out.omitted = omitted;
    return out;
}

const RUN_PYTHON_ROWS_TARGET_BYTES = 6144;
const RUN_PYTHON_STDOUT_HEAD_CHARS = 2560;
const RUN_PYTHON_STDOUT_TAIL_CHARS = 1024;
const RUN_PYTHON_WORKSPACE_FILE_LIMIT = 20;

function sameJsonValue(left: unknown, right: unknown): boolean {
    try {
        return JSON.stringify(left) === JSON.stringify(right);
    }
    catch {
        return false;
    }
}

function compactRunPythonStdout(value: unknown): unknown {
    if (typeof value !== "string")
        return value;
    const cap = RUN_PYTHON_STDOUT_HEAD_CHARS + RUN_PYTHON_STDOUT_TAIL_CHARS;
    if (value.length <= cap)
        return value;
    const omitted = value.length - cap;
    return `${value.slice(0, RUN_PYTHON_STDOUT_HEAD_CHARS)}\n…[+${omitted} chars]…\n${value.slice(-RUN_PYTHON_STDOUT_TAIL_CHARS)}`;
}

function compactWorkspaceFileList(value: unknown): { files: unknown; omitted: number } {
    if (!Array.isArray(value) || value.length <= RUN_PYTHON_WORKSPACE_FILE_LIMIT)
        return { files: value, omitted: 0 };
    return { files: value.slice(0, RUN_PYTHON_WORKSPACE_FILE_LIMIT), omitted: value.length - RUN_PYTHON_WORKSPACE_FILE_LIMIT };
}

export function compactRunPythonDomain(domain: JsonObject): JsonObject {
    let slim: JsonObject;
    try {
        slim = JSON.parse(JSON.stringify(domain)) as JsonObject;
    }
    catch {
        return { ...domain };
    }
    const rows = Array.isArray(slim.rows) ? slim.rows : undefined;
    const firstRow = asObject(rows?.[0]);
    if (firstRow && typeof slim.stdout === "string" && firstRow.printed === slim.stdout)
        delete firstRow.printed;
    if (firstRow && firstRow.workspace_files !== undefined && sameJsonValue(firstRow.workspace_files, slim.workspace_files))
        delete firstRow.workspace_files;
    const meta = asObject(slim.meta);
    if (meta && meta.workspace_files !== undefined && sameJsonValue(meta.workspace_files, slim.workspace_files))
        delete meta.workspace_files;
    slim.stdout = compactRunPythonStdout(slim.stdout);
    const workspace = compactWorkspaceFileList(slim.workspace_files);
    if (workspace.omitted > 0) {
        slim.workspace_files = workspace.files;
        slim.workspace_files_omitted = workspace.omitted;
    }
    if (rows && serializedSize(rows) > RUN_PYTHON_ROWS_TARGET_BYTES) {
        const compactRows = compactContextRows(rows, true, RUN_PYTHON_ROWS_TARGET_BYTES);
        if (compactRows)
            slim.rows = compactRows;
    }
    return slim;
}

export function compactSqlExecDomain(domain: JsonObject): JsonObject {
    const meta = asObject(domain.meta);
    if (!meta)
        return { ...domain };
    const slimMeta: JsonObject = {};
    for (const [key, value] of Object.entries(meta)) {
        if (CONTEXT_META_DROP_KEYS.has(key))
            continue;
        if (EMPTY_REWRITE_KEYS.includes(key) && Array.isArray(value) && value.length === 0)
            continue;
        if (key === "scope")
            slimMeta[key] = compactScope(value);
        else if (key === "profile")
            slimMeta[key] = compactProfile(value);
        else if (key === "row_cap" && meta.capped !== true && meta.bytes_capped !== true)
            continue;
        else if ((key === "capped" || key === "bytes_capped" || key === "empty_observation") && value === false)
            continue;
        else if (key === "completeness" && value === "complete")
            continue;
        else
            slimMeta[key] = value;
    }
    const slim: JsonObject = { ...domain, meta: slimMeta };
    delete slim.sql;
    const compactRows = compactContextRows(domain.rows);
    if (compactRows)
        slim.rows = compactRows;
    if (Array.isArray(domain.rows) && domain.rows.length > 0 && domain.rows.every(row => asObject(row) !== undefined) && !compactRows)
        delete slim.columns;
    const declared = asObject(domain.declared_column_semantics);
    const semantics = compactSeasonSemantics(domain.season_semantics);
    const semanticsObject = asObject(semantics);
    if (semanticsObject && declared) {
        const declaredKeys = new Set(Object.values(declared).map(item => {
            const detail = asObject(item);
            return `${String(detail?.table ?? "")}|${String(detail?.column ?? "")}`;
        }));
        if (Array.isArray(semanticsObject.season_columns)) {
            const columns = semanticsObject.season_columns.filter(item => {
                const detail = asObject(item);
                return !declaredKeys.has(`${String(detail?.table ?? "")}|${String(detail?.column ?? "")}`);
            });
            if (columns.length > 0)
                semanticsObject.season_columns = columns;
            else
                delete semanticsObject.season_columns;
        }
        if (Object.keys(semanticsObject).length === 0)
            delete slim.season_semantics;
        else
            slim.season_semantics = semanticsObject;
    } else if (semantics === undefined)
        delete slim.season_semantics;
    else
        slim.season_semantics = semantics;
    const compactDeclared = compactDeclaredSemantics(domain.declared_column_semantics);
    if (compactDeclared === undefined)
        delete slim.declared_column_semantics;
    else if (compactDeclared !== domain.declared_column_semantics)
        slim.declared_column_semantics = compactDeclared;
    return slim;
}
