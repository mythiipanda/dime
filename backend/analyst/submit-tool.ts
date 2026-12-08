import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { objectValue, sourceResult, sourceRecordSchema, type SourceRecord } from "./python-tools.js";
import { resolvePlayerCard, resolveProvenance } from "./player-card.js";
import { artifactAnchorSelectorSchema, artifactSourceSelectorSchema, validateAnswerArtifact } from "./artifact-schemas.js";
import { orderScoringLeaderboardArtifact } from "./artifact-ordering.js";
import { resolveTeamCard } from "./team-card.js";
import { resolveTradeVerdict } from "./trade-verdict.js";
import { resolveCapSummary } from "./cap-summary.js";
import { assertArtifactMetricCoherence } from "./artifact-coherence.js";
import { assertArtifactSemanticEvidence } from "./artifact-evidence.js";


const anchorSelectorSchema = artifactAnchorSelectorSchema;

type AnchorSelector = Static<typeof anchorSelectorSchema>;

const answerBlockSchema = Type.Object({
    text: Type.String({ minLength: 1 }),
    anchors: Type.Optional(Type.Array(anchorSelectorSchema))
}, { additionalProperties: false });


export const submitAnswerSchema = Type.Object({
    blocks: Type.Array(answerBlockSchema, { minItems: 1 }),
    artifacts: Type.Optional(Type.Array(Type.Record(Type.String(), Type.Unknown()))),
    omitted: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
    followups: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { maxItems: 4 }))
}, { additionalProperties: false });

export const storedAnswerSubmissionSchema = Type.Object({
    ...submitAnswerSchema.properties,
    host_notes: Type.Optional(Type.Array(Type.String()))
}, { additionalProperties: false });

export type AnswerSubmission = Static<typeof submitAnswerSchema> & { host_notes?: string[] };

const submitAnswerInputSchema = Type.Object({
    blocks: Type.Array(Type.Union([answerBlockSchema, Type.String({ minLength: 1 })]), { minItems: 1 }),
    artifacts: Type.Optional(Type.Array(Type.Record(Type.String(), Type.Unknown()))),
    omitted: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
    followups: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { maxItems: 4 }))
}, { additionalProperties: false });

function normalizedValidationSourceRecord(record: SourceRecord): SourceRecord {
    const structured = objectValue(record.response.structuredContent);
    if (!structured || Array.isArray(structured.rows))
        return record;
    const nested = objectValue(structured.result);
    if (!nested || !Array.isArray(nested.rows))
        return record;
    const keys = Object.keys(structured);
    const minimalWrapper = keys.length === 1 && keys[0] === "result";
    const sourceResultWrapper = structured.ref === record.ref && structured.tool === record.tool && structured.result !== undefined;
    if (!minimalWrapper && !sourceResultWrapper)
        return record;
    return { ...record, response: { ...record.response, structuredContent: nested } };
}

function validateAnchor(
    anchor: AnchorSelector,
    getSource: (ref: string) => SourceRecord | undefined,
    availableRefs?: readonly string[]
) {
    const stored = getSource(anchor.ref);
    const record = stored ? normalizedValidationSourceRecord(stored) : undefined;
    if (!record) {
        const refHint = availableRefs && availableRefs.length > 0
            ? `. Available refs: [${availableRefs.slice(0, 20).join(", ")}]`
            : "";
        throw new Error(`Unknown source ref: ${anchor.ref}${refHint}`);
    }
    const res = sourceResult(record);
    if (res.isError)
        throw new Error(`Source ref is an error result: ${anchor.ref}`);
    const data = objectValue(res.structuredContent.result);
    if (!data)
        throw new Error(`Source ref has no object data: ${anchor.ref}`);
    const rows = Array.isArray(data.rows) ? data.rows : undefined;
    if (!rows)
        throw new Error(`Source ref has no rows array: ${anchor.ref}`);
    if (anchor.row >= rows.length)
        throw new Error(`Anchor row index ${anchor.row} out of bounds (length: ${rows.length}) for ref: ${anchor.ref}`);
    const rowData = objectValue(rows[anchor.row]);
    if (!rowData)
        throw new Error(`Anchor row ${anchor.row} is not an object for ref: ${anchor.ref}`);
    for (const col of anchor.columns) {
        if (!Object.hasOwn(rowData, col)) {
            const availableColumns = Object.keys(rowData).slice(0, 30).join(", ");
            throw new Error(`Column '${col}' does not exist on row ${anchor.row} for ref: ${anchor.ref}. Available columns: [${availableColumns}]. Fix the column name or omit anchors for derived values.`);
        }
    }
}

type ArtifactSourceSelector = Static<typeof artifactSourceSelectorSchema>;

function validateArtifactSource(
    selector: ArtifactSourceSelector,
    getSource: (ref: string) => SourceRecord | undefined,
    availableRefs?: readonly string[]
): { record: SourceRecord; data: Record<string, unknown>; selector: ArtifactSourceSelector } {
    const stored = getSource(selector.ref);
    const record = stored ? normalizedValidationSourceRecord(stored) : undefined;
    if (!record) {
        const refHint = availableRefs && availableRefs.length > 0
            ? `. Available refs: [${availableRefs.slice(0, 20).join(", ")}]`
            : "";
        throw new Error(`Unknown artifact source ref: ${selector.ref}${refHint}`);
    }
    const res = sourceResult(record);
    if (res.isError)
        throw new Error(`Artifact source ref is an error result: ${selector.ref}`);
    const data = objectValue(res.structuredContent.result);
    if (!data)
        throw new Error(`Artifact source ref has no object data: ${selector.ref}`);
    const rows = Array.isArray(data.rows) ? data.rows : undefined;
    if (!rows)
        throw new Error(`Artifact source ref has no rows array: ${selector.ref}`);
    const checkColumns = (rowData: Record<string, unknown>, rowIndex: number) => {
        if (!selector.columns)
            return;
        for (const col of selector.columns) {
            if (!Object.hasOwn(rowData, col)) {
                const availableColumns = Object.keys(rowData).slice(0, 30).join(", ");
                throw new Error(`Artifact source column '${col}' does not exist on row ${rowIndex} for ref: ${selector.ref}. Available columns: [${availableColumns}].`);
            }
        }
    };
    if (selector.rows) {
        for (const rowIndex of selector.rows) {
            if (rowIndex >= rows.length)
                throw new Error(`Artifact source row index ${rowIndex} out of bounds (length: ${rows.length}) for ref: ${selector.ref}`);
            const rowData = objectValue(rows[rowIndex]);
            if (!rowData)
                throw new Error(`Artifact source row ${rowIndex} is not an object for ref: ${selector.ref}`);
            checkColumns(rowData, rowIndex);
        }
    }
    else if (selector.columns) {
        const rowData = objectValue(rows[0]);
        if (!rowData)
            throw new Error(`Artifact source columns require at least one row on ref: ${selector.ref}`);
        checkColumns(rowData, 0);
    }
    return { record, data, selector };
}

function mergeSourcesProvenance(entries: { record: SourceRecord; data: Record<string, unknown> }[]): Record<string, unknown> {
    const provs = entries.map(entry => resolveProvenance(entry.record, entry.data) as Record<string, unknown>);
    const tools = [...new Set(entries.map(entry => entry.record.tool))];
    const merged: Record<string, unknown> = { origin: "undeclared" };
    if (tools.length > 0)
        merged.capability = tools.join(" + ");
    const origins = new Set(provs.map(prov => prov.origin).filter(value => value !== undefined));
    if (origins.size === 1)
        merged.origin = [...origins][0];
    else if (origins.size > 1)
        merged.origin = "mixed";
    const warehouseIds = new Set(provs.map(prov => prov.warehouse_id).filter(value => value !== undefined));
    if (warehouseIds.size === 1)
        merged.warehouse_id = [...warehouseIds][0];
    else if (warehouseIds.size > 1)
        merged.warehouse_id = "multiple warehouse revisions";
    const liveSources = [...new Set(provs.flatMap(prov => Array.isArray(prov.live_sources) ? prov.live_sources as string[] : []))];
    if (liveSources.length > 0)
        merged.live_sources = liveSources;
    const mergedLabels: Record<string, string> = { dataset: "multiple datasets", season: "multiple seasons", as_of: "multiple snapshots" };
    for (const key of ["dataset", "season", "as_of"]) {
        const values = [...new Set(provs.map(prov => prov[key]).filter(value => value !== undefined))];
        if (provs.every(prov => prov[key] !== undefined) && values.length === 1)
            merged[key] = values[0];
        else if (values.length > 1)
            merged[key] = mergedLabels[key];
        else if (values.length === 1)
            merged[key] = key === "season" ? "season partly declared" : key === "as_of" ? "snapshot partly declared" : "dataset partly declared";
    }
    if (provs.length === 1 && typeof provs[0].sql === "string")
        merged.sql = provs[0].sql;
    if (provs.length > 1)
        merged.evidence = provs.map((provenance, index) => ({ label: `Source ${index + 1}`, provenance }));
    return merged;
}

function attachArtifactProvenance(
    artifact: Record<string, unknown>,
    getSource: (ref: string) => SourceRecord | undefined,
    availableRefs?: readonly string[],
    fallbackRefs?: readonly string[],
    artifactIndex = 0
): Record<string, unknown> {
    if (artifact.sources === undefined) {
        if (!fallbackRefs || fallbackRefs.length === 0)
            return artifact;
        const uniqueRefs = [...new Set(fallbackRefs)];
        const entries = uniqueRefs.flatMap(ref => {
            const stored = getSource(ref);
            const record = stored ? normalizedValidationSourceRecord(stored) : undefined;
            if (!record || (availableRefs && !availableRefs.includes(ref)))
                return [];
            const res = sourceResult(record);
            if (res.isError)
                return [];
            const data = objectValue(res.structuredContent.result);
            if (!data)
                return [];
            return [{ record, data }];
        });
        if (entries.length === 0)
            return artifact;
        assertArtifactSemanticEvidence(artifact, artifactIndex, entries);
        return { ...artifact, provenance: mergeSourcesProvenance(entries) };
    }
    if (!Value.Check(Type.Array(artifactSourceSelectorSchema, { minItems: 1 }), artifact.sources))
        throw new Error("Invalid artifact sources: each entry needs a ref with optional rows and columns arrays");
    const entries = (artifact.sources as ArtifactSourceSelector[]).map(selector => validateArtifactSource(selector, getSource, availableRefs));
    assertArtifactSemanticEvidence(artifact, artifactIndex, entries);
    return { ...artifact, provenance: mergeSourcesProvenance(entries) };
}

function validateMemoArtifact(
    artifact: Record<string, unknown>,
    index: number,
    getSource: (ref: string) => SourceRecord | undefined,
    availableRefs?: readonly string[],
    fallbackRefs?: readonly string[]
): Record<string, unknown> {
    const validated = validateAnswerArtifact(artifact, index);
    for (const section of validated.sections as unknown[]) {
        const anchors = objectValue(section)?.anchors;
        if (Array.isArray(anchors)) {
            for (const anchor of anchors)
                validateAnchor(anchor as AnchorSelector, getSource, availableRefs);
        }
    }
    return attachArtifactProvenance(validated, getSource, availableRefs, fallbackRefs, index);
}

const KNOWN_ARTIFACT_KINDS: readonly string[] = ["table", "compare", "chart", "shot_chart", "scatter", "timeline", "player_card", "team_card", "memo", "trade_verdict", "cap_summary"];

const MARKDOWN_TABLE_ROW_RE = /^\s*\|.*\|\s*$/;
const MARKDOWN_TABLE_NULL_CELLS = new Set(["", "-", "—", "–", "n/a", "null"]);
const PROMOTED_TABLE_LIMIT = 3;
const PROMOTED_ROW_LIMIT = 100;

function splitMarkdownRow(line: string): string[] {
    return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(cell => cell.trim());
}

function isMarkdownSeparator(line: string): boolean {
    const cells = splitMarkdownRow(line);
    return cells.length > 0 && cells.every(cell => /^:?-+:?$/.test(cell));
}

export function stripMarkdownTables(text: string): string {
    const lines = text.split("\n");
    const out: string[] = [];
    let i = 0;
    while (i < lines.length) {
        if (MARKDOWN_TABLE_ROW_RE.test(lines[i]) && i + 1 < lines.length && isMarkdownSeparator(lines[i + 1])) {
            i += 2;
            while (i < lines.length && MARKDOWN_TABLE_ROW_RE.test(lines[i]) && !isMarkdownSeparator(lines[i]))
                i += 1;
            while (out.length > 0 && out[out.length - 1].trim() === "")
                out.pop();
            if (out.length > 0 && /^\s{0,3}#{1,6}\s/.test(out[out.length - 1]))
                out.pop();
            while (out.length > 0 && out[out.length - 1].trim() === "")
                out.pop();
            while (i < lines.length && lines[i].trim() === "")
                i += 1;
            continue;
        }
        out.push(lines[i]);
        i += 1;
    }
    return out.join("\n").replace(/\n{3,}/g, "\n\n");
}

function markdownCellValue(raw: string): string | number | null {
    const cleaned = raw.replace(/\*\*|__|`/g, "").trim();
    if (MARKDOWN_TABLE_NULL_CELLS.has(cleaned.toLowerCase()))
        return null;
    const numeric = cleaned.replace(/,/g, "").replace(/^\$/, "").replace(/%$/, "");
    if (/^-?\d+(?:\.\d+)?$/.test(numeric))
        return Number(numeric);
    return cleaned;
}

function markdownColumnKey(label: string, used: Set<string>): string {
    const base = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "col";
    let key = base;
    let suffix = 2;
    while (used.has(key)) {
        key = `${base}_${suffix}`;
        suffix += 1;
    }
    used.add(key);
    return key;
}

function markdownTableTitle(lines: string[], tableStart: number): string {
    for (let i = tableStart - 1; i >= 0; i -= 1) {
        const line = lines[i].trim();
        if (!line)
            continue;
        if (MARKDOWN_TABLE_ROW_RE.test(line))
            break;
        const cleaned = line.replace(/^[#>\s*-]+/, "").replace(/\*\*/g, "").trim();
        return cleaned.length > 0 && cleaned.length <= 80 ? cleaned : "Table";
    }
    return "Table";
}

function markdownTableArtifacts(text: string): Record<string, unknown>[] {
    const lines = text.split("\n");
    const artifacts: Record<string, unknown>[] = [];
    let i = 0;
    while (i < lines.length - 1 && artifacts.length < PROMOTED_TABLE_LIMIT) {
        if (!(MARKDOWN_TABLE_ROW_RE.test(lines[i]) && isMarkdownSeparator(lines[i + 1]))) {
            i += 1;
            continue;
        }
        const start = i;
        const headers = splitMarkdownRow(lines[i]);
        const rawRows: string[][] = [];
        i += 2;
        while (i < lines.length && MARKDOWN_TABLE_ROW_RE.test(lines[i]) && !isMarkdownSeparator(lines[i])) {
            const cells = splitMarkdownRow(lines[i]);
            if (cells.length === headers.length)
                rawRows.push(cells);
            i += 1;
        }
        if (headers.length < 2 || rawRows.length === 0)
            continue;
        const used = new Set<string>();
        const columns = headers.map(header => {
            const key = markdownColumnKey(header, used);
            const label = header.replace(/\*\*/g, "").trim() || key;
            return { key, label };
        });
        const numeric = columns.map((_, index) => rawRows.some(cells => typeof markdownCellValue(cells[index]) === "number")
            && rawRows.every(cells => {
                const value = markdownCellValue(cells[index]);
                return value === null || typeof value === "number";
            }));
        artifacts.push({
            kind: "table",
            title: markdownTableTitle(lines, start),
            columns: columns.map((column, index) => ({ ...column, numeric: numeric[index] })),
            rows: rawRows.slice(0, PROMOTED_ROW_LIMIT).map(cells =>
                Object.fromEntries(columns.map((column, index) => [column.key, markdownCellValue(cells[index])])))
        });
    }
    return artifacts;
}

export function artifactRejectionReason(artifact: Record<string, unknown>): string | null {
    const kind = typeof artifact.kind === "string" ? artifact.kind : "";
    if (!KNOWN_ARTIFACT_KINDS.includes(kind))
        return kind ? `unknown artifact kind "${kind}"` : "artifact has no kind";
    switch (kind) {
        case "table":
            return !Array.isArray(artifact.rows) ? `"table" artifact has no columns or rows` : null;
        case "compare":
            return !Array.isArray(artifact.rows) ? `"compare" artifact has no rows` : null;
        case "chart":
            return !Array.isArray(artifact.series) ? `"chart" artifact has no series` : null;
        case "scatter":
            return !Array.isArray(artifact.points) ? `"scatter" artifact has no points` : null;
        case "timeline":
            return !Array.isArray(artifact.events) ? `"timeline" artifact has no events` : null;
        case "shot_chart":
            return !Array.isArray(artifact.zones) ? `"shot_chart" artifact has no zones` : null;
        case "memo": {
            const sections = Array.isArray(artifact.sections) ? artifact.sections : [];
            const hasUsableSection = sections.some(section => {
                const entry = objectValue(section);
                return entry && typeof entry.heading === "string" && entry.heading !== "" && typeof entry.body === "string" && entry.body !== "";
            });
            if (!hasUsableSection)
                return `"memo" artifact has no sections with heading and body`;
            try {
                validateAnswerArtifact(artifact, 0);
                return null;
            }
            catch (error) {
                return error instanceof Error ? error.message.replace(/^Invalid memo artifact at artifacts\[0\]: /, "invalid memo artifact: ") : "invalid memo artifact";
            }
        }
        default:
            return null;
    }
}

export function extractNarratedSubmissionPayload(text: string): unknown | undefined {
    const candidates: string[] = [];
    for (const match of text.matchAll(/```(?:json)?\s*\n?([\s\S]*?)```/g))
        candidates.push(match[1].trim());
    const arrayStart = text.search(/\[\s*\[?\s*\{\s*"text"\s*:/);
    if (arrayStart !== -1) {
        const malformed = text.slice(arrayStart).trim();
        if (/^\[\s*\{/.test(malformed) && /,\s*"artifacts"\s*:/.test(malformed))
            candidates.unshift(`{"blocks":${malformed}${malformed.endsWith("}") ? "" : "}"}`);
        else if (malformed.endsWith("]"))
            candidates.unshift(`{"blocks":${malformed}}`);
    }
    const brace = text.indexOf("{");
    if (brace !== -1)
        candidates.push(text.slice(brace));
    for (const candidate of candidates) {
        for (const attempt of [candidate, candidate.slice(0, candidate.lastIndexOf("}") + 1)]) {
            if (!attempt)
                continue;
            try {
                const normalized = normalizeNarratedPayload(JSON.parse(attempt));
                if (normalized !== undefined)
                    return normalized;
            }
            catch {
            }
        }
    }
    return undefined;
}

function normalizeNarratedPayload(input: unknown): unknown | undefined {
    let parsed: unknown = input;
    while (Array.isArray(parsed) && parsed.length === 1)
        parsed = parsed[0];
    const obj = objectValue(parsed);
    if (obj && Array.isArray(obj.blocks)) {
        let blocks: unknown = obj.blocks;
        while (Array.isArray(blocks) && blocks.length === 1 && Array.isArray(blocks[0]))
            blocks = blocks[0];
        if (Array.isArray(blocks) && blocks.length > 0 && blocks.every(block => typeof objectValue(block)?.text === "string"))
            return { ...obj, blocks };
        return undefined;
    }
    if (Array.isArray(parsed) && parsed.length > 0 && parsed.every(block => typeof objectValue(block)?.text === "string"))
        return { blocks: parsed };
    return undefined;
}

const SCAFFOLD_HEADING_START = /(?:^|\n)[ \t]*#{1,6}[ \t]*\*{0,3}\s*(?:uncovered[ \t]+sub-?questions?|omitted)\b/gi;
const SCAFFOLD_BOLD_START = /\*{2,3}(?:uncovered[ \t]+sub-?questions?|omitted)\b/gi;
const SCAFFOLD_BARE_LINE_START = /(?:^|\n)[ \t]*uncovered[ \t]+sub-?questions?\b/gi;
const SECTION_BOUNDARY = /\n[ \t]*#{1,6}[ \t]|\n[ \t]*-{3,}[ \t]*(?=\n|$)/g;

function scaffoldRanges(text: string): Array<[number, number]> {
    const ranges: Array<[number, number]> = [];
    const collect = (re: RegExp) => {
        re.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = re.exec(text))) {
            let start = match.index + (match[0].startsWith("\n") ? 1 : 0);
            const before = text.slice(0, start);
            const ruleBefore = before.match(/\n[ \t]*-{3,}[ \t]*\n+$/);
            if (ruleBefore)
                start = before.length - ruleBefore[0].length + 1;
            const lineEnd = text.indexOf("\n", start);
            const lineStop = lineEnd === -1 ? text.length : lineEnd;
            const lineStart = text.lastIndexOf("\n", start - 1) + 1;
            const linePrefix = text.slice(lineStart, start + match[0].length);
            const isBullet = /^[ \t]*[-*][ \t]/.test(linePrefix) && !/^[ \t]*#{1,6}/.test(linePrefix);
            let end: number;
            if (isBullet) {
                end = lineStop;
            } else {
                SECTION_BOUNDARY.lastIndex = start + match[0].length;
                const boundary = SECTION_BOUNDARY.exec(text);
                end = boundary ? boundary.index : text.length;
            }
            ranges.push([start, end]);
            re.lastIndex = end;
        }
    };
    collect(SCAFFOLD_HEADING_START);
    collect(SCAFFOLD_BOLD_START);
    collect(SCAFFOLD_BARE_LINE_START);
    return ranges;
}

function sentenceBoundaryChar(text: string, index: number): boolean {
    const char = text[index];
    if (char === "\n" || char === "!" || char === "?")
        return true;
    return char === "." && !(/\d/.test(text[index - 1] ?? "") && /\d/.test(text[index + 1] ?? ""));
}

function stripSentenceAt(text: string, index: number): [number, number] {
    let start = index;
    while (start > 0 && !sentenceBoundaryChar(text, start - 1))
        start -= 1;
    while (start < index && /\s/.test(text[start]))
        start += 1;
    let end = index;
    while (end < text.length && !sentenceBoundaryChar(text, end))
        end += 1;
    if (end < text.length && ".!?".includes(text[end]))
        end += 1;
    return [start, end];
}

function prefixCarriesSubstance(text: string): boolean {
    const trimmed = text.trim();
    if (/^(?:i\b|let\s+me\b|now\b|then\b|next\b)/i.test(trimmed))
        return false;
    const digit = /\b\d[\d,]*(?:\.\d+)?%?\b/.test(trimmed);
    const words = trimmed.split(/\s+/).length;
    if (digit ? (trimmed.length < 40 || words < 6) : (trimmed.length < 60 || words < 8))
        return false;
    return digit || trimmed.length >= 90;
}

const SUBSTANTIVE_CLAUSE_VERB_RE = /\b(?:is|are|was|were|has|have|had|holds?|held|allows?|allowed|leads?|led|posts?|posted|records?|recorded|shows?|showed|outpaces?|outpaced|ranks?|ranked|wins?|won|loses?|lost|scores?|scored|averages?|averaged|generates?|generated|produces?|produced|remains?|remained|sits?|sat|stands?|stood)\b/i;

function clauseCarriesSubstance(text: string): boolean {
    const trimmed = text.trim();
    if (!SUBSTANTIVE_CLAUSE_VERB_RE.test(trimmed))
        return false;
    return /\b\d[\d,]*(?:\.\d+)?%?\b/.test(trimmed) || (trimmed.length >= 40 && trimmed.split(/\s+/).length >= 6);
}

function stripMachineryAt(text: string, index: number, frameEnd?: number): [number, number] {
    const [start, end] = stripSentenceAt(text, index);
    const frameText = text.slice(index, frameEnd);
    const coverageFrame = /^\s*(?:the\s+)?(?:analysis|breakdown|review|workup|evaluation)\s+(?:covered|covers|included|includes|examined|examines|reviewed|reviews|summarized|summarizes|documented|documents)$/i.test(frameText);
    const submissionFrame = /^\s*(?:the\s+)?(?:final\s+)?(?:answer|response|submission)\s+.+\b(?:submitted|delivered|sent|filed|finalized|finalised|completed)(?:\s+successfully)?$/i.test(frameText);
    if ((coverageFrame || submissionFrame) && frameEnd !== undefined && frameEnd > start && frameEnd < end) {
        const trailing = text.slice(frameEnd, end);
        const leadLength = (trailing.match(/^\s*[:—–,]?\s*(?:(?:showing|noting|demonstrating)\s+)?/) ?? [""])[0].length;
        const contentStart = frameEnd + leadLength;
        if (clauseCarriesSubstance(text.slice(contentStart, end)))
            return [start, contentStart];
    }
    const intentFrame = /^(?:i\b|let\s+me\b)/i.test(frameText);
    if (intentFrame && frameEnd !== undefined && frameEnd > start && frameEnd < end) {
        const trailing = text.slice(frameEnd, end);
        for (const boundary of trailing.matchAll(/[:;]\s*|[—–]\s*|,\s+(?=which\b|because\b|so\b|and\b|but\b)/gi)) {
            const contentStart = frameEnd + boundary.index + boundary[0].length;
            if (clauseCarriesSubstance(text.slice(contentStart, end)))
                return [start, contentStart];
        }
    }
    const prefix = text.slice(start, index);
    let cut = -1;
    for (const match of prefix.matchAll(/[,;]\s+|[—–]\s*/g)) {
        const boundary = start + match.index;
        if (prefixCarriesSubstance(text.slice(start, boundary)))
            cut = boundary;
    }
    if (cut >= 0)
        return [cut, end];
    const subordinate = prefix.search(/\b(?:because|since|which)\b/i);
    if (subordinate > 0 && prefixCarriesSubstance(prefix.slice(0, subordinate)))
        return [start + subordinate, end];
    return [start, end];
}

const META_NARRATION_TRIGGERS = [
    /\bsubmit_answer\b/g,
    /`(?:omitted|artifacts|blocks)`/g,
    /(?:^|\s)(?:no|all)\s+(?:remaining\s+)?sub-questions?\s+(?:remain|are)\s+uncovered/gi,
    /\bi(?:\s+(?:need|want|have|must|should|will|am|can)\s+to|\s+will|'ll|(?:\s+am)?\s+going\s+to)?\s+(?:now\s+)?(?:submit|finalize|finalise|wrap\s+up)\b/gi,
    /\blet\s+me\s+(?:now\s+)?(?:submit|finalize|finalise|wrap\s+up)\b/gi,
    /(?:^|\s)(?:the\s+)?(?:final\s+)?(?:answer|response|submission)\s+(?:was|is|has(?:\s+already)?\s+been|had(?:\s+already)?\s+been)\s+(?:already\s+)?(?:successfully\s+)?(?:submitted|delivered|sent|filed|finalized|finalised|completed)(?:\s+successfully)?\b/gi,
    /\b(?:answer|response|submission)\s+submitted\s+successfully\b/gi,
    /(?:^|\s)(?:the\s+)?(?:analysis|breakdown|review|workup|evaluation)\s+(?:covered|covers|included|includes|examined|examines|reviewed|reviews|summarized|summarizes|documented|documents)\b/gi,
    /\bi(?:'ll|\s+will|\s+(?:need|want|have)\s+to|\s+(?:should|must|can)|(?:\s+am|'m)\s+going\s+to)\s+(?:first\s+|now\s+|quickly\s+|also\s+|next\s+)?(?:walk\s+through|load|pull|check|examine|gather|fetch|compile|dig\s+into|look\s+(?:at|into)|break\s+down|go\s+through|grab|start\s+(?:by|with)|verify|compare|trace|map\s+out|explore|inspect|analyze|analyse|evaluate)\b/gi,
    /\blet\s+me\s+(?:first\s+|now\s+|quickly\s+|also\s+|next\s+)?(?:walk\s+through|load|pull|check|examine|gather|fetch|compile|dig\s+into|look\s+(?:at|into)|break\s+down|go\s+through|grab|start\s+(?:by|with)|verify|compare|trace|map\s+out|explore|inspect|analyze|analyse|evaluate)\b/gi,
];

export function stripMachineryNarrationText(text: string): string {
    if (!/(uncovered[ \t]+sub-?questions?|omitted|submit_answer|`(?:artifacts|blocks)`|\bsubmit(?:ted)?\b|\bfinali[sz]e\b|\bwrap\s+up\b|\bi'll\b|\bi\s+will\b|\bi\s+(?:need|want|have)\s+to\b|\bi\s+(?:should|must|can)\s+(?=\w)|\bi(?:'m|\s+am)\s+going\s+to\b|\blet\s+me\b|\b(?:answer|response|submission|analysis|breakdown|review|workup|evaluation)\b)/i.test(text))
        return text;
    const cuts: Array<[number, number]> = scaffoldRanges(text);
    for (const trigger of META_NARRATION_TRIGGERS) {
        trigger.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = trigger.exec(text)))
            cuts.push(stripMachineryAt(text, match.index, match.index + match[0].length));
    }
    if (cuts.length === 0)
        return text;
    cuts.sort((a, b) => a[0] - b[0]);
    const merged: Array<[number, number]> = [];
    for (const [start, end] of cuts) {
        const last = merged[merged.length - 1];
        if (last && start <= last[1])
            last[1] = Math.max(last[1], end);
        else
            merged.push([start, end]);
    }
    let out = "";
    let cursor = 0;
    for (const [start, end] of merged) {
        out += text.slice(cursor, start);
        cursor = end;
    }
    out += text.slice(cursor);
    return out
        .replace(/([-*][ \t]+)\[[ xX]\][ \t]+/g, "$1")
        .replace(/[ \t]{2,}/g, " ")
        .replace(/\n[ \t]+/g, "\n")
        .replace(/(?:\n[ \t]*-{3,}[ \t]*)+$/, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

export function substantiveSubmissionBlocks(submission: AnswerSubmission): AnswerSubmission["blocks"] {
    return submission.blocks.flatMap(block => {
        const text = stripMachineryNarrationText(block.text);
        return text.trim().length > 0 ? [{ ...block, text }] : [];
    });
}

export function stripMachineryNarration<S extends AnswerSubmission>(submission: S): { submission: S; strippedBlocks: number } {
    let strippedBlocks = 0;
    const blocks = submission.blocks
        .map(block => {
            const text = stripMachineryNarrationText(block.text);
            if (text !== block.text && text.length < block.text.length)
                strippedBlocks += 1;
            return { ...block, text };
        })
        .filter(block => block.text.trim().length > 0);
    if (blocks.length === 0)
        return { submission, strippedBlocks: 0 };
    if (blocks.length === submission.blocks.length && strippedBlocks === 0)
        return { submission, strippedBlocks: 0 };
    return { submission: { ...submission, blocks }, strippedBlocks };
}

export function stripToolCallMarkup(text: string): string {
    return stripSubmissionPayloadJson(text
        .replace(/<function_calls>[\s\S]*?<\/function_calls>/g, "")
        .replace(/<invoke\b[^>]*>[\s\S]*?<\/invoke>/g, "")
        .replace(/<invoke\b[^>]*\/?>/g, "")
        .replace(/<\/?function_calls>/g, ""))
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

export function stripSubmissionPayloadJson(text: string): string {
    let out = text;
    for (;;) {
        const start = out.search(/\[\s*\[?\s*\{\s*"text"\s*:|\{\s*"blocks"\s*:/);
        if (start === -1)
            break;
        let depth = 0;
        let end = -1;
        let inString = false;
        let escaped = false;
        for (let i = start; i < out.length; i++) {
            const ch = out[i];
            if (inString) {
                if (escaped)
                    escaped = false;
                else if (ch === "\\")
                    escaped = true;
                else if (ch === '"')
                    inString = false;
                continue;
            }
            if (ch === '"')
                inString = true;
            else if (ch === "[" || ch === "{")
                depth += 1;
            else if (ch === "]" || ch === "}") {
                depth -= 1;
                if (depth === 0) {
                    end = i + 1;
                    break;
                }
            }
        }
        out = out.slice(0, start) + (end === -1 ? "" : out.slice(end));
    }
    return out;
}

export function coerceSubmissionInput(input: unknown): unknown {
    const obj = objectValue(input);
    if (!obj || !Array.isArray(obj.blocks))
        return input;
    const rawBlocks = obj.blocks as unknown[];
    const coerced = rawBlocks.map(block => typeof block === "string" ? { text: block } : block);
    if (coerced.every((block, index) => block === rawBlocks[index]))
        return input;
    return { ...obj, blocks: coerced };
}

export function validateAnswerSubmission(
    input: unknown,
    getSource: (ref: string) => SourceRecord | undefined,
    availableRefs?: readonly string[],
    artifactWarnings?: string[]
): AnswerSubmission {
    input = coerceSubmissionInput(input);
    if (!Value.Check(submitAnswerSchema, input)) {
        throw new Error("Invalid answer submission schema: blocks with non-empty text required");
    }
    const blocks = input.blocks.flatMap(block => {
        const anchors = block.anchors ?? [];
        for (const anchor of anchors)
            validateAnchor(anchor, getSource, availableRefs);
        const text = stripToolCallMarkup(block.text);
        return text ? [{ text, anchors }] : [];
    });
    if (blocks.length === 0) {
        throw new Error("Invalid answer submission: blocks held only tool-call markup, no answer prose");
    }
    const modelSuppliedTable = (input.artifacts ?? []).some(artifact => objectValue(artifact)?.kind === "table");
    const strippedBlocks = modelSuppliedTable
        ? blocks.flatMap(block => {
            const text = stripMarkdownTables(block.text);
            return text.trim() ? [{ ...block, text }] : [];
        })
        : blocks;
    const finalBlocks = strippedBlocks.length > 0 ? strippedBlocks : blocks;
    const artifactOrderingContext = finalBlocks[0]?.text ?? "";
    const blockAnchorRefs = finalBlocks.flatMap(block => (block.anchors ?? []).map(anchor => String(objectValue(anchor)?.ref ?? "")).filter(ref => ref.length > 0));
    const submitted = input.artifacts ? structuredClone(input.artifacts) : [];
    if (!submitted.some(artifact => objectValue(artifact)?.kind === "table"))
        for (const block of finalBlocks)
            submitted.push(...markdownTableArtifacts(block.text));
    const artifacts = (input.artifacts || submitted.length > 0) ? submitted.flatMap((artifact, index) => {
        const kind = typeof artifact.kind === "string" ? artifact.kind : "";
        if (kind === "memo")
            return [validateMemoArtifact(artifact, index, getSource, availableRefs, blockAnchorRefs)];
        const reason = artifactRejectionReason(artifact);
        if (reason) {
            artifactWarnings?.push(`dropped artifact: ${reason}`);
            return [];
        }
        if (kind === "player_card") return [resolvePlayerCard(artifact, getSource)];
        if (kind === "team_card") return [resolveTeamCard(artifact, getSource)];
        if (kind === "trade_verdict") return [resolveTradeVerdict(artifact, getSource)];
        if (kind === "cap_summary") return [resolveCapSummary(artifact, getSource)];
        const validated = validateAnswerArtifact(artifact, index);
        const ordered = kind === "table" ? orderScoringLeaderboardArtifact(validated, artifactOrderingContext) : validated;
        return [attachArtifactProvenance(ordered, getSource, availableRefs, blockAnchorRefs, index)];
    }) : undefined;
    if (artifacts && artifacts.length > 0)
        assertArtifactMetricCoherence(artifacts);
    const omitted = input.omitted?.map(item => String(item));
    const followups = input.followups?.map(item => String(item)).filter(item => item.trim() !== "");
    return {
        blocks: finalBlocks,
        ...(artifacts !== undefined ? { artifacts } : {}),
        ...(omitted !== undefined ? { omitted } : {}),
        ...(followups !== undefined && followups.length > 0 ? { followups } : {})
    };
}

const POST_REWRITE_PAYLOAD_KINDS = new Set(["table", "compare", "chart", "shot_chart", "scatter", "timeline", "memo"]);
const POST_REWRITE_HOST_KINDS = new Set(["player_card", "team_card", "trade_verdict", "cap_summary"]);

function splitHostProvenance(artifact: Record<string, unknown>): { wire: Record<string, unknown>; provenance: unknown } {
    const wire = { ...artifact };
    const provenance = wire.provenance;
    delete wire.provenance;
    return { wire, provenance };
}

function restoreHostProvenance(artifact: Record<string, unknown>, provenance: unknown): Record<string, unknown> {
    return artifact.provenance === undefined && provenance !== undefined ? { ...artifact, provenance } : artifact;
}

function validateResolvedArtifactRefs(
    artifact: Record<string, unknown>,
    getSource: (ref: string) => SourceRecord | undefined,
    availableRefs: readonly string[] | undefined,
    index: number
): Record<string, unknown> {
    const check = (ref: unknown, row: unknown, label: string, rowRequired: boolean) => {
        if (typeof ref !== "string" || !ref)
            throw new Error(`resolved artifact at artifacts[${index}] is missing ${label} sourceRef`);
        if (rowRequired && (!Number.isInteger(row) || (row as number) < 0))
            throw new Error(`resolved artifact at artifacts[${index}] is missing ${label} sourceRow`);
        if (rowRequired) {
            validateArtifactSource({ ref, rows: [row as number] }, getSource, availableRefs);
            return;
        }
        const stored = getSource(ref);
        const record = stored ? normalizedValidationSourceRecord(stored) : undefined;
        if (!record)
            throw new Error(`Unknown artifact source ref: ${ref}`);
        const res = sourceResult(record);
        if (res.isError)
            throw new Error(`Artifact source ref is an error result: ${ref}`);
        if (!objectValue(res.structuredContent.result))
            throw new Error(`Artifact source ref has no object data: ${ref}`);
    };
    const cardKind = artifact.kind === "player_card" || artifact.kind === "team_card";
    check(artifact.sourceRef, artifact.sourceRow, "its", cardKind);
    for (const section of Array.isArray(artifact.sections) ? artifact.sections : []) {
        const entry = objectValue(section);
        if (entry && (cardKind || entry.sourceRef !== undefined || entry.sourceRow !== undefined))
            check(entry.sourceRef, entry.sourceRow, "a section", true);
    }
    return artifact;
}

export function validateRewrittenSubmissionArtifacts(
    submission: AnswerSubmission,
    getSource: (ref: string) => SourceRecord | undefined,
    availableRefs?: readonly string[]
): { submission: AnswerSubmission; dropped: string[] } {
    if (!submission.artifacts)
        return { submission, dropped: [] };
    const dropped: string[] = [];
    const artifacts = submission.artifacts.flatMap((rawArtifact, index) => {
        const artifact = objectValue(rawArtifact);
        if (!artifact) {
            dropped.push(`dropped rewritten artifact at artifacts[${index}]: artifact is not an object`);
            return [];
        }
        const kind = typeof artifact.kind === "string" ? artifact.kind : "";
        try {
            if (POST_REWRITE_PAYLOAD_KINDS.has(kind)) {
                const { wire, provenance } = splitHostProvenance(artifact);
                const validated = kind === "memo"
                    ? validateMemoArtifact(wire, index, getSource, availableRefs)
                    : attachArtifactProvenance(validateAnswerArtifact(wire, index), getSource, availableRefs, undefined, index);
                return [restoreHostProvenance(validated, provenance)];
            }
            if (POST_REWRITE_HOST_KINDS.has(kind))
                return [validateResolvedArtifactRefs(artifact, getSource, availableRefs, index)];
            dropped.push(`dropped rewritten artifact at artifacts[${index}]: unknown or host-injected artifact kind "${kind}"`);
            return [];
        }
        catch (error) {
            dropped.push(`dropped rewritten artifact at artifacts[${index}]: ${error instanceof Error ? error.message : String(error)}`);
            return [];
        }
    });
    return { submission: { ...submission, artifacts }, dropped };
}

export function resolveSalvagedArtifacts(
    artifacts: Record<string, unknown>[],
    getSource: (ref: string) => SourceRecord | undefined,
    availableRefs?: readonly string[]
): { artifacts: Record<string, unknown>[]; dropped: number } {
    const out: Record<string, unknown>[] = [];
    let dropped = 0;
    for (const artifact of artifacts) {
        try {
            const kind = artifact.kind as string;
            if (kind === "player_card") out.push(resolvePlayerCard(artifact, getSource));
            else if (kind === "team_card") out.push(resolveTeamCard(artifact, getSource));
            else if (kind === "trade_verdict") out.push(resolveTradeVerdict(artifact, getSource));
            else if (kind === "cap_summary") out.push(resolveCapSummary(artifact, getSource));
            else if (kind === "memo") out.push(validateMemoArtifact(artifact, out.length, getSource, availableRefs));
            else out.push(attachArtifactProvenance(validateAnswerArtifact(artifact, out.length), getSource, availableRefs, undefined, out.length));
        } catch {
            dropped++;
        }
    }
    return { artifacts: out, dropped };
}

export function createSubmitAnswerTool(
    getContextSources: () => SourceRecord[],
    onAccept: (submission: AnswerSubmission) => void,
    onPreAudit?: (submission: AnswerSubmission) => string | null
) {
    let substantiveAccepted = false;
    return defineTool({
        name: "submit_answer",
        label: "Submit answer",
        description: "Submit final prose blocks plus the visual artifacts the ask's shape calls for. Ranked lists, leaderboards, top-N boards, rosters and multi-row results carry a 'table'; head-to-head asks a 'compare'; trends and season paths a 'chart'; dated record/rarity enumerations a 'timeline', court-location asks a 'shot_chart' \u2014 even when the ask names no artifact kind. The reader sees only what the submission holds: write the complete user-facing answer verbatim into block text; never describe or announce the submission or point to answer text outside it. Kinds: table, compare, chart, shot_chart, scatter, timeline, player_card, team_card, memo, trade_verdict, cap_summary. Exact minimal shapes \u2014 table {kind,title,columns:[{key,label}],rows:[[cell,...] matching columns]}; compare {kind,title,aName,bName,rows:[{label,a,b}]}; chart {kind,title,series:[{name,values:[number|null,...]}],xLabels?} \u2014 values align to xLabels by index; scatter {kind,title,xLabel,yLabel,points:[{label,x,y}]}; timeline {kind,title,events:[{date,label,value?,valueLabel?,detail?}]}; shot_chart {kind,title,zones:[{x,y,att,pct}]} pct 0-100; memo {kind,title,sections:[{heading,body}]} \u2014 sections may carry anchors. Multi-section deliverables (scouting reports, team or season reviews, executive briefings) compose as one memo artifact: 4-7 sections, each body 40-80 words of tight prose, no section longer. Block text for those stays a 1-2 sentence summary pointing at the memo \u2014 the memo sections carry the substance, so the longhand report never goes into blocks. Extra keys rejected; only listed fields plus optional footnote. player_card/team_card: ref/row/nameColumn + metrics [{column,label}], optional sections [{label,ref,row,metrics,fields}] each from its own source row \u2014 host resolves values, units, provenance. trade_verdict exactly {kind,title,ref} of this run's get_trade_check/get_trade_legality result; cap_summary exactly {kind,title,ref} of this run's get_cap_scenario result \u2014 host resolves all figures from the evaluator; never write outcomes, salaries, payrolls or apron flags yourself, and never emit one when no such evaluation ran this run. table/compare/chart/shot_chart/scatter/timeline/memo may carry sources: [{ref,rows?,columns?}] validated like anchors with merged provenance \u2014 include whenever figures come from tool results. Unknown kinds or unusable data are dropped with warnings. Every requested figure must appear verbatim \u2014 exact computed values, never rounded-away; prose-only numbers outside blocks do not count. A block that merely announces ('Submitted.', 'Done') discards the analysis \u2014 put computed values in blocks even when not every check passed. On partial submission pass omitted: string[] naming unmet sub-questions. Validates selector traceability, not semantic correctness.",
        parameters: submitAnswerInputSchema,
        async execute(_callId, args) {
            const sources = getContextSources();
            const sourceMap = new Map(sources.map(s => [s.ref, s]));
            const warnings: string[] = [];
            const validated = validateAnswerSubmission(args, ref => sourceMap.get(ref), [...sourceMap.keys()], warnings);
            const substantiveBlocks = substantiveSubmissionBlocks(validated);
            const accepted = substantiveBlocks.length > 0 ? { ...validated, blocks: substantiveBlocks } : validated;
            if (onPreAudit) {
                const rejection = onPreAudit(accepted);
                if (rejection)
                    return {
                        content: [{ type: "text", text: rejection }],
                        details: undefined
                    };
            }
            if (substantiveBlocks.length === 0) {
                return {
                    content: [{ type: "text", text: substantiveAccepted ? "Narration-only resubmission ignored; the substantive answer already submitted remains canonical." : "Not submitted — the blocks only narrate the submission or analysis instead of carrying the answer; put the substantive answer text in blocks." }],
                    details: undefined
                };
            }
            onAccept(accepted);
            substantiveAccepted = true;
            const omittedNote = accepted.omitted && accepted.omitted.length > 0
                ? ` ${accepted.omitted.length} omitted part(s) recorded.`
                : "";
            const warningText = warnings.length > 0
                ? ` Warning: ${warnings.join("; ")}. Supported kinds: ${KNOWN_ARTIFACT_KINDS.join(", ")}. Resubmit with a corrected submission if the artifact matters.`
                : "";
            return {
                content: [{ type: "text", text: `Answer submitted with ${accepted.blocks.length} block(s).${omittedNote}${warningText}` }],
                details: undefined
            };
        }
    });
}
