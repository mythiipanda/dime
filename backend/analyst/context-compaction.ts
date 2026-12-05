import type { Message } from "@earendil-works/pi-ai";

export interface CompactionOptions {
    keepRecentResults?: number;
    minChars?: number;
    headChars?: number;
    resolveRef?: (message: Message) => string | undefined;
    citedRefs?: () => ReadonlySet<string>;
}

export interface CompactionMeta {
    ref?: string;
    rowCount?: number;
    columns?: string[];
    keyFigures?: Record<string, string | number | boolean>;
}

const NEVER_COMPACT_TOOLS = new Set([
    "load_skill",
    "warehouse_schema",
    "submit_answer",
    "verify_answer_numbers",
    "run_status",
    "update_plan",
]);

const REF_RE = /"ref"\s*:\s*"([^"]{1,120})"/;
const ROW_COUNT_RE = /"row_count"\s*:\s*(\d+)/;
const MAX_COLUMNS = 12;
const MAX_KEY_FIGURES = 6;

function textOf(message: { content?: unknown }): string {
    const content = Array.isArray(message.content) ? message.content : [];
    return content
        .map((block) => (block && typeof block === "object" && (block as { type?: string }).type === "text"
            ? String((block as { text?: string }).text ?? "")
            : ""))
        .join("");
}

function hasImage(message: { content?: unknown }): boolean {
    const content = Array.isArray(message.content) ? message.content : [];
    return content.some((block) => block && typeof block === "object" && (block as { type?: string }).type === "image");
}

function asObject(value: unknown): Record<string, unknown> | undefined {
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function scalarKeyFigures(source: Record<string, unknown>): Record<string, string | number | boolean> | undefined {
    const out: Record<string, string | number | boolean> = {};
    for (const [key, value] of Object.entries(source)) {
        if (Object.keys(out).length >= MAX_KEY_FIGURES)
            break;
        if (typeof value === "string" && value.length <= 60)
            out[key] = value;
        else if (typeof value === "number" && Number.isFinite(value))
            out[key] = value;
        else if (typeof value === "boolean")
            out[key] = value;
    }
    return Object.keys(out).length ? out : undefined;
}

function metaFromParsed(parsed: Record<string, unknown>): CompactionMeta {
    const meta: CompactionMeta = {};
    if (typeof parsed.ref === "string" && parsed.ref)
        meta.ref = parsed.ref;
    if (typeof parsed.row_count === "number" && Number.isFinite(parsed.row_count))
        meta.rowCount = parsed.row_count;
    const rows = Array.isArray(parsed.rows) ? parsed.rows : undefined;
    if (meta.rowCount === undefined && rows)
        meta.rowCount = rows.length;
    const firstRow = rows?.map(asObject).find(row => row !== undefined);
    if (firstRow)
        meta.columns = Object.keys(firstRow).slice(0, MAX_COLUMNS);
    else if (Array.isArray(parsed.columns))
        meta.columns = parsed.columns.map(col => typeof col === "string" ? col : String(asObject(col)?.key ?? asObject(col)?.label ?? "")).filter(col => col.length > 0).slice(0, MAX_COLUMNS);
    const fields = asObject(parsed.fields);
    if (fields)
        meta.keyFigures = scalarKeyFigures(fields);
    if (!meta.keyFigures && firstRow)
        meta.keyFigures = scalarKeyFigures(firstRow);
    return meta;
}

export function extractCompactionMeta(text: string): CompactionMeta {
    let parsed: Record<string, unknown> | undefined;
    try {
        parsed = asObject(JSON.parse(text));
    }
    catch {
        parsed = undefined;
    }
    const meta: CompactionMeta = parsed ? metaFromParsed(parsed) : {};
    if (!meta.ref) {
        const match = text.match(REF_RE);
        if (match)
            meta.ref = match[1];
    }
    if (meta.rowCount === undefined) {
        const match = text.match(ROW_COUNT_RE);
        if (match)
            meta.rowCount = Number(match[1]);
    }
    return meta;
}

export function compactedResultText(toolName: string, originalText: string, headChars: number, meta: CompactionMeta = {}): string {
    const head = originalText.slice(0, headChars);
    const extracted = extractCompactionMeta(originalText);
    const ref = meta.ref ?? extracted.ref;
    const rowCount = meta.rowCount ?? extracted.rowCount;
    const columns = meta.columns ?? extracted.columns;
    const keyFigures = meta.keyFigures ?? extracted.keyFigures;
    const payload: Record<string, unknown> = {
        tool: toolName,
        original_chars: originalText.length,
    };
    if (ref)
        payload.ref = ref;
    if (rowCount !== undefined)
        payload.row_count = rowCount;
    if (columns?.length)
        payload.columns = columns;
    if (keyFigures)
        payload.key_figures = keyFigures;
    payload.retrieval = ref
        ? `full rows are preserved in the source ledger — hydrate with tools.read_source({ref: "${ref}"}) inside codemode and filter there; do NOT re-issue the original ${toolName} call, the duplicate guard intercepts exact re-issues`
        : `no source ref was recorded for this result; if the figures are needed, run a narrower variant of the query rather than re-issuing the identical call`;
    return `[compacted tool result] ${JSON.stringify(payload)} head: ${head}`;
}

export function compactAgedToolResults(messages: Message[], options: CompactionOptions = {}): Message[] {
    const keepRecent = options.keepRecentResults ?? 3;
    const minChars = options.minChars ?? 1200;
    const headChars = options.headChars ?? 160;
    const cited = options.citedRefs?.();
    const resultIndexes: number[] = [];
    messages.forEach((message, index) => {
        if ((message as { role?: string }).role === "toolResult")
            resultIndexes.push(index);
    });
    const fresh = new Set(resultIndexes.slice(-keepRecent));
    let changed = false;
    const out = messages.map((message, index) => {
        if ((message as { role?: string }).role !== "toolResult")
            return message;
        if (fresh.has(index))
            return message;
        const toolName = String((message as { toolName?: string }).toolName ?? "");
        if (NEVER_COMPACT_TOOLS.has(toolName))
            return message;
        if (hasImage(message))
            return message;
        const text = textOf(message);
        if (text.length < minChars)
            return message;
        if (text.startsWith("[compacted tool result"))
            return message;
        const resolvedRef = options.resolveRef?.(message) ?? extractCompactionMeta(text).ref;
        if (resolvedRef && cited?.has(resolvedRef))
            return message;
        changed = true;
        const compacted = compactedResultText(toolName, text, headChars, resolvedRef ? { ref: resolvedRef } : {});
        const content = [{ type: "text", text: compacted }];
        return { ...message, content } as Message;
    });
    return changed ? out : messages;
}
