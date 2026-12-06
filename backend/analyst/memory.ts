import { objectValue } from "./python-tools.js";
import type { AnswerSubmission } from "./submit-tool.js";

export const MEMORY_ROWS_PER_RUN = 8;
export const MEMORY_RETRIEVAL_LIMIT = 5;
export const MEMORY_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MEMORY_CLAIM_CHARS = 220;
const MEMORY_TEXT_CHARS = 120;
const MEMORY_FORMAT_BUDGET = 1600;

export type EvidenceMemoryEntry = {
    entity: string;
    season: string;
    metric: string;
    claim: string;
    source_refs: string[];
    run_id: string;
    thread_id: string;
    created_at: string;
};

type MemoryDraft = Omit<EvidenceMemoryEntry, "run_id" | "thread_id" | "created_at">;

function cleanText(value: unknown, max = MEMORY_TEXT_CHARS) {
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

export function normalizeMemoryEntity(value: string) {
    return value.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

export function normalizeMemoryMetric(value: string) {
    return value.toLowerCase().replace(/[^a-z0-9%$]+/g, " ").replace(/\s+/g, " ").trim();
}

export function memorySeasons(text: string): string[] {
    const out: string[] = [];
    const add = (startText: string, endText: string) => {
        const end = Number(endText.slice(-2));
        const season = `${startText}-${String(end).padStart(2, "0")}`;
        if (end === (Number(startText) + 1) % 100 && !out.includes(season))
            out.push(season);
    };
    for (const match of text.matchAll(/\b((?:19|20)\d{2})\s*[-–—/]\s*(\d{4}|\d{2})\b/g))
        add(match[1], match[2]);
    for (const match of text.matchAll(/\b((?:19|20)\d{2})\s+season\b/gi))
        add(match[1], String(Number(match[1]) + 1));
    return out;
}

const TEAM_MEMORY_ALIASES = [
    ["atl", "atlanta hawks", "hawks"], ["bos", "boston celtics", "celtics"], ["bkn", "brooklyn nets", "nets"],
    ["cha", "charlotte hornets", "hornets"], ["chi", "chicago bulls", "bulls"], ["cle", "cleveland cavaliers", "cavaliers", "cavs"],
    ["dal", "dallas mavericks", "mavericks", "mavs"], ["den", "denver nuggets", "nuggets"], ["det", "detroit pistons", "pistons"],
    ["gsw", "golden state warriors", "warriors"], ["hou", "houston rockets", "rockets"], ["ind", "indiana pacers", "pacers"],
    ["lac", "los angeles clippers", "la clippers", "clippers"], ["lal", "los angeles lakers", "la lakers", "lakers"],
    ["mem", "memphis grizzlies", "grizzlies"], ["mia", "miami heat", "heat"], ["mil", "milwaukee bucks", "bucks"],
    ["min", "minnesota timberwolves", "timberwolves", "wolves"], ["nop", "new orleans pelicans", "pelicans"],
    ["nyk", "new york knicks", "knicks"], ["okc", "oklahoma city thunder", "thunder"], ["orl", "orlando magic", "magic"],
    ["phi", "philadelphia 76ers", "philadelphia sixers", "76ers", "sixers"], ["phx", "phoenix suns", "suns"],
    ["por", "portland trail blazers", "trail blazers", "blazers"], ["sac", "sacramento kings", "kings"],
    ["sas", "san antonio spurs", "spurs"], ["tor", "toronto raptors", "raptors"], ["uta", "utah jazz", "jazz"],
    ["was", "washington wizards", "wizards"]
];

function memoryEntityKeys(entity: string) {
    const full = normalizeMemoryEntity(entity);
    if (!full)
        return [];
    const keys = ["was", "min"].includes(full) ? [] : [full];
    const add = (key: string) => {
        if (key && !keys.includes(key))
            keys.push(key);
    };
    const tokens = full.split(" ").filter(token => token.length >= 4);
    if (tokens.length > 1)
        for (const token of tokens)
            add(token);
    for (const aliases of TEAM_MEMORY_ALIASES)
        if (aliases.includes(full))
            for (const alias of aliases)
                if (!["was", "min"].includes(alias))
                    add(alias);
    return keys;
}

export function memoryMatchScore(question: string, row: Pick<EvidenceMemoryEntry, "entity" | "season">): number {
    const normalized = ` ${normalizeMemoryEntity(question)} `;
    let entityScore = 0;
    for (const [index, key] of memoryEntityKeys(row.entity).entries()) {
        if (normalized.includes(` ${key} `)) {
            entityScore = index === 0 ? 4 : 2;
            break;
        }
    }
    if (!entityScore)
        return 0;
    const seasons = memorySeasons(question);
    if (seasons.length === 0)
        return entityScore;
    return row.season && seasons.includes(row.season) ? entityScore + 2 : 0;
}

function numberText(value: number) {
    return new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }).format(value);
}

function valueText(value: unknown, unit?: unknown) {
    if (typeof value !== "number" || !Number.isFinite(value))
        return undefined;
    const suffix = typeof unit === "string" && unit.trim() ? ` ${unit.trim()}` : "";
    return numberText(value) + suffix;
}

function moneyText(value: unknown) {
    if (typeof value !== "number" || !Number.isFinite(value))
        return undefined;
    const formatted = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(Math.abs(value));
    return (value < 0 ? "-$" : "$") + formatted;
}

function claimText(entity: string, metric: string, value: string) {
    return `${entity}: ${metric} = ${value}`.slice(0, MEMORY_CLAIM_CHARS);
}

function artifactRefs(artifact: Record<string, unknown>, fallback: string[]) {
    const refs: string[] = [];
    const add = (value: unknown) => {
        if (typeof value === "string" && value && !refs.includes(value) && refs.length < 4)
            refs.push(value);
    };
    add(artifact.sourceRef);
    if (Array.isArray(artifact.sources))
        for (const source of artifact.sources)
            add(objectValue(source)?.ref);
    if (Array.isArray(artifact.sections))
        for (const section of artifact.sections)
            add(objectValue(section)?.sourceRef);
    for (const ref of fallback)
        add(ref);
    return refs;
}

export function normalizeMemorySeason(value: unknown) {
    const text = typeof value === "string" ? value.trim().slice(0, 10) : "";
    const match = /^((?:19|20)\d{2}-\d{2})$/.exec(text);
    return match && Number(text.slice(5)) === (Number(text.slice(0, 4)) + 1) % 100 ? text : "";
}

function artifactSeason(artifact: Record<string, unknown>, questionSeason: string) {
    const provenance = objectValue(artifact.provenance);
    return normalizeMemorySeason(provenance?.season) || normalizeMemorySeason(artifact.season) || questionSeason;
}

function pushDraft(out: MemoryDraft[], seen: Set<string>, draft: MemoryDraft) {
    if (out.length >= MEMORY_ROWS_PER_RUN || !draft.entity || !draft.metric || !draft.claim || draft.source_refs.length === 0)
        return;
    const key = [normalizeMemoryEntity(draft.entity), draft.season, normalizeMemoryMetric(draft.metric)].join("\0");
    if (seen.has(key))
        return;
    seen.add(key);
    out.push({
        ...draft,
        entity: cleanText(draft.entity, 100),
        metric: cleanText(draft.metric, 100),
        claim: cleanText(draft.claim, MEMORY_CLAIM_CHARS)
    });
}

function extractCard(artifact: Record<string, unknown>, entityKey: "playerName" | "teamName", questionSeason: string, fallback: string[], out: MemoryDraft[], seen: Set<string>) {
    const entity = cleanText(artifact[entityKey], 100);
    if (!entity)
        return;
    const season = artifactSeason(artifact, questionSeason);
    const refs = artifactRefs(artifact, fallback);
    const metrics = Array.isArray(artifact.metrics) ? artifact.metrics : [];
    for (const raw of metrics) {
        const metric = objectValue(raw);
        const label = cleanText(metric?.label, 90);
        const value = valueText(metric?.value, metric?.unit);
        if (label && value)
            pushDraft(out, seen, { entity, season, metric: label, claim: claimText(entity, label, value), source_refs: refs });
    }
    const sections = Array.isArray(artifact.sections) ? artifact.sections : [];
    for (const rawSection of sections) {
        const section = objectValue(rawSection);
        const sectionLabel = cleanText(section?.label, 40);
        const sectionRefs = artifactRefs(section ?? {}, refs);
        const sectionMetrics = Array.isArray(section?.metrics) ? section.metrics : [];
        for (const raw of sectionMetrics) {
            const metric = objectValue(raw);
            const base = cleanText(metric?.label, 70);
            const label = cleanText(sectionLabel ? `${sectionLabel} ${base}` : base, 100);
            const value = valueText(metric?.value, metric?.unit);
            if (label && value)
                pushDraft(out, seen, { entity, season, metric: label, claim: claimText(entity, label, value), source_refs: sectionRefs });
        }
    }
}

function extractCapSummary(artifact: Record<string, unknown>, questionSeason: string, fallback: string[], out: MemoryDraft[], seen: Set<string>) {
    const entity = cleanText(artifact.team, 100);
    if (!entity)
        return;
    const season = artifactSeason(artifact, questionSeason);
    const refs = artifactRefs(artifact, fallback);
    for (const [key, label] of [
        ["payrollAfter", "payroll after"],
        ["capRoom", "cap room"],
        ["taxRoom", "tax room"],
        ["roomApron1", "room to first apron"],
        ["roomApron2", "room to second apron"],
        ["delta", "payroll delta"]
    ] as const) {
        const value = moneyText(artifact[key]);
        if (value)
            pushDraft(out, seen, { entity, season, metric: label, claim: claimText(entity, label, value), source_refs: refs });
    }
}

function extractCompare(artifact: Record<string, unknown>, questionSeason: string, fallback: string[], out: MemoryDraft[], seen: Set<string>) {
    const season = artifactSeason(artifact, questionSeason);
    const refs = artifactRefs(artifact, fallback);
    const rows = Array.isArray(artifact.rows) ? artifact.rows.slice(0, 3) : [];
    for (const raw of rows) {
        const row = objectValue(raw);
        const metric = cleanText(row?.label, 100);
        if (!metric)
            continue;
        for (const [nameKey, valueKey] of [["aName", "a"], ["bName", "b"]] as const) {
            const entity = cleanText(artifact[nameKey], 100);
            const value = valueText(row?.[valueKey]);
            if (entity && value)
                pushDraft(out, seen, { entity, season, metric, claim: claimText(entity, metric, value), source_refs: refs });
        }
    }
}

function extractChart(artifact: Record<string, unknown>, fallback: string[], out: MemoryDraft[], seen: Set<string>) {
    const labels = Array.isArray(artifact.xLabels) ? artifact.xLabels : [];
    const seasons = labels.map(label => normalizeMemorySeason(label));
    if (!seasons.some(season => season))
        return;
    const metric = cleanText(artifact.yLabel ?? artifact.title, 100);
    if (!metric)
        return;
    const refs = artifactRefs(artifact, fallback);
    const series = Array.isArray(artifact.series) ? artifact.series : [];
    for (const rawSeries of series) {
        const entry = objectValue(rawSeries);
        const entity = cleanText(entry?.name, 100);
        const values = Array.isArray(entry?.values) ? entry.values : [];
        if (!entity)
            continue;
        for (const [index, value] of values.entries()) {
            const season = seasons[index];
            if (!season)
                continue;
            const formatted = valueText(value, artifact.unit);
            if (formatted)
                pushDraft(out, seen, { entity, season, metric, claim: claimText(entity, metric, formatted), source_refs: refs });
        }
    }
}

function tableCell(row: unknown, key: string, index: number) {
    if (Array.isArray(row))
        return row[index];
    const object = objectValue(row);
    return object?.[key];
}

function extractTable(artifact: Record<string, unknown>, questionSeason: string, fallback: string[], out: MemoryDraft[], seen: Set<string>) {
    const columns = Array.isArray(artifact.columns) ? artifact.columns.map(objectValue).filter((column): column is Record<string, unknown> => column !== undefined) : [];
    const rows = Array.isArray(artifact.rows) ? artifact.rows.slice(0, 2) : [];
    if (!columns.length || !rows.length)
        return;
    const season = artifactSeason(artifact, questionSeason);
    const refs = artifactRefs(artifact, fallback);
    const hasEntityText = (column: Record<string, unknown>, index: number) => rows.some(row => typeof tableCell(row, String(column.key), index) === "string");
    let entityIndex = columns.findIndex((column, index) => /player|team|name|entity/i.test(String(column.key ?? "")) && hasEntityText(column, index));
    if (entityIndex < 0)
        entityIndex = columns.findIndex((column, index) => hasEntityText(column, index));
    if (entityIndex < 0)
        return;
    const numericColumns = columns.map((column, index) => ({ column, index })).filter(({ column, index }) => column.numeric === true || rows.some(row => typeof tableCell(row, String(column.key), index) === "number")).slice(0, 2);
    for (const row of rows) {
        const entity = cleanText(tableCell(row, String(columns[entityIndex].key), entityIndex), 100);
        if (!entity || entity.length < 3 || /^\d+$/.test(entity))
            continue;
        for (const { column, index } of numericColumns) {
            if (index === entityIndex)
                continue;
            const metric = cleanText(column.label ?? column.key, 100);
            const value = valueText(tableCell(row, String(column.key), index));
            if (metric && value)
                pushDraft(out, seen, { entity, season, metric, claim: claimText(entity, metric, value), source_refs: refs });
        }
    }
}

export function extractEvidenceMemory(input: {
    question: string;
    submission?: AnswerSubmission;
    run_id: string;
    thread_id: string;
    fallback_source_refs?: string[];
    created_at?: string;
}): EvidenceMemoryEntry[] {
    if (!input.submission || !Array.isArray(input.submission.artifacts))
        return [];
    const questionSeasons = memorySeasons(input.question);
    const questionSeason = questionSeasons.length === 1 ? questionSeasons[0] : "";
    const anchorRefs = input.submission.blocks.flatMap(block => (block.anchors ?? []).map(anchor => String(objectValue(anchor)?.ref ?? "")).filter(ref => ref.length > 0));
    const fallback = [...new Set([...anchorRefs, ...(input.fallback_source_refs ?? [])])].filter(ref => typeof ref === "string" && ref).slice(0, 2);
    const out: MemoryDraft[] = [];
    const seen = new Set<string>();
    const artifacts = input.submission.artifacts.map(objectValue).filter((artifact): artifact is Record<string, unknown> => artifact !== undefined);
    for (const artifact of artifacts) {
        if (artifact.kind === "player_card")
            extractCard(artifact, "playerName", questionSeason, fallback, out, seen);
        else if (artifact.kind === "team_card")
            extractCard(artifact, "teamName", questionSeason, fallback, out, seen);
        else if (artifact.kind === "cap_summary")
            extractCapSummary(artifact, questionSeason, fallback, out, seen);
        else if (artifact.kind === "compare")
            extractCompare(artifact, questionSeason, fallback, out, seen);
        else if (artifact.kind === "chart")
            extractChart(artifact, fallback, out, seen);
        if (out.length >= MEMORY_ROWS_PER_RUN)
            break;
    }
    for (const artifact of artifacts) {
        if (artifact.kind === "table")
            extractTable(artifact, questionSeason, fallback, out, seen);
        if (out.length >= MEMORY_ROWS_PER_RUN)
            break;
    }
    const createdAt = input.created_at ?? new Date().toISOString();
    return out.map(draft => ({ ...draft, run_id: input.run_id, thread_id: input.thread_id, created_at: createdAt }));
}

export function formatEvidenceMemory(rows: EvidenceMemoryEntry[], limit = MEMORY_RETRIEVAL_LIMIT): string | undefined {
    if (rows.length === 0)
        return undefined;
    const lines: string[] = [];
    let budget = MEMORY_FORMAT_BUDGET;
    for (const row of rows.slice(0, Math.max(0, Math.min(limit, MEMORY_RETRIEVAL_LIMIT)))) {
        const season = row.season || "season unspecified";
        const refs = row.source_refs.slice(0, 2).join(",");
        const line = `- ${row.entity} — ${row.metric} — ${season} — ${row.claim.slice(0, 150)}${refs ? ` (${refs})` : ""}`;
        if (line.length + 1 > budget)
            break;
        lines.push(line);
        budget -= line.length + 1;
    }
    return lines.length ? lines.join("\n") : undefined;
}
