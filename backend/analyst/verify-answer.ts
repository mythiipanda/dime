import { defineTool } from "@earendil-works/pi-coding-agent";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { objectValue, sourceResult, type SourceRecord } from "./python-tools.js";
import { submitAnswerSchema, type AnswerSubmission } from "./submit-tool.js";

export type NumericClaim = {
    values: number[];
    raw: string;
    context: string;
};

export type NumericAudit = {
    checked: number;
    supported: number;
    unsupported: NumericClaim[];
    evidence_count: number;
    missing_in_artifacts: NumericClaim[];
    uncovered_asks: string[];
    no_artifacts_on_artifact_ask: string[];
    prose_table_without_artifact: string[];
    metric_value_gaps: string[];
    unsupported_claims: string[];
    unevidenced_asks: string[];
    missing_entities: string[];
    season_misalignments: string[];
};

const SEASON_RE = /\b(?:19|20)\d{2}\s*[-/–—]\s*\d{2,4}\b/g;
const MONEY_RE = /\$\s*([-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*([MBKmbk](?:illion|ILLION)?)?/g;
const PERCENT_RE = /([-+]?(?:\d{1,3}(?:,\d{3})+|\d+)?\.\d+|[-+]?\d+)\s*%/g;
const NUMBER_RE = /(?<![\w.])[-+]?(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)(?!\w|\.\d)/g;
const NUMERIC_STRING_RE = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;
const META_CONTEXT_RE = /\b(?:budget|timed out|timeout|retr(?:y|ies|ied)|backoff|rate[ -]?limit|latency|429|exhaustion)\b/i;
const ARTIFACT_SKIP_KEYS = new Set([
    "kind", "title", "subtitle", "description", "name", "label", "labels", "columns", "legend",
    "source", "units", "unit", "format", "encoding", "x_axis", "y_axis", "x_label", "y_label",
    "xLabel", "yLabel", "aName", "bName", "footnote", "tone", "row", "column", "index", "rank"
]);

function uniqueNumbers(values: number[]): number[] {
    return Array.from(new Set(values.filter(value => Number.isFinite(value))));
}

function pushClaim(claims: NumericClaim[], seen: Set<string>, values: number[], raw: string, context: string) {
    const clean = uniqueNumbers(values);
    if (clean.length === 0)
        return;
    const key = `${raw}\n${context}`;
    if (seen.has(key))
        return;
    seen.add(key);
    claims.push({ values: clean, raw, context });
}

function contextAround(text: string, index: number, length: number): string {
    const start = Math.max(0, index - 60);
    const end = Math.min(text.length, index + length + 60);
    return text.slice(start, end).replace(/\s+/g, " ").trim();
}

function expandMoney(num: number, suffix: string | undefined): number[] {
    const values = [num];
    const unit = (suffix ?? "").toLowerCase();
    if (unit.startsWith("b"))
        values.push(num * 1_000_000_000);
    else if (unit.startsWith("m"))
        values.push(num * 1_000_000);
    else if (unit.startsWith("k"))
        values.push(num * 1_000);
    else if (Math.abs(num) >= 100_000)
        values.push(num / 1_000_000);
    return values;
}

function addTextClaims(text: string, claims: NumericClaim[], seen: Set<string>) {
    const cleaned = text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, " ").replace(SEASON_RE, " ");
    for (const match of cleaned.matchAll(MONEY_RE)) {
        const num = Number(match[1].replace(/,/g, ""));
        if (!Number.isFinite(num))
            continue;
        pushClaim(claims, seen, expandMoney(num, match[2]), match[0], contextAround(cleaned, match.index ?? 0, match[0].length));
    }
    for (const match of cleaned.matchAll(PERCENT_RE)) {
        const num = Number(match[1].replace(/,/g, ""));
        if (!Number.isFinite(num))
            continue;
        pushClaim(claims, seen, [num, num / 100], match[0], contextAround(cleaned, match.index ?? 0, match[0].length));
    }
    for (const match of cleaned.matchAll(NUMBER_RE)) {
        const raw = match[0].replace(/,/g, "");
        if (raw === "" || raw === "+" || raw === "-" || raw === "." || raw === "+." || raw === "-.")
            continue;
        const num = Number(raw);
        if (!Number.isFinite(num))
            continue;
        const values = [num];
        if (!Number.isInteger(num) && num >= -100 && num <= 100)
            values.push(num / 100);
        pushClaim(claims, seen, values, match[0], contextAround(cleaned, match.index ?? 0, match[0].length));
    }
}

function addEvidenceValue(values: number[], value: unknown) {
    if (typeof value === "number") {
        if (Number.isFinite(value))
            values.push(value);
        return;
    }
    if (typeof value === "string") {
        for (const match of value.replace(SEASON_RE, " ").matchAll(NUMBER_RE)) {
            const num = Number(match[0].replace(/,/g, ""));
            if (Number.isFinite(num))
                values.push(num);
        }
    }
}

function walkEvidence(value: unknown, values: number[]) {
    if (value === null || value === undefined)
        return;
    if (Array.isArray(value)) {
        for (const item of value)
            walkEvidence(item, values);
        return;
    }
    if (typeof value === "object") {
        for (const item of Object.values(value as Record<string, unknown>))
            walkEvidence(item, values);
        return;
    }
    addEvidenceValue(values, value);
}

function collectEvidenceNumbers(sources: readonly SourceRecord[]): number[] {
    const values: number[] = [];
    const seenRefs = new Set<string>();
    for (const record of sources) {
        if (seenRefs.has(record.ref))
            continue;
        seenRefs.add(record.ref);
        try {
            const result = sourceResult(record);
            if (result.isError)
                continue;
            walkEvidence(result.structuredContent.result, values);
        }
        catch {
        }
    }
    return values;
}

function collectArtifactClaims(value: unknown, claims: NumericClaim[], seen: Set<string>, path: string) {
    if (value === null || value === undefined)
        return;
    if (typeof value === "number") {
        if (Number.isFinite(value))
            pushClaim(claims, seen, [value], String(value), path);
        return;
    }
    if (typeof value === "string") {
        const trimmed = value.trim();
        if (NUMERIC_STRING_RE.test(trimmed)) {
            const num = Number(trimmed.replace(/,/g, ""));
            if (Number.isFinite(num))
                pushClaim(claims, seen, [num], value, path);
        }
        return;
    }
    if (Array.isArray(value)) {
        value.forEach((item, index) => collectArtifactClaims(item, claims, seen, `${path}[${index}]`));
        return;
    }
    if (typeof value === "object") {
        const record = value as Record<string, unknown>;
        const shotZone = typeof record.att === "number" && typeof record.pct === "number";
        for (const [key, item] of Object.entries(record)) {
            if (ARTIFACT_SKIP_KEYS.has(key))
                continue;
            if (shotZone && (key === "x" || key === "y"))
                continue;
            collectArtifactClaims(item, claims, seen, path ? `${path}.${key}` : key);
        }
    }
}

function numbersClose(a: number, b: number): boolean {
    const diff = Math.abs(a - b);
    if (diff <= 0.051)
        return true;
    return diff <= Math.max(Math.abs(a), Math.abs(b)) * 0.002;
}

const SCALE_SHIFTS = [100, 1e3, 1e6];

function numbersCloseScaled(a: number, b: number): boolean {
    if (numbersClose(a, b))
        return true;
    if (a === 0 || b === 0)
        return false;
    for (const shift of SCALE_SHIFTS)
        if (numbersClose(a * shift, b) || numbersClose(a, b * shift))
            return true;
    return false;
}

function collectArtifactColumns(value: unknown, columns: Map<string, number[]>, rowCounts: number[]) {
    if (value === null || value === undefined)
        return;
    if (Array.isArray(value)) {
        const rowLike = value.filter(item => item !== null && typeof item === "object");
        if (rowLike.length > 1)
            rowCounts.push(rowLike.length);
        for (const item of value)
            collectArtifactColumns(item, columns, rowCounts);
        return;
    }
    if (typeof value !== "object")
        return;
    const record = value as Record<string, unknown>;
    const shotZone = typeof record.att === "number" && typeof record.pct === "number";
    const columnNames = Array.isArray(record.columns) ? record.columns.filter(cell => typeof cell === "string") as string[] : [];
    for (const [key, item] of Object.entries(record)) {
        if (ARTIFACT_SKIP_KEYS.has(key))
            continue;
        if (shotZone && (key === "x" || key === "y"))
            continue;
        if (key === "rows" && columnNames.length > 0 && Array.isArray(item)) {
            for (const row of item) {
                if (!Array.isArray(row))
                    continue;
                row.forEach((cell, index) => {
                    const num = typeof cell === "number" && Number.isFinite(cell) ? cell
                        : typeof cell === "string" && NUMERIC_STRING_RE.test(cell.trim()) ? Number(cell.replace(/,/g, ""))
                        : NaN;
                    if (Number.isFinite(num)) {
                        const name = columnNames[index] ?? `col${index}`;
                        const list = columns.get(name) ?? [];
                        list.push(num);
                        columns.set(name, list);
                    }
                });
            }
            continue;
        }
        if (typeof item === "number" || typeof item === "string") {
            const num = typeof item === "number" && Number.isFinite(item) ? item
                : typeof item === "string" && NUMERIC_STRING_RE.test(item.trim()) ? Number(item.replace(/,/g, ""))
                : NaN;
            if (Number.isFinite(num)) {
                const list = columns.get(key) ?? [];
                list.push(num);
                columns.set(key, list);
            }
            continue;
        }
        collectArtifactColumns(item, columns, rowCounts);
    }
}

const COHORT_COUNT_ENTITY_RE = /^[\s*_]*(?:lineups?|players?|teams?|prospects?|games?|seasons?|picks?|rows?|duos?|trios?|units?|combinations?|fives?|squads?|rosters?|cohorts?|entr(?:y|ies)|matches?|qualifiers?)\b/i;

function cohortCountClaim(claim: NumericClaim): boolean {
    if (!claim.values.every(value => Number.isInteger(value) && value >= 2 && value <= 100000))
        return false;
    const digits = claim.raw.replace(/,/g, "").replace(/^[^0-9.]+/, "").replace(/[^0-9.]+$/, "");
    if (digits === "")
        return false;
    const idx = claim.context.indexOf(digits);
    if (idx < 0)
        return false;
    const tail = claim.context.slice(idx + digits.length, idx + digits.length + 32);
    return COHORT_COUNT_ENTITY_RE.test(tail);
}

function derivedArtifactValues(columns: Map<string, number[]>, rowCounts: number[]): number[] {
    const out: number[] = [...rowCounts];
    for (const count of rowCounts)
        for (let ordinal = 1; ordinal <= count; ordinal++)
            out.push(ordinal);
    const named = [...columns.entries()].filter(([, values]) => values.length > 0);
    for (const [, values] of named) {
        const sum = values.reduce((acc, value) => acc + value, 0);
        const low = Math.min(...values);
        const high = Math.max(...values);
        out.push(sum, sum / values.length, low, high, high - low);
    }
    for (const [keyA, a] of named)
        for (const [keyB, b] of named) {
            if (keyA === keyB || a.length !== b.length)
                continue;
            for (let i = 0; i < a.length; i++)
                if (b[i] !== 0)
                    out.push(a[i] / b[i]);
            if (b.some(weight => weight <= 0))
                continue;
            let weightedSum = 0;
            let weightTotal = 0;
            for (let i = 0; i < a.length; i++) {
                weightedSum += a[i] * b[i];
                weightTotal += b[i];
            }
            out.push(weightedSum / weightTotal);
        }
    return out;
}

const ASK_ANCHOR_RE = /\b[A-Z][A-Z0-9]{1,}\b|\b[a-z]+[A-Z][\w%]*|\b\d+(?:[.,]\d+)*%?\b|\b[A-Z][a-z]{2,}\b/g;
const ASK_STOPWORDS = new Set([
    "the", "and", "for", "with", "which", "what", "each", "both", "using", "across",
    "compare", "show", "include", "provide", "compute", "analyze", "analyse", "summarize",
    "report", "build", "create", "give", "list", "make", "then", "also", "use",
    "submit", "hang", "answer",
    "who", "when", "where", "why", "how", "did", "does", "do", "is", "are",
    "was", "were", "has", "have", "had", "many", "much", "most", "least",
    "best", "worst", "first", "last", "all", "any", "every", "from", "into",
    "over", "under", "between", "against", "versus", "vs", "per", "during"
]);
const ASK_SKIP_RE = /\b(?:cite|source|verify_answer|submit_answer|footnote|provenance)\b/i;
const ASK_TIEBREAK_RE = /\bties\s+(?:go|goes|by|to|in|are\s+broken)|\btie-?breaks?\b|\btied\b[^.?!]*\branks?\s+ahead|\bascending\s+ties|\bties\s+(?:person_id|player_id|alphabetically)|\bties\s+on\s+\w+\s+go\b|\blexicographic\s+ties\b/i;
const ASK_FORMAT_DIRECTIVE_RE = /\bone[- ]line\b|\bbottom[ -]line\b|\bsingle\s+sentence\b|\bin\s+one\s+sentence\b|\bone-liner\b|\bto\s+(?:one|two|three|\d)\s+decimals?\b|\bdecimals?\s+places?\b|\bround(?:ed)?\s+to\b/i;
const ASK_CONSTRAINT_RE = /^(?:treat|assume|assuming|ignore|ignoring|apply|applying|use|using|exclude|excluding|include|including|count|counting|weight|weighting|prorate|prorating|blend|blending|cap|capping|limit|limiting|restrict|restricting|filter|filtering|normalize|normalizing|scale|scaling|regress|shrink|smooth|project|projecting|stipulate|stipulating)\b/i;
const ASK_STIPULATION_RE = /^(?:don\'t|do not)\b|^(?:pool|cohort|population|sample|denominator|scope)\s*:|\bis\s+(?:projected|assumed|given|stipulated|fixed|held)\s+(?:at|to|as)\b/i;
const ASK_FORMAT_DIRECTIVE_MAX_CHARS = 70;
const ARTIFACT_ASK_RE = /\b(?:tables?|compare|comparison|charts?|graphs?|scatters?|timelines?|shot_?charts?|memos?|cards?|visualizations?|visualisations?|deliverables?|dashboards?|payloads?|artifacts?|artefacts?|specs?)\b/gi;
const ARTIFACT_KIND_TOKENS: Record<string, string> = { table: "table", tables: "table", compare: "compare", comparison: "compare", chart: "chart", charts: "chart", graph: "chart", graphs: "chart", scatter: "scatter", scatters: "scatter", timeline: "timeline", timelines: "timeline", shot_chart: "shot_chart", shotchart: "shot_chart", memo: "memo", memos: "memo", card: "card", cards: "card" };

const ARTIFACT_KIND_SKELETONS: Record<string, string> = {
    table: '{"kind":"table","title":"<takeaway>","columns":[{"key":"player","label":"Player"},{"key":"value","label":"Net","numeric":true}],"rows":[{"player":"First Last","value":4.8}]}',
    compare: '{"kind":"compare","title":"<takeaway>","aName":"<A full name>","bName":"<B full name>","rows":[{"label":"Net rating","a":12.1,"b":8.4}]}',
    chart: '{"kind":"chart","title":"<takeaway>","variant":"bar","series":[{"name":"<metric>","values":[32.7,31.2]}],"xLabels":["<first>","<second>"]}',
    scatter: '{"kind":"scatter","title":"<takeaway>","xLabel":"<x metric>","yLabel":"<y metric>","points":[{"label":"First Last","x":30.1,"y":61.2}]}',
    timeline: '{"kind":"timeline","title":"<takeaway>","events":[{"date":"2022-11-13","label":"First Last","value":59,"valueLabel":"59 pts · 7 blk"}]}',
    shot_chart: '{"kind":"shot_chart","title":"<takeaway>","zones":[{"x":0,"y":0,"att":120,"pct":64.2}]}',
    memo: '{"kind":"memo","title":"<takeaway>","sections":[{"heading":"<section>","body":"<text with the figures>"}]}',
    card: '{"kind":"player_card","title":"<takeaway>","sources":[{"ref":"<evidence ref>","rows":[0]}]}'
};

export function artifactKindSkeletons(tokens: readonly string[]): string[] {
    const kinds = [...new Set(tokens.map(token => ARTIFACT_KIND_TOKENS[String(token).toLowerCase().replace(/ /g, "_")] ?? (String(token).toLowerCase() in ARTIFACT_KIND_SKELETONS ? String(token).toLowerCase() : null)).filter((kind): kind is string => Boolean(kind)))];
    return kinds.map(kind => ARTIFACT_KIND_SKELETONS[kind]).filter(Boolean).slice(0, 3);
}
export const WAREHOUSE_TABLE_RE = /\b(?:silver|gold|bronze)_[a-z0-9_]+\b/gi;

export type WarehouseInventory = {
    tables: Record<string, { key_column?: string; seasons: Record<string, number> }>;
};

export type LimitationChallenge = {
    claim: string;
    table: string;
    season: string;
    rows: number;
    kind: "absence" | "coverage";
};

let inventoryCache: WarehouseInventory | null | undefined;

export function loadWarehouseInventory(): WarehouseInventory | null {
    if (inventoryCache !== undefined)
        return inventoryCache;
    inventoryCache = null;
    const override = process.env.DIME_WAREHOUSE_INVENTORY;
    const candidates = override
        ? [override]
        : [
            fileURLToPath(new URL("../data/warehouse-inventory.json", import.meta.url)),
            fileURLToPath(new URL("../../data/warehouse-inventory.json", import.meta.url)),
        ];
    for (const path of candidates) {
        try {
            if (existsSync(path)) {
                inventoryCache = JSON.parse(readFileSync(path, "utf8")) as WarehouseInventory;
                break;
            }
        }
        catch {
        }
    }
    return inventoryCache;
}

const LIMITATION_ABSENCE_RES: RegExp[] = [
    /\bnot\s+available\s+in\s+the\s+(?:dime\s+)?warehouse\b/i,
    /\b(?:data|rows|records|coverage)\s+(?:is|are)\s+(?:not\s+available|unavailable|missing)\b/i,
    /\bdoes\s+not\s+exist\s+in\s+the\s+(?:dime\s+)?warehouse\b/i,
    /\bdoes\s+not\s+contain\b[^.!?\n]{0,80}\bdata\b/i,
    /\breturned\s+no\s+(?:rows|players|results|data|games)\b/i,
    /\bcannot\s+be\s+(?:completed|computed|analyzed|analysed|executed|populated|determined)\b[^.!?\n]{0,100}\b(?:warehouse|data)\b/i,
    /\b(?:warehouse|data)\b[^.!?\n]{0,60}\bcannot\s+be\s+(?:completed|computed|analyzed|analysed|executed|populated|determined)\b/i,
    /\bunable\s+to\s+(?:complete|compute|populate|determine|analyze|analyse)\b[^.!?\n]{0,100}\b(?:warehouse|data)\b/i,
];
const LIMITATION_COVERAGE_RE = /\b(?:contains?|covers?|holds?)\b[^.!?\n]{0,120}?\bfor\s+the\s+(?:19|20)\d\d\s*[-/–—]\s*\d{2,4}\s+season\s+only\b/i;
const LIMITATION_SUFFICIENCY_RE = /\bsmall\s+sample|\blimited\s+(?:sample|minutes|games|playing\s+time)|few\s+games|small\s+cohort|sample\s+size/i;
const LIMITATION_PROXY_RE = /\bproxy\b|\bas\s+a\s+substitute\b|\bfallback\s+(?:metric|measure|proxy)\b/i;

const LIMITATION_TABLE_FAMILIES: Record<string, { terms: RegExp; tables: string[] }> = {
    shots: { terms: /\bshots?\b|\bshot[- ]level\b|\bshot\s+(?:chart|diet|quality|zone|selection)\b|\bfgs?\b|\bfield\s+goals?\b|\bmicrofasta\b/i, tables: ["silver_hist_shots", "silver_shots"] },
    gamelogs: { terms: /\bgame[- ]?logs?\b|\bgame[- ]level\s+(?:data|stats?|records?)\b/i, tables: ["silver_hist_gamelogs", "silver_player_gamelogs", "silver_playoff_gamelogs"] },
    tracking: { terms: /\btracking\b|\bdefensive\s+impact\s+tracking\b/i, tables: ["silver_tracking_pt_defend", "silver_tracking_pt_shot", "silver_tracking_pt_stats"] },
    lineups: { terms: /\blineups?\b|\bfive[- ]man\b|\bunits?\b/i, tables: ["silver_lineups", "silver_hist_lineups"] },
    possessions: { terms: /\bpossessions?\b|\bpossession[- ]level\b/i, tables: ["silver_hist_possessions"] },
    onoff: { terms: /\bon[- ]?off\b|\bwowy\b|\bplus[- ]minus\s+splits?\b/i, tables: ["silver_on_off", "silver_wowy"] },
    stints: { terms: /\bstints?\b|\brotation\s+segments?\b/i, tables: ["silver_stints"] },
    playerseasons: { terms: /\bseason[- ]level\b|\bplayer\s+seasons?\b|\bseason\s+stats?\b|\bseason\s+totals?\b|\bseason\s+averages?\b/i, tables: ["silver_hist_player_seasons", "silver_player_season"] },
};

function normalizeSeasonLabel(raw: string): string | null {
    const match = raw.match(/\b((?:19|20)\d\d)\s*[-/–—]\s*(\d{2,4})\b/);
    if (!match)
        return null;
    const start = Number(match[1]);
    let end = Number(match[2]);
    if (end >= 100)
        end = end % 100;
    if (end !== (start + 1) % 100)
        return null;
    return `${start}-${String(end).padStart(2, "0")}`;
}

function seasonsNear(text: string): string[] {
    const out: string[] = [];
    for (const match of text.matchAll(/\b(?:19|20)\d\d\s*[-/–—]\s*\d{2,4}\b/g)) {
        const label = normalizeSeasonLabel(match[0]);
        if (label && !out.includes(label))
            out.push(label);
    }
    return out;
}

function splitSentences(text: string): string[] {
    return text.split(/\n+|(?<=[.!?])\s+/).map(part => part.trim()).filter(part => part.length > 0);
}

function familyForExplicitTable(table: string): string | null {
    for (const [family, def] of Object.entries(LIMITATION_TABLE_FAMILIES))
        if (def.tables.includes(table))
            return family;
    return null;
}

export function auditLimitationClaims(
    input: Pick<AnswerSubmission, "blocks">,
    inventory: WarehouseInventory | null
): LimitationChallenge[] {
    if (!inventory)
        return [];
    const text = input.blocks.map(block => block.text).join("\n");
    const sentences = splitSentences(text);
    const challenges: LimitationChallenge[] = [];
    const seen = new Set<string>();
    for (let index = 0; index < sentences.length; index++) {
        const sentence = sentences[index];
        const absence = LIMITATION_ABSENCE_RES.some(pattern => pattern.test(sentence));
        const coverage = LIMITATION_COVERAGE_RE.test(sentence);
        if (!absence && !coverage)
            continue;
        if (LIMITATION_SUFFICIENCY_RE.test(sentence) || META_CONTEXT_RE.test(sentence))
            continue;
        const following = sentences.slice(index, index + 2).join(" ");
        if (LIMITATION_PROXY_RE.test(following))
            continue;
        const explicitTables = [...new Set((sentence.match(WAREHOUSE_TABLE_RE) ?? []).map(token => token.toLowerCase()))]
            .filter(table => inventory.tables[table] !== undefined);
        const families = new Set<string>();
        for (const table of explicitTables) {
            const family = familyForExplicitTable(table);
            if (family)
                families.add(family);
            else
                families.add(`table:${table}`);
        }
        for (const [family, def] of Object.entries(LIMITATION_TABLE_FAMILIES))
            if (def.terms.test(sentence))
                families.add(family);
        if (families.size !== 1)
            continue;
        const family = [...families][0];
        const tables = family.startsWith("table:")
            ? [family.slice("table:".length)]
            : LIMITATION_TABLE_FAMILIES[family].tables.filter(table => inventory.tables[table] !== undefined);
        if (tables.length === 0)
            continue;
        const windowText = seasonsNear(sentence).length > 0 ? sentence : `${sentences[index - 1] ?? ""} ${sentence}`;
        const seasons = seasonsNear(windowText);
        if (seasons.length === 0)
            continue;
        if (coverage && !absence) {
            for (const season of seasons) {
                for (const table of tables) {
                    const entries = inventory.tables[table]?.seasons ?? {};
                    const others = Object.entries(entries).filter(([key, rows]) => key !== season && rows > 0);
                    if (others.length === 0)
                        continue;
                    const [otherSeason, otherRows] = others.sort((a, b) => b[1] - a[1])[0];
                    const key = `${table}|${otherSeason}|coverage`;
                    if (seen.has(key))
                        continue;
                    seen.add(key);
                    challenges.push({ claim: sentence.slice(0, 160), table, season: otherSeason, rows: otherRows, kind: "coverage" });
                    break;
                }
            }
            continue;
        }
        for (const season of seasons) {
            let best: { table: string; rows: number } | null = null;
            for (const table of tables) {
                const rows = inventory.tables[table]?.seasons?.[season] ?? 0;
                if (rows > 0 && (best === null || rows > best.rows))
                    best = { table, rows };
            }
            if (!best)
                continue;
            const key = `${best.table}|${season}|absence`;
            if (seen.has(key))
                continue;
            seen.add(key);
            challenges.push({ claim: sentence.slice(0, 160), table: best.table, season, rows: best.rows, kind: "absence" });
        }
    }
    return challenges;
}

export function limitationChallengeAdvisory(challenge: LimitationChallenge): string {
    if (challenge.kind === "coverage")
        return `The submission claims warehouse data exists only for a narrow season scope, but inventory shows ${challenge.table} contains ${challenge.rows.toLocaleString("en-US")} rows for season '${challenge.season}' as well. Seasons in silver tables are keyed by the _season column with labels like '${challenge.season}' — filter with _season = '${challenge.season}'. Re-query before concluding coverage is narrow; if a query returned empty, debug the query — wrong season encoding, wrong table, or over-narrow filters are the common causes.`;
    return `The submission claims data is unavailable for season '${challenge.season}', but warehouse inventory shows ${challenge.table} contains ${challenge.rows.toLocaleString("en-US")} rows for season '${challenge.season}'. Seasons in silver tables are keyed by the _season column with labels like '${challenge.season}' — filter with _season = '${challenge.season}'. Query the data before concluding it is missing; if your query returned empty, debug the query — wrong season encoding, wrong table, or over-narrow filters are the common causes.`;
}


const SURRENDER_RES: RegExp[] = [
    /\bunable\s+to\s+(?:retrieve|fetch|pull|access|obtain)\b/i,
    /\bcould\s+not\s+(?:retrieve|fetch|pull|access|obtain)\b/i,
    /\bwas\s+not\s+able\s+to\s+(?:retrieve|fetch|pull|access|obtain)\b/i,
    /\bcannot\s+be\s+(?:fetched|retrieved|pulled|accessed|obtained)\b/i,
    /\bdata\s+cannot\s+be\s+fetched\b/i,
    /\bwarehouse\s+appears\s+to\s+have\s+limited\s+coverage\b/i,
    /\bremain\s+uncovered\b/i,
];

export function auditSurrenderClaims(
    input: Pick<AnswerSubmission, "blocks">,
    sources: readonly SourceRecord[]
): string[] {
    const text = input.blocks.map(block => block.text).join("\n");
    const sentences = splitSentences(text);
    const hits = sentences.filter(sentence =>
        SURRENDER_RES.some(pattern => pattern.test(sentence))
        && !LIMITATION_SUFFICIENCY_RE.test(sentence)
        && !LIMITATION_PROXY_RE.test(sentence)
        && !META_CONTEXT_RE.test(sentence)
    );
    if (hits.length === 0)
        return [];
    const evidenceNumbers: number[] = [];
    const evidence: string[] = [];
    const seenRefs = new Set<string>();
    for (const record of sources) {
        if (seenRefs.has(record.ref))
            continue;
        seenRefs.add(record.ref);
        try {
            const result = sourceResult(record);
            if (result.isError)
                continue;
            const values: number[] = [];
            walkEvidence(result.structuredContent.result, values);
            if (values.length > 0) {
                evidence.push(`${record.tool} ref ${record.ref}`);
                evidenceNumbers.push(...values);
            }
        }
        catch {
        }
    }
    if (evidence.length === 0)
        return [];
    const stripped = text.replace(SEASON_RE, " ");
    const proseFigures = (stripped.match(NUMBER_RE) ?? [])
        .map(raw => Number(raw.replace(/,/g, "")))
        .filter(value => Number.isFinite(value));
    const substantive = proseFigures.filter(value =>
        Math.abs(value) >= 10 || !Number.isInteger(value));
    const bound = substantive.filter(value =>
        evidenceNumbers.some(ev => numbersClose(value, ev) || numbersCloseScaled(value, ev)));
    if (bound.length >= 3)
        return [];
    const cited = hits.slice(0, 2).map(sentence => sentence.replace(/\s+/g, " ").slice(0, 110));
    return [
        `the submission surrenders on data access ("${cited.join('" / "')}") but this run already holds non-empty tool results: ${evidence.slice(0, 4).join(", ")}${evidence.length > 4 ? ` and ${evidence.length - 4} more` : ""}. Compose the answer from the evidence in hand — re-read those results before claiming retrieval failed. If a specific sub-question's data is genuinely absent, say so for that sub-question only and record it in omitted; a blanket surrender over evidence is a fabricated limitation.`
    ];
}

export function missingRequiredTables(question: string | undefined, consulted: ReadonlySet<string>): string[] {
    if (!question)
        return [];
    const required = new Set((question.match(WAREHOUSE_TABLE_RE) ?? []).map(token => token.toLowerCase()));
    return [...required].filter(table => !consulted.has(table)).sort();
}

type StatTerm = { ask: string[]; present: string[] };

const STATS_VOCABULARY: Record<string, StatTerm> = {
    pts: { ask: ["points", "ppg", "pts", "scoring"], present: ["points", "pts", "ppg"] },
    reb: { ask: ["rebounds", "rebounding", "rpg", "reb"], present: ["rebounds", "reb", "oreb", "dreb"] },
    ast: { ask: ["assists", "apg", "ast"], present: ["assists", "ast", "apg"] },
    stl: { ask: ["steals", "spg", "stl"], present: ["steals", "stl", "spg"] },
    blk: { ask: ["blocks", "bpg", "blk"], present: ["blocks", "blk", "bpg"] },
    tov: { ask: ["turnovers", "tov"], present: ["turnovers", "tov"] },
    min: { ask: ["minutes", "mpg", "min per game", "minutes per game"], present: ["minutes", "min", "mpg"] },
    gp: { ask: ["games played", "games"], present: ["games", "gp"] },
    fgm: { ask: ["field goals made", "fgm"], present: ["fgm", "field goals made"] },
    fga: { ask: ["field goals attempted", "field goal attempts", "fga"], present: ["fga", "field goal attempts", "field goals attempted"] },
    fg_pct: { ask: ["field goal percentage", "field goal pct", "fg%", "fg pct", "shooting percentage", "shooting"], present: ["fg%", "fg pct", "fg_pct", "field goal percentage", "field goal pct"] },
    fg3a: { ask: ["threes attempted", "three pointers attempted", "3pa", "three point attempts"], present: ["3pa", "fg3a", "three point attempts"] },
    fg3_pct: { ask: ["three point percentage", "three point pct", "3p%", "3pt%", "3p pct", "three-point shooting"], present: ["3p%", "3p pct", "fg3_pct", "three point percentage", "three point pct"] },
    ft_pct: { ask: ["free throw percentage", "free throw pct", "ft%", "ft pct"], present: ["ft%", "ft pct", "ft_pct", "free throw percentage"] },
    efg_pct: { ask: ["effective field goal", "efg%", "efg"], present: ["efg%", "efg", "efg_pct", "effective field goal"] },
    ts_pct: { ask: ["true shooting", "ts%", "ts pct"], present: ["ts%", "ts pct", "ts_pct", "true shooting"] },
    usg_pct: { ask: ["usage rate", "usage", "usg%", "usg"], present: ["usg%", "usg", "usage", "usg_pct"] },
    tov_pct: { ask: ["turnover percentage", "turnover rate", "tov%"], present: ["tov%", "tov_pct", "turnover percentage", "turnover rate"] },
    orb_pct: { ask: ["offensive rebound percentage", "orb%", "oreb%"], present: ["orb%", "orb_pct", "oreb%", "offensive rebound"] },
    drb_pct: { ask: ["defensive rebound percentage", "drb%", "dreb%"], present: ["drb%", "drb_pct", "dreb%", "defensive rebound"] },
    off_rating: { ask: ["offensive rating", "ortg", "offensive rtg"], present: ["offensive rating", "ortg", "off_rating", "off rtg"] },
    def_rating: { ask: ["defensive rating", "drtg", "defensive rtg"], present: ["defensive rating", "drtg", "def_rating", "def rtg"] },
    net_rating: { ask: ["net rating", "net rtg", "netrtg"], present: ["net rating", "net rtg", "net_rating", "netrtg"] },
    pw_net: { ask: ["pythagorean", "pw_net", "pyth net", "pythagorean net"], present: ["pw_net", "pythagorean"] },
    pace: { ask: ["pace"], present: ["pace"] },
    pie: { ask: ["pie"], present: ["pie"] },
    per: { ask: ["player efficiency rating", "per rating"], present: ["per", "player efficiency rating"] },
    ws: { ask: ["win shares", "ws"], present: ["win shares", "ws"] },
    bpm: { ask: ["box plus minus", "bpm"], present: ["bpm", "box plus minus"] },
    vorp: { ask: ["vorp"], present: ["vorp"] },
    wins: { ask: ["wins", "win total"], present: ["wins", "win"] },
    win_pct: { ask: ["win percentage", "win pct", "win%", "winning percentage"], present: ["win%", "win pct", "win_pct", "winning percentage", "win percentage"] },
    plus_minus: { ask: ["plus minus", "plus-minus", "+/-", "on off", "on-off"], present: ["plus minus", "plus-minus", "+/-", "plus_minus", "on off", "on-off"] },
    salary: { ask: ["salary", "salaries", "cap hit", "contract value"], present: ["salary", "salaries", "cap hit", "contract"] },
    cap_hold: { ask: ["cap hold", "cap holds"], present: ["cap hold", "cap_hold"] },
    roster_names: { ask: ["roster", "roster names", "players on", "rotation", "lineup", "depth chart", "roster strength"], present: ["roster", "player", "players", "player_name", "lineup", "rotation"] },
    cap_state: { ask: ["cap situation", "cap picture", "cap position", "cap room", "cap space", "cap sheet", "cap flexibility", "team card"], present: ["cap", "payroll", "salary"] },
    draft_picks: { ask: ["draft picks", "draft capital", "first round pick", "second round pick"], present: ["pick", "draft", "round"] },
};

const STAT_TERM_BOUNDARY = (term: string) =>
    new RegExp(`(?<![\\w%+/-])${term.replace(/[.*+?^${}()|[\]\\%]/g, "\\$&")}(?![\\w%+/-])`, "i");

const CAP_ASK_VOCABULARY: string[] = [
    "salary cap", "cap space", "cap room", "cap sheet", "cap hold", "cap table",
    "apron", "first apron", "second apron", "hard cap", "hard-capped", "hardcapped",
    "luxury tax", "tax line", "taxpayer", "tax bill", "tax club",
    "salary match", "matching band", "matching bands", "salary matching",
    "trade legality", "legality check", "trade machine",
    "sign-and-trade", "sign and trade", "trade exception", "tpe",
    "stepien", "draft capital", "draft-capital", "pick swap", "swap rights",
    "unprotected first", "protected pick", "pick protections", "consecutive first",
    "mid-level", "midlevel", "mle", "bi-annual exception", "bae",
    "bird rights", "max slot", "max offer", "max contract",
    "extension-eligible", "extension eligible", "cap flexibility", "dead money",
    "trade kicker", "aggregating", "aggregation", "free-agent class", "fa class",
    "seven-year rule", "seven year rule", "committed salary", "projected room",
];

export function isCapAsk(question: string | undefined): boolean {
    if (!question)
        return false;
    const normalized = question.toLowerCase().replace(/_/g, " ");
    return CAP_ASK_VOCABULARY.some(form => STAT_TERM_BOUNDARY(form).test(normalized));
}

const QUOTED_SPAN_RE = /"[^"]*"/g;
const WEAK_ASK_FORMS = new Set([
    "rotation", "lineup", "depth chart", "roster", "players on",
    "games", "minutes", "wins", "scoring", "shooting",
]);
const DATA_CONTEXT_RE = /\b(?:how many|how much|how deep|how long|how often|top|most|best|worst|rank|ranks|ranked|ranking|leader|leaders|leading|compare|compared|comparing|comparison|versus|vs\.?|per game|averages?|list|highest|lowest|deepest)\b/i;
const ENTITY_PROXIMAL_RE = /(?:[A-Z][a-z]+(?:'s|s')?\s+(?:rotation|lineup|lineups|roster|depth))|(?:(?:rotation|lineup|lineups|roster|depth)\s+(?:of|for)\s+(?:the\s+)?[A-Z])/;

function stripQuotedSpans(question: string): string {
    return question.replace(QUOTED_SPAN_RE, " ");
}

function hasDataContext(question: string): boolean {
    if (DATA_CONTEXT_RE.test(question))
        return true;
    return ENTITY_PROXIMAL_RE.test(question);
}

export function isDataAsk(question: string | undefined): boolean {
    if (!question)
        return false;
    const stripped = stripQuotedSpans(question);
    if ((stripped.match(WAREHOUSE_TABLE_RE) ?? []).length > 0)
        return true;
    if ((stripped.match(EVIDENCE_ANCHOR_RE) ?? []).some(token => !ASK_STOPWORDS.has(token.toLowerCase()) && token.toLowerCase() !== "nba"))
        return true;
    let weakMatch = false;
    for (const term of Object.values(STATS_VOCABULARY)) {
        for (const form of term.ask) {
            const plural = form.endsWith("s") ? form : form + "s";
            if (!STAT_TERM_BOUNDARY(form).test(stripped) && !STAT_TERM_BOUNDARY(plural).test(stripped))
                continue;
            if (WEAK_ASK_FORMS.has(form)) {
                weakMatch = true;
                continue;
            }
            return true;
        }
    }
    if (!weakMatch)
        return false;
    return hasDataContext(stripped);
}

function auditMetricCoverage(
    question: string,
    input: Pick<AnswerSubmission, "blocks" | "artifacts">
): string[] {
    const haystack = (
        input.blocks.map(block => block.text).join(" ") + " " +
        JSON.stringify(input.artifacts ?? [])
    ).toLowerCase();
    const gaps: string[] = [];
    for (const [metric, term] of Object.entries(STATS_VOCABULARY)) {
        const asked = term.ask.find(form => STAT_TERM_BOUNDARY(form).test(question));
        if (!asked)
            continue;
        const present = [...term.ask, ...term.present]
            .some(form => STAT_TERM_BOUNDARY(form).test(haystack));
        if (!present)
            gaps.push(`${metric} (asked via "${asked}")`);
    }
    return gaps;
}

function collectEvidenceText(sources: readonly SourceRecord[]): string {
    const parts: string[] = [];
    const seenRefs = new Set<string>();
    for (const record of sources) {
        if (seenRefs.has(record.ref))
            continue;
        seenRefs.add(record.ref);
        try {
            const result = sourceResult(record);
            if (result.isError)
                continue;
            parts.push(JSON.stringify(result.structuredContent.result ?? ""));
        }
        catch {
        }
    }
    return parts.join(" ").toLowerCase();
}

export function askClauses(question: string): string[] {
    return question
        .split(/[?;!\n]+|(?<=\.)\s+(?=[A-Z])/)
        .map(clause => clause.trim())
        .filter(clause => clause.length >= 12 && !ASK_SKIP_RE.test(clause) && !ASK_TIEBREAK_RE.test(clause) && !ASK_CONSTRAINT_RE.test(clause) && !ASK_STIPULATION_RE.test(clause)
            && !(clause.length <= ASK_FORMAT_DIRECTIVE_MAX_CHARS && ASK_FORMAT_DIRECTIVE_RE.test(clause)));
}

function askAnchors(clause: string): Set<string> {
    return new Set(
        (clause.match(ASK_ANCHOR_RE) ?? [])
            .map(token => token.toLowerCase())
            .filter(token => !ASK_STOPWORDS.has(token))
    );
}

const EVIDENCE_ANCHOR_RE = /\b[A-Z][A-Z0-9]{1,}\b|\b\d+(?:[.,]\d+)*%?\b/g;

function evidenceAnchors(clause: string): Set<string> {
    return new Set(
        (clause.match(EVIDENCE_ANCHOR_RE) ?? [])
            .map(token => token.toLowerCase())
            .filter(token => !ASK_STOPWORDS.has(token))
    );
}

function auditEvidenceCoverage(
    question: string,
    input: Pick<AnswerSubmission, "blocks" | "artifacts">,
    evidenceText: string
): string[] {
    const haystack = (
        input.blocks.map(block => block.text).join(" ") + " " +
        JSON.stringify(input.artifacts ?? [])
    ).toLowerCase();
    const unevidenced: string[] = [];
    for (const clause of askClauses(question)) {
        const anchors = evidenceAnchors(clause);
        if (anchors.size === 0)
            continue;
        if (![...anchors].some(token => haystack.includes(token)))
            continue;
        if (![...anchors].some(token => evidenceText.includes(token)))
            unevidenced.push(clause);
    }
    return unevidenced;
}

const TEAM_ENTITIES: Record<string, string[]> = {
    ATL: ["atl", "atlanta", "hawks"], BOS: ["bos", "boston", "celtics"], BKN: ["bkn", "brooklyn", "nets"],
    CHA: ["cha", "charlotte", "hornets"], CHI: ["chi", "chicago", "bulls"], CLE: ["cle", "cleveland", "cavaliers", "cavs"],
    DAL: ["dal", "dallas", "mavericks", "mavs"], DEN: ["den", "denver", "nuggets"], DET: ["det", "detroit", "pistons"],
    GSW: ["gsw", "golden state", "warriors"], HOU: ["hou", "houston", "rockets"], IND: ["ind", "indiana", "pacers"],
    LAC: ["lac", "la clippers", "los angeles clippers", "clippers"], LAL: ["lal", "la lakers", "los angeles lakers", "lakers"],
    MEM: ["mem", "memphis", "grizzlies"], MIA: ["mia", "miami", "heat"], MIL: ["mil", "milwaukee", "bucks"],
    MIN: ["min", "minnesota", "timberwolves", "wolves"], NOP: ["nop", "new orleans", "pelicans"], NYK: ["nyk", "new york", "knicks"],
    OKC: ["okc", "oklahoma city", "thunder"], ORL: ["orl", "orlando", "magic"], PHI: ["phi", "philadelphia", "76ers", "sixers"],
    PHX: ["phx", "phoenix", "suns"], POR: ["por", "portland", "trail blazers", "blazers"], SAC: ["sac", "sacramento", "kings"],
    SAS: ["sas", "san antonio", "spurs"], TOR: ["tor", "toronto", "raptors"], UTA: ["uta", "utah", "jazz"],
    WAS: ["was", "washington", "wizards"],
};

const ENTITY_QUESTION_STOPWORDS = new Set([
    "who", "whom", "whose", "what", "which", "when", "where", "why", "how", "is", "are", "was", "were",
    "do", "does", "did", "has", "have", "had", "can", "could", "will", "would", "should", "shall", "may", "might", "must",
    "compare", "contrast", "rank", "list", "show", "give", "tell", "compute", "calculate", "determine", "find",
    "summarize", "summarise", "explain", "describe", "evaluate", "assess", "analyze", "analyse", "project", "estimate",
    "identify", "name", "report", "build", "create", "provide", "return", "output", "write", "break", "run", "query",
    "cite", "verify", "submit", "answer", "use", "using", "treat", "assume", "apply", "ignore", "count", "weight",
    "filter", "exclude", "include", "consider", "drop", "keep", "remove", "add", "pick", "select", "choose", "pull",
    "in", "on", "for", "from", "of", "to", "and", "or", "the", "a", "an", "as", "at", "by", "per", "vs", "versus",
    "than", "then", "now", "here", "there", "this", "that", "these", "those", "it", "its", "he", "his", "she", "her",
    "they", "their", "we", "our", "you", "your", "if", "with", "without", "within", "between", "among", "during",
    "before", "after", "since", "until", "while", "throughout", "despite", "except", "besides", "including", "excluding",
    "across", "over", "under", "into", "onto", "upon", "out", "off", "up", "down", "away", "back", "again", "once",
    "about", "against", "along", "amongst", "around", "via", "nor", "but", "so", "yet", "not", "no", "yes", "all",
    "any", "every", "each", "both", "neither", "either", "some", "many", "much", "most", "least", "more", "less",
    "few", "several", "enough", "own", "same", "other", "another", "next", "previous", "following", "above", "below",
    "best", "worst", "first", "last", "only", "just", "also", "even", "still", "already", "always", "never", "often",
    "let", "make", "take", "get", "put", "look", "see", "check", "try", "note", "say", "given", "suppose", "hang",
    "didn", "doesn", "don", "isn", "aren", "wasn", "weren", "won", "wouldn", "couldn", "shouldn", "hasn", "haven", "hadn"
]);

const ENTITY_NON_PLAYER_RE = /^(?:january|february|march|april|may|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday|nba|wnba|nbpa|cup|playoff|playoffs|finals|conference|conferences|division|divisions|star|all|mvp|dpoy|roy|championship|title|season|seasons|draft|drafts|lottery|summer|league|tournament|emirates|christmas|thanksgiving|opening|deadline|game|games|matchup|slate|regular|postseason|preseason|quarter|half|overtime|clutch|garbage|offensive|defensive|true|shooting|effective|advanced|traditional|per|pace|net|off|rating|ratings|total|combined|average|median|mean|regex)$/i;

const ENTITY_NAME_RUN_RE = /\p{Lu}[\p{L}'’.-]*(?:\s+\p{Lu}[\p{L}'’.-]*)*/gu;
const ENTITY_POSSESSIVE_RE = /['’]s$/i;
const ENTITY_SEASON_MASK_RE = /\b(?:19|20)\d{2}\s*[-/–—]\s*\d{2,4}\b/g;

function entityTokenBoundary(token: string): RegExp {
    return new RegExp(`\\b${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
}

export function extractQuestionPersonNames(question: string): string[] {
    let masked = question.replace(ENTITY_SEASON_MASK_RE, " ");
    for (const variants of Object.values(TEAM_ENTITIES))
        for (const variant of variants.slice(1))
            masked = masked.replace(new RegExp(`\\b${variant.replace(/ /g, "\\s+")}\\b`, "gi"), " ");
    const names: string[] = [];
    const seen = new Set<string>();
    for (const match of masked.matchAll(ENTITY_NAME_RUN_RE)) {
        let tokens = match[0].trim().split(/\s+/).filter(token => token.length > 0);
        tokens = tokens.map(token => token.replace(ENTITY_POSSESSIVE_RE, "").replace(/^['’.\-]+|['’.\-]+$/g, ""));
        while (tokens.length > 0 && ENTITY_QUESTION_STOPWORDS.has(tokens[0].toLowerCase()))
            tokens = tokens.slice(1);
        while (tokens.length > 0 && ENTITY_QUESTION_STOPWORDS.has(tokens[tokens.length - 1].toLowerCase()))
            tokens = tokens.slice(0, -1);
        tokens = tokens.filter(token => !/^[\p{Lu}]{1,4}$/u.test(token) || tokens.length === 1 && token.length >= 4);
        if (tokens.length === 0)
            continue;
        if (tokens.some(token => ENTITY_NON_PLAYER_RE.test(token) || token.split(/[-–—]/).some(part => part !== token && ENTITY_NON_PLAYER_RE.test(part))))
            continue;
        if (tokens.some(token => ENTITY_QUESTION_STOPWORDS.has(token.toLowerCase())))
            continue;
        if (tokens.length === 1 && tokens[0].length < 4)
            continue;
        if (tokens.length === 1 && !/[\p{Ll}]/u.test(tokens[0]))
            continue;
        const name = tokens.join(" ");
        const key = name.toLowerCase();
        if (seen.has(key))
            continue;
        seen.add(key);
        names.push(name);
    }
    return names;
}

function foldEntityText(text: string): string {
    return text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
}

function entityMentionedInText(name: string, loweredText: string): boolean {
    const foldedText = foldEntityText(loweredText);
    const foldedName = foldEntityText(name);
    if (foldedText.includes(foldedName))
        return true;
    return foldedName.split(/\s+/).some(token => token.length >= 3 && entityTokenBoundary(token).test(foldedText));
}

export function auditEntityRecall(
    question: string,
    input: Pick<AnswerSubmission, "blocks" | "artifacts">,
    evidenceText?: string
): string[] {
    const haystack = (
        input.blocks.map(block => block.text).join(" ") + " " +
        JSON.stringify(input.artifacts ?? [])
    ).toLowerCase();
    const missing: string[] = [];
    for (const [code, variants] of Object.entries(TEAM_ENTITIES)) {
        const bareCodeNamesTeam = code !== "MIN" && new RegExp(`\\b${code}\\b`).test(question);
        const named = bareCodeNamesTeam
            || variants.slice(1).some(variant => new RegExp(`\\b${variant.replace(/ /g, "\\s+")}\\b`, "i").test(question));
        if (named && !variants.some(variant => new RegExp(`\\b${variant.replace(/ /g, "\\s+")}\\b`).test(haystack)))
            missing.push(code);
    }
    for (const name of extractQuestionPersonNames(question)) {
        if (evidenceText !== undefined && !entityMentionedInText(name, evidenceText))
            continue;
        if (!entityMentionedInText(name, haystack))
            missing.push(`${name} — the ask names this player but the answer never mentions them, so the reader cannot tell whose figures these are; name the player next to their figures, or record in omitted why the named entity is not addressed`);
    }
    return missing;
}

export function auditAskCoverage(
    question: string,
    input: Pick<AnswerSubmission, "blocks" | "artifacts">
): string[] {
    const haystack = (
        input.blocks.map(block => block.text).join(" ") + " " +
        JSON.stringify(input.artifacts ?? [])
    ).toLowerCase();
    const uncovered: string[] = [];
    for (const clause of askClauses(question)) {
        const anchors = askAnchors(clause);
        if (anchors.size === 0)
            continue;
        const covered = [...anchors].some(token => haystack.includes(token));
        if (!covered)
            uncovered.push(clause);
    }
    return uncovered;
}

export type MirrorResult = { mirrored: number; flagged: number; artifacts: AnswerSubmission["artifacts"] };

export function collectVerbatimRowNumbers(sources: readonly SourceRecord[]): number[] {
    const values: number[] = [];
    const walk = (node: unknown) => {
        if (node === null || node === undefined)
            return;
        if (typeof node === "number") {
            if (Number.isFinite(node))
                values.push(node);
            return;
        }
        if (Array.isArray(node)) {
            for (const item of node)
                walk(item);
            return;
        }
        if (typeof node === "object") {
            for (const value of Object.values(node as Record<string, unknown>))
                walk(value);
        }
    };
    const walkRowsKeys = (node: unknown, depth: number) => {
        if (depth > 6 || node === null || typeof node !== "object")
            return;
        if (Array.isArray(node)) {
            for (const item of node)
                walkRowsKeys(item, depth + 1);
            return;
        }
        for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
            if (key === "rows" && Array.isArray(value))
                walk(value);
            else
                walkRowsKeys(value, depth + 1);
        }
    };
    for (const record of sources) {
        try {
            const result = sourceResult(record);
            if (result.isError)
                continue;
            walkRowsKeys(result.structuredContent.result, 0);
        }
        catch {
        }
    }
    return values;
}

const MIRROR_ENTITY_RE = /(?:[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)/g;
const MIRROR_METRIC_TOKENS: Record<string, string[]> = {
    pts: ["pts", "points", "ppg"], reb: ["reb", "rebounds", "rpg"], ast: ["ast", "assists", "apg"],
    stl: ["stl", "steals", "spg"], blk: ["blk", "blocks", "bpg"], ts: ["ts", "true shooting", "ts%"],
    fg3: ["fg3", "3p", "three"], fga: ["fga", "attempts"], min: ["min", "minutes", "mpg"],
    salary: ["salary", "$"], gp: ["gp", "games"]
};

export function autoMirrorArtifacts(
    input: Pick<AnswerSubmission, "blocks" | "artifacts">,
    missing: readonly NumericClaim[],
    verbatim: readonly number[]
): MirrorResult {
    const artifacts = (input.artifacts ?? []).map(artifact => ({ ...artifact }) as Record<string, unknown>);
    let mirrored = 0;
    let flagged = 0;
    const verbatimSet = new Set(verbatim.map(value => String(value)));
    for (const claim of missing) {
        const exactValues = claim.values.filter(value => verbatimSet.has(String(value)));
        if (exactValues.length === 0) {
            flagged += 1;
            continue;
        }
        const claimValue = exactValues[0];
        const entities = (claim.context.match(MIRROR_ENTITY_RE) ?? []).filter(token => token.length > 5);
        if (entities.length === 0) {
            flagged += 1;
            continue;
        }
        let done = false;
        for (const artifact of artifacts) {
            if (done)
                break;
            if (!Array.isArray(artifact.rows) || !Array.isArray(artifact.columns))
                continue;
            const columns = artifact.columns as Record<string, unknown>[];
            const rows = artifact.rows as Record<string, unknown>[];
            const labelCols = columns.filter(col => col.numeric !== true).map(col => String(col.key));
            const numericCols = columns.filter(col => col.numeric === true).map(col => String(col.key));
            for (const entity of entities) {
                if (done)
                    break;
                const entityLower = entity.toLowerCase();
                let matchedRow: Record<string, unknown> | undefined;
                let matchCount = 0;
                for (const row of rows) {
                    const labelText = labelCols.map(key => String(row[key] ?? "")).join(" ").toLowerCase();
                    if (labelText.includes(entityLower)) {
                        matchedRow = row;
                        matchCount += 1;
                    }
                }
                if (matchCount !== 1 || !matchedRow)
                    continue;
                const contextLower = claim.context.toLowerCase();
                const candidateCols = numericCols.filter(key => {
                    const keyLower = key.toLowerCase();
                    if (contextLower.includes(keyLower))
                        return true;
                    const tokens = MIRROR_METRIC_TOKENS[keyLower] ?? [];
                    return tokens.some(token => contextLower.includes(token));
                });
                if (candidateCols.length !== 1)
                    continue;
                const col = candidateCols[0];
                if (matchedRow[col] !== undefined && matchedRow[col] !== null && matchedRow[col] !== "")
                    continue;
                matchedRow[col] = claimValue;
                mirrored += 1;
                done = true;
            }
        }
        if (!done)
            flagged += 1;
    }
    return { mirrored, flagged, artifacts: artifacts as AnswerSubmission["artifacts"] };
}

const CURRENT_SEASON = "2026-27";
const CURRENT_SEASON_REF_RE = /\b(?:this|current)(?:\s+nba)?\s+season\b|\bseason\s+of\s+2026-27\b|\b2026-27\b/i;
const QUESTION_YEAR_RE = /\b(19\d\d|20\d\d)\b/g;

type RowSeasonResolution = {
    seasons: string[];
    directKeys: boolean;
    source: "direct" | "uniform" | "ambiguous" | "unknown";
};
type SeasonSemanticsIndex = {
    encodings: Map<string, string>;
    resolved: Map<string, string>;
};
function canonicalSeasonLabel(value: unknown): string | undefined {
    if (typeof value !== "string")
        return undefined;
    const match = /^(\d{4})-(\d{2})$/.exec(value);
    if (!match || Number(match[2]) !== (Number(match[1]) + 1) % 100)
        return undefined;
    return value;
}
function seasonFromEndYear(value: unknown): string | undefined {
    const text = String(value);
    if (!/^\d{4}$/.test(text))
        return undefined;
    const end = Number(text);
    if (end < 1900 || end > 2200)
        return undefined;
    return `${end - 1}-${String(end % 100).padStart(2, "0")}`;
}
function seasonFromStartYear(value: unknown): string | undefined {
    const text = String(value);
    if (!/^2\d{4}$/.test(text))
        return undefined;
    const start = Number(text.slice(1));
    if (start < 1900 || start > 2200)
        return undefined;
    return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}
function normalizeSeasonKey(key: string): string {
    return key.replace(/[_\-\s]/g, "").toLowerCase();
}
function isDirectSeasonKey(key: string): boolean {
    return ["season", "seasonyear", "seasonid", "capseason"].includes(normalizeSeasonKey(key));
}
function seasonSemanticsIndex(evidence: unknown): SeasonSemanticsIndex {
    const card = objectValue(evidence);
    const season = objectValue(card?.season);
    const semantics = objectValue(season?.semantics);
    const encodings = new Map<string, string>();
    const resolved = new Map<string, string>();
    for (const raw of Array.isArray(semantics?.season_columns) ? semantics.season_columns : []) {
        const item = objectValue(raw);
        if (!item || typeof item.column !== "string" || typeof item.encoding !== "string" || item.attribution_supported === false)
            continue;
        encodings.set(item.column.toLowerCase(), item.encoding);
    }
    for (const raw of Array.isArray(semantics?.resolved_labels) ? semantics.resolved_labels : []) {
        const item = objectValue(raw);
        if (!item || typeof item.column !== "string" || item.observed === undefined)
            continue;
        const label = canonicalSeasonLabel(item.season_label);
        if (label)
            resolved.set(`${item.column.toLowerCase()}\u0000${String(item.observed)}`, label);
    }
    return { encodings, resolved };
}
function decodeSeasonValue(key: string, value: unknown, index: SeasonSemanticsIndex): string | undefined {
    const lower = key.toLowerCase();
    const exact = index.resolved.get(`${lower}\u0000${String(value)}`);
    if (exact)
        return exact;
    const canonical = canonicalSeasonLabel(value);
    const encoding = index.encodings.get(lower);
    if (encoding === "canonical_label")
        return canonical;
    if (encoding === "end_year_numeric")
        return seasonFromEndYear(value);
    if (encoding === "nba_season_id_start_year")
        return seasonFromStartYear(value);
    if (canonical && normalizeSeasonKey(key) === "season")
        return canonical;
    return undefined;
}
function certifiedUniformSeason(evidence: unknown): string | undefined {
    const card = objectValue(evidence);
    const query = objectValue(card?.query);
    const scope = objectValue(query?.scope);
    const uniform = objectValue(scope?.uniform_season);
    if (!uniform || uniform.basis !== "enforced_sql_filter")
        return undefined;
    const label = canonicalSeasonLabel(uniform.season_label);
    const encoding = uniform.encoding;
    if (!label || typeof uniform.table !== "string" || typeof uniform.column !== "string" || typeof encoding !== "string")
        return undefined;
    if (uniform.operator !== "eq" && uniform.operator !== "in_single")
        return undefined;
    if (!["canonical_label", "end_year_numeric", "nba_season_id_start_year"].includes(encoding))
        return undefined;
    return label;
}
function rowSeasonResolver(structuredContent: unknown): (row: Record<string, unknown>) => RowSeasonResolution {
    const payload = objectValue(structuredContent);
    const result = objectValue(payload?.result);
    const semantics = seasonSemanticsIndex(payload?.evidence);
    const uniform = certifiedUniformSeason(payload?.evidence);
    const sourceRows = new Set<Record<string, unknown>>();
    if (Array.isArray(result?.rows)) {
        for (const row of result.rows) {
            if (row !== null && typeof row === "object" && !Array.isArray(row))
                sourceRows.add(row as Record<string, unknown>);
        }
    }
    return row => {
        const directEntries = Object.entries(row).filter(([key]) => isDirectSeasonKey(key));
        if (directEntries.length) {
            const labels = new Set<string>();
            for (const [key, value] of directEntries) {
                const label = decodeSeasonValue(key, value, semantics);
                if (label)
                    labels.add(label);
            }
            if (labels.size === 1)
                return { seasons: [...labels], directKeys: true, source: "direct" };
            return { seasons: [], directKeys: true, source: labels.size > 1 ? "ambiguous" : "unknown" };
        }
        if (uniform && sourceRows.has(row))
            return { seasons: [uniform], directKeys: false, source: "uniform" };
        return { seasons: [], directKeys: false, source: "unknown" };
    };
}
const NONCURRENT_SCOPE_RE = /\blast\s+(season|year)\b|\bprevious\s+season\b|\bprior\s+season\b|\blast\s+postseason\b|\brookie\b|\b(?:19|20)\d\d\s*-\s*\d\d\b/i;

function questionScopeIsCurrent(question: string): boolean {
    if (CURRENT_SEASON_REF_RE.test(question))
        return true;
    if (NONCURRENT_SCOPE_RE.test(question))
        return false;
    const currentStart = parseInt(CURRENT_SEASON.slice(0, 4), 10);
    for (const match of question.matchAll(QUESTION_YEAR_RE)) {
        const year = parseInt(match[1], 10);
        if (year !== currentStart && year !== currentStart + 1)
            return false;
    }
    return true;
}

const GAMES_PLAYED_KEY_RE = /^(?:gp|g|games|games_played)$/i;
const SEASON_START_MONTH = 9;
const SEASON_START_DAY = 20;

function currentSeasonGamesCeiling(now = new Date()): number {
    const startYear = parseInt(CURRENT_SEASON.slice(0, 4), 10);
    const start = Date.UTC(startYear, SEASON_START_MONTH, SEASON_START_DAY);
    const elapsed = Math.floor((now.getTime() - start) / 86400000);
    return Math.max(elapsed, 0);
}

export function auditImpossibleGamesPlayed(question: string | undefined, sources: readonly SourceRecord[], now = new Date()): string[] {
    if (!question || !questionScopeIsCurrent(question))
        return [];
    const ceiling = currentSeasonGamesCeiling(now);
    if (ceiling < 10)
        return [];
    let impossible = 0;
    let worst = 0;
    for (const record of sources) {
        if (record.tool === "web_search" || record.tool === "web_fetch")
            continue;
        try {
            const result = sourceResult(record);
            if (result.isError)
                continue;
            const rawRows: Record<string, unknown>[] = [];
            collectEvidenceRows(result.structuredContent.result, rawRows);
            const resolveSeason = rowSeasonResolver(result.structuredContent);
            for (const row of rawRows) {
                const rowSeasons = resolveSeason(row).seasons;
                if (rowSeasons.some(season => season !== CURRENT_SEASON))
                    continue;
                for (const [key, item] of Object.entries(row)) {
                    if (!GAMES_PLAYED_KEY_RE.test(key) || typeof item !== "number")
                        continue;
                    if (item > ceiling && item <= 110) {
                        impossible += 1;
                        worst = Math.max(worst, item);
                    }
                }
            }
        } catch {
        }
        if (impossible > 40)
            break;
    }
    if (impossible === 0)
        return [];
    return [`games-played figures up to ${worst} appear in the evidence, but no current-season player can have more than ~${ceiling} games by today's date — rows with no season label are not current-season data no matter how current they look; re-query the current-season source and verify the games-played column against the calendar before answering`];
}

const TEAM_WINS_KEY_RE = /^(?:w|wins)$/i;
const TEAM_LOSSES_KEY_RE = /^(?:l|losses)$/i;
const TEAM_RECORD_KEY_RE = /^(?:record|season_record|overall_record)$/i;
const RECORD_STRING_RE = /^\s*(\d{1,3})\s*-\s*(\d{1,3})\s*$/;

function teamRecordImpossible(wins: number, losses: number, ceiling: number): boolean {
    for (const value of [wins, losses]) {
        if (value > ceiling && value <= 82)
            return true;
    }
    return false;
}

export function auditImpossibleTeamRecord(question: string | undefined, sources: readonly SourceRecord[], now = new Date()): string[] {
    if (!question || !questionScopeIsCurrent(question))
        return [];
    const ceiling = currentSeasonGamesCeiling(now);
    if (ceiling < 10 || ceiling >= 82)
        return [];
    let impossible = 0;
    let worst = 0;
    for (const record of sources) {
        if (record.tool === "web_search" || record.tool === "web_fetch")
            continue;
        try {
            const result = sourceResult(record);
            if (result.isError)
                continue;
            const rawRows: Record<string, unknown>[] = [];
            collectEvidenceRows(result.structuredContent.result, rawRows);
            const resolveSeason = rowSeasonResolver(result.structuredContent);
            for (const row of rawRows) {
                const rowSeasons = resolveSeason(row).seasons;
                if (rowSeasons.some(season => season !== CURRENT_SEASON))
                    continue;
                let rowHit = 0;
                for (const [key, item] of Object.entries(row)) {
                    if (typeof item === "number" && (TEAM_WINS_KEY_RE.test(key) || TEAM_LOSSES_KEY_RE.test(key))) {
                        if (item > ceiling && item <= 82)
                            rowHit = Math.max(rowHit, item);
                        continue;
                    }
                    if (typeof item === "string" && TEAM_RECORD_KEY_RE.test(key)) {
                        const parsed = RECORD_STRING_RE.exec(item);
                        if (parsed && teamRecordImpossible(parseInt(parsed[1], 10), parseInt(parsed[2], 10), ceiling))
                            rowHit = Math.max(rowHit, parseInt(parsed[1], 10), parseInt(parsed[2], 10));
                    }
                }
                if (rowHit > 0) {
                    impossible += 1;
                    worst = Math.max(worst, rowHit);
                }
            }
        } catch {
        }
        if (impossible > 40)
            break;
    }
    if (impossible === 0)
        return [];
    return [`team win/loss figures up to ${worst} appear in the evidence, but no current-season team can have played more than ~${ceiling} games by today's date — a 53-29 or 68-14 style line is a completed-season or projected record, never the current one; re-query the current-season standings source (or label the figure explicitly as a prior-season final or a projection) before answering`];
}

export function auditSeasonAlignment(question: string | undefined, sources: readonly SourceRecord[], evidenceText?: string): string[] {
    if (!question || !questionScopeIsCurrent(question))
        return [];
    const seasons: string[] = [];
    for (const record of sources) {
        if (record.tool === "web_search" || record.tool === "web_fetch")
            continue;
        try {
            const result = sourceResult(record);
            if (result.isError)
                continue;
            const rawRows: Record<string, unknown>[] = [];
            collectEvidenceRows(result.structuredContent.result, rawRows);
            const resolveSeason = rowSeasonResolver(result.structuredContent);
            for (const row of rawRows)
                seasons.push(...resolveSeason(row).seasons);
        } catch {
        }
        if (seasons.length > 400)
            break;
    }
    if (seasons.some(season => season === CURRENT_SEASON))
        return [];
    let contradictingRows = [...new Set(seasons)];
    if (!CURRENT_SEASON_REF_RE.test(question)) {
        const floor = parseInt(CURRENT_SEASON.slice(0, 4), 10) - 1;
        const nearScope = (season: string) => parseInt(season.slice(0, 4), 10) >= floor;
        contradictingRows = contradictingRows.filter(nearScope);
        if (seasons.some(season => !nearScope(season)))
            return [];
    }
    if (contradictingRows.length === 0)
        return [];
    return [`every season-carrying evidence row is non-current (${contradictingRows.sort().slice(0, 5).join(", ")}) but the ask is about the current season (${CURRENT_SEASON}) — the rows are faithful copies of the WRONG season's data; re-query the current-season source (silver_player_season or the named tools, never the hist tables for this-season reads) or, if the evidence is genuinely right, state the season scope explicitly in prose`];
}

function collectEvidenceRows(value: unknown, out: Record<string, unknown>[], depth = 0): void {
    if (depth > 6 || value === null || value === undefined || out.length > 1500)
        return;
    if (Array.isArray(value)) {
        for (const item of value.slice(0, 400)) {
            if (item && typeof item === "object" && !Array.isArray(item))
                out.push(item as Record<string, unknown>);
            else
                collectEvidenceRows(item, out, depth + 1);
        }
        return;
    }
    if (typeof value === "object")
        for (const item of Object.values(value as Record<string, unknown>))
            if (typeof item === "object" && item !== null)
                collectEvidenceRows(item, out, depth + 1);
}

export function auditClaimSeasonAlignment(question: string | undefined, claims: readonly NumericClaim[], sources: readonly SourceRecord[]): string[] {
    if (!question || !questionScopeIsCurrent(question))
        return [];
    const rows: { seasons: string[]; values: number[] }[] = [];
    for (const record of sources) {
        if (record.tool === "web_search" || record.tool === "web_fetch")
            continue;
        try {
            const result = sourceResult(record);
            if (result.isError)
                continue;
            const rawRows: Record<string, unknown>[] = [];
            collectEvidenceRows(result.structuredContent.result, rawRows);
            const resolveSeason = rowSeasonResolver(result.structuredContent);
            for (const row of rawRows) {
                if (Object.keys(row).length < 2)
                    continue;
                const seasons = resolveSeason(row).seasons;
                const values: number[] = [];
                for (const [key, item] of Object.entries(row)) {
                    if (!isDirectSeasonKey(key) && typeof item === "number" && Number.isFinite(item))
                        values.push(item);
                }
                if (values.length > 0)
                    rows.push({ seasons, values });
                if (rows.length > 1500)
                    break;
            }
        }
        catch {
        }
        if (rows.length > 1500)
            break;
    }
    if (rows.length === 0)
        return [];
    const scopeExplicit = CURRENT_SEASON_REF_RE.test(question);
    const floor = parseInt(CURRENT_SEASON.slice(0, 4), 10) - 1;
    const nearScope = (season: string) => parseInt(season.slice(0, 4), 10) >= floor;
    const flagged = new Map<string, string>();
    for (const claim of claims) {
        if (NONCURRENT_SCOPE_RE.test(claim.context))
            continue;
        if (!/%|\$/.test(claim.raw) && claim.values.every(value => Number.isInteger(value) && Math.abs(value) < 100))
            continue;
        for (const value of claim.values) {
            if (!Number.isFinite(value) || value === 0)
                continue;
            const matching = rows.filter(row => row.values.some(other => numbersCloseScaled(value, other)));
            if (matching.length === 0)
                continue;
            if (matching.some(row => row.seasons.length === 0 || row.seasons.includes(CURRENT_SEASON)))
                continue;
            const seasons = [...new Set(matching.flatMap(row => row.seasons))];
            const relevant = scopeExplicit ? seasons : seasons.filter(nearScope);
            if (relevant.length === 0)
                continue;
            if (!flagged.has(claim.raw))
                flagged.set(claim.raw, relevant.sort().slice(0, 3).join(", "));
        }
        if (flagged.size >= 4)
            break;
    }
    return [...flagged.entries()].map(([raw, seasons]) =>
        `figure ${raw} matches only non-current-season evidence rows (${seasons}) but the ask is current-season — the figure is faithful to the WRONG season's rows; re-query the current-season source or state the season scope explicitly in prose (near "${raw.slice(0, 60)}")`);
}

const HIST_SEASON_TABLE_RE = /\bsilver_hist_(?:player_seasons|team_seasons)\b/i;
const SNAPSHOT_SEASON_TABLE_RE = /\bsilver_player_season\b|\bsilver_leaders_[a-z]+\b|\bsilver_player_gamelogs\b/i;
const LATEST_SEASON_RESOLUTION_RE = /\bmax\s*\(\s*(?:[a-z_][\w.]*\.)?_?season\b/i;
const SEASON_FILTER_TOKEN_RE = /\b(?:_season|season|season_id)\s*(?:=|!=|<>|in\s*\(|between)/i;

export function auditSqlSeasonScope(question: string | undefined, sql: string): string[] {
    if (!question || !questionScopeIsCurrent(question))
        return [];
    const text = typeof sql === "string" ? sql : "";
    if (!text.trim())
        return [];
    const flags: string[] = [];
    const usesHist = HIST_SEASON_TABLE_RE.test(text);
    const usesSnapshot = SNAPSHOT_SEASON_TABLE_RE.test(text);
    const hasSeasonFilter = SEASON_FILTER_TOKEN_RE.test(text);
    const projection = text.slice(0, text.search(/\bfrom\b/i));
    const seasonAwareProjection = /\b(?:_season|season|season_id)\b/i.test(projection) || /\bgroup\s+by\b[^)]*\bseason\b/i.test(text);
    if (usesHist && LATEST_SEASON_RESOLUTION_RE.test(text))
        flags.push("resolving the season through max(season) on silver_hist_player_seasons/silver_hist_team_seasons never returns the current season — those tables end at the last completed season, so the cell reruns to last season's rows (final games-played totals, last season's teams) no matter when the user runs it. A this-season read belongs on silver_player_season with an explicit _season filter or the named leaders tools, exactly as in the chat answer");
    else if ((usesHist || usesSnapshot) && !hasSeasonFilter && !seasonAwareProjection)
        flags.push("the query reads a season-multiplexed table with no season filter, so the cell returns rows from every stored season at once — the completed-season rows dominate and the user reruns a stale population. Pin the season explicitly (the _season label or season/season_id equality the chat evidence used) so the cell reruns to the same current-season rows");
    return flags;
}

export function auditNotebookSqlSeasonScope(question: string | undefined, cells: readonly { kind: string; source: string }[]): string[] {
    if (!question || !questionScopeIsCurrent(question))
        return [];
    const flags: string[] = [];
    cells.forEach((cell, index) => {
        if (cell.kind !== "sql")
            return;
        for (const flag of auditSqlSeasonScope(question, cell.source))
            flags.push(`sql cell ${index + 1}: ${flag}`);
        if (flags.length >= 4)
            return;
    });
    return flags.slice(0, 4);
}


const DIRECTION_OVER_RE = /\b(?:over|above|exceeds?|exceeding|crosses?|crossing|past|more than)\b/i;
const DIRECTION_UNDER_RE = /\b(?:under|below|beneath|within|less than)\b/i;
const CAP_LINE_RE = /\b(?:first apron|second apron|apron|luxury tax(?: line)?|tax line|salary cap|cap line|hard cap|cap threshold)\b/i;
const PAYROLL_LABEL_RE = /\b(?:payroll|committed|team salary|cap hit|salary total|total salary|books?)\b/i;

function parseMoneyToken(raw: string, magnitude: string | undefined): number | null {
    const value = Number(raw.replace(/,/g, ""));
    if (!Number.isFinite(value))
        return null;
    const unit = (magnitude ?? "").toLowerCase();
    if (unit.startsWith("m"))
        return value * 1_000_000;
    if (unit.startsWith("b"))
        return value * 1_000_000_000;
    if (unit.startsWith("k"))
        return value * 1_000;
    return value;
}

function nearestMoney(sentence: string, labelIndex: number): { value: number; distance: number } | null {
    const start = Math.max(0, labelIndex - 80);
    const window = sentence.slice(start, Math.min(sentence.length, labelIndex + 120));
    const anchor = labelIndex - start;
    const money = /\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*([MBKmbk](?:illion)?)?/g;
    let best: number | null = null;
    let bestDist = Infinity;
    let match: RegExpExecArray | null;
    while ((match = money.exec(window)) !== null) {
        const dist = Math.abs((match.index ?? 0) - anchor);
        if (dist < bestDist) {
            const value = parseMoneyToken(match[1], match[2]);
            if (value !== null && value > 1000) {
                best = value;
                bestDist = dist;
            }
        }
    }
    return best === null ? null : { value: best, distance: bestDist };
}

export function auditDirectionalConsistency(text: string): string[] {
    const flags: string[] = [];
    const sentences = text.split(/(?<=[.!?\n])\s+|\n+/);
    const seen = new Set<string>();
    const moneyGlobal = /\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*([MBKmbk](?:illion)?)?/g;
    const marginRe = /\bby\s+(?:approximately\s+|about\s+|roughly\s+|around\s+)?\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*([MBKmbk](?:illion)?)?/i;
    for (const sentence of sentences) {
        if (sentence.length > 600)
            continue;
        if (!CAP_LINE_RE.test(sentence))
            continue;
        const over = DIRECTION_OVER_RE.test(sentence);
        const under = DIRECTION_UNDER_RE.test(sentence);
        if ((!over && !under) || (over && under))
            continue;
        const payrollMatch = PAYROLL_LABEL_RE.exec(sentence);
        if (!payrollMatch)
            continue;
        const payrollHit = nearestMoney(sentence, payrollMatch.index);
        if (!payrollHit)
            continue;
        const marginMatch = marginRe.exec(sentence);
        if (!marginMatch)
            continue;
        const margin = parseMoneyToken(marginMatch[1], marginMatch[2]);
        if (margin === null || margin <= 0)
            continue;
        const figures: number[] = [];
        let moneyMatch: RegExpExecArray | null;
        moneyGlobal.lastIndex = 0;
        while ((moneyMatch = moneyGlobal.exec(sentence)) !== null) {
            const value = parseMoneyToken(moneyMatch[1], moneyMatch[2]);
            if (value !== null && value > 1000)
                figures.push(value);
        }
        const tolerance = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.02);
        const payroll = payrollHit.value;
        const candidates = figures.filter(value => !tolerance(value, payroll) && !tolerance(value, margin));
        const thresholds = candidates.filter(value => tolerance(Math.abs(payroll - value), margin));
        if (thresholds.length !== 1)
            continue;
        const threshold = thresholds[0];
        const actuallyOver = payroll > threshold;
        const claimedOver = over;
        if (actuallyOver === claimedOver)
            continue;
        const key = `${payroll}:${threshold}:${claimedOver}`;
        if (seen.has(key))
            continue;
        seen.add(key);
        flags.push(
            `directional inversion: the answer claims the team is ${claimedOver ? "over/above" : "under/below"} the cap line, ` +
            `but its own figures (payroll ~$${Math.round(payroll).toLocaleString("en-US")} vs threshold ~$${Math.round(threshold).toLocaleString("en-US")}) ` +
            `put them ${actuallyOver ? "over" : "under"} — the comparison direction is reversed even though the numbers themselves are right`
        );
    }
    return flags;
}

export function auditAnswerNumbers(
    input: Pick<AnswerSubmission, "blocks" | "artifacts">,
    sources: readonly SourceRecord[],
    question?: string,
    extraEvidenceText?: string
): NumericAudit {
    const proseClaims: NumericClaim[] = [];
    const proseSeen = new Set<string>();
    for (const block of input.blocks)
        addTextClaims(block.text, proseClaims, proseSeen);
    const artifactClaims: NumericClaim[] = [];
    const artifactSeen = new Set<string>();
    (input.artifacts ?? []).forEach((artifact, index) => collectArtifactClaims(artifact, artifactClaims, artifactSeen, `artifacts[${index}]`));
    const numericEvidenceSources = isDataAsk(question)
        ? sources.filter(record => record.tool !== "web_search" && record.tool !== "web_fetch")
        : [...sources];
    const evidenceColumns = new Map<string, number[]>();
    const evidenceRowCounts: number[] = [];
    for (const record of numericEvidenceSources) {
        try {
            const result = sourceResult(record);
            if (result.isError)
                continue;
            collectArtifactColumns(result.structuredContent.result, evidenceColumns, evidenceRowCounts);
        }
        catch {
        }
    }
    const derivedEvidence: number[] = [...evidenceRowCounts];
    for (const [, values] of evidenceColumns) {
        if (values.length < 2)
            continue;
        const sum = values.reduce((acc, value) => acc + value, 0);
        const low = Math.min(...values);
        const high = Math.max(...values);
        derivedEvidence.push(sum, sum / values.length, low, high, high - low);
    }
    const evidence = collectEvidenceNumbers(numericEvidenceSources).concat(derivedEvidence);
    const claims = [...proseClaims, ...artifactClaims];
    const supportedBy = (claim: NumericClaim, values: number[]) =>
        claim.values.some(value => values.some(other => numbersCloseScaled(value, other)));
    const artifactValues = artifactClaims.flatMap(claim => claim.values);
    const isSupported = (claim: NumericClaim) => supportedBy(claim, evidence);
    let supported = 0;
    const unsupported: NumericClaim[] = [];
    for (const claim of claims) {
        if (isSupported(claim))
            supported++;
        else
            unsupported.push(claim);
    }
    const questionClaimsWithContext: NumericClaim[] = [];
    addTextClaims(question ?? "", questionClaimsWithContext, new Set<string>());
    const looseTokens = (text: string) => new Set((text.toLowerCase().match(/[a-z]{4,}/g) ?? []));
    const echoesQuestion = (claim: NumericClaim) => {
        if (!question)
            return false;
        const claimTokens = looseTokens(claim.context);
        return questionClaimsWithContext.some(asked =>
            asked.values.some(askedValue => claim.values.some(value => numbersClose(value, askedValue)))
            && [...looseTokens(asked.context)].some(token => claimTokens.has(token)));
    };
    const artifactColumns = new Map<string, number[]>();
    const artifactRowCounts: number[] = [];
    (input.artifacts ?? []).forEach(artifact => collectArtifactColumns(artifact, artifactColumns, artifactRowCounts));
    const artifactCoverage = artifactValues.concat(derivedArtifactValues(artifactColumns, artifactRowCounts));
    const missing_in_artifacts = (input.artifacts ?? []).length > 0
        ? proseClaims.filter(claim => isSupported(claim) && !supportedBy(claim, artifactCoverage) && !echoesQuestion(claim) && !cohortCountClaim(claim))
        : [];
    const uncovered_asks = question ? auditAskCoverage(question, input) : [];
    const metric_value_gaps = question ? auditMetricCoverage(question, input) : [];
    const no_artifacts_on_artifact_ask = question
        ? (() => {
            const tokens = [...new Set((question.match(ARTIFACT_ASK_RE) ?? []).map(token => token.toLowerCase()))];
            if (tokens.length === 0)
                return [];
            const concrete = tokens.filter(token => token in ARTIFACT_KIND_TOKENS);
            const artifacts = (input.artifacts ?? []) as Record<string, unknown>[];
            const inlineKinds = new Set<string>();
            const blocksText = (input.blocks ?? []).map(block => block.text ?? "").join("\n");
            for (const match of blocksText.matchAll(/"kind"\s*:\s*"([a-z_]+)"/gi))
                inlineKinds.add(match[1].toLowerCase());
            if (artifacts.length === 0 && inlineKinds.size === 0)
                return concrete.length > 0 ? tokens.filter(token => token in ARTIFACT_KIND_TOKENS || !/^(artifacts?|artefacts?|specs?)$/.test(token)) : ["artifact"];
            const kinds = new Set(artifacts.map(artifact => String(artifact.kind ?? "").toLowerCase()));
            inlineKinds.forEach(kind => kinds.add(kind));
            const wantedKinds = [...new Set(concrete.map(token => ARTIFACT_KIND_TOKENS[token.replace(/ /g, "_")]))];
            if (wantedKinds.length === 0)
                return [];
            const chartSpecKinds = new Set(["line", "bar", "area", "pie"]);
            const matched = wantedKinds.some(kind => kinds.has(kind) || (kind === "chart" && [...kinds].some(candidate => chartSpecKinds.has(candidate))) || (kind === "card" && (kinds.has("player_card") || kinds.has("team_card"))));
            return matched ? [] : wantedKinds;
        })()
        : [];
    const wrongValueCandidate = (claim: NumericClaim): number | null => {
        const candidates = new Set<number>();
        for (const value of claim.values) {
            for (const [, columnValues] of evidenceColumns) {
                for (const evidenceValue of columnValues) {
                    if (!Number.isFinite(evidenceValue) || evidenceValue === 0)
                        continue;
                    if (numbersCloseScaled(value, evidenceValue))
                        continue;
                    const rel = Math.abs(evidenceValue - value) / Math.max(Math.abs(evidenceValue), 1e-9);
                    if (rel >= 0.05 && rel <= 0.20)
                        candidates.add(evidenceValue);
                }
            }
        }
        return candidates.size === 1 ? [...candidates][0] : null;
    };
    const unsupportedSeen = new Set<string>();
    const unsupported_claims = unsupported
        .filter(claim => !META_CONTEXT_RE.test(claim.context))
        .filter(claim => !echoesQuestion(claim))
        .filter(claim => /%|\$/.test(claim.raw) || claim.values.some(value => !Number.isInteger(value) || Math.abs(value) >= 100))
        .filter(claim => {
            const key = claim.values.map(value => value.toFixed(6)).join(",");
            if (unsupportedSeen.has(key))
                return false;
            unsupportedSeen.add(key);
            return true;
        })
        .slice(0, 8)
        .map(claim => {
            const near = claim.context.slice(0, 80);
            const candidate = wrongValueCandidate(claim);
            if (candidate !== null)
                return `${claim.raw} | deficit:wrong-value-candidate | fix:recompute-in-sql — evidence rows contain ${candidate} in this metric family (unverified candidate, not confirmed); verify with sql_exec and correct or drop this figure (near "${near}")`;
            return `${claim.raw} | deficit:not-in-tool-results | fix:drop-claim — no tool output contains this figure; recompute it in sql_exec or delete it from the text (near "${near}")`;
        });
    const evidenceText = (collectEvidenceText(sources) + " " + (extraEvidenceText ?? "")).toLowerCase();
    const unevidenced_asks = question
        ? auditEvidenceCoverage(question, input, evidenceText).slice(0, 10)
        : [];
    const missing_entities = question ? auditEntityRecall(question, input, evidenceText) : [];
    const blocksTextForTables = (input.blocks ?? []).map(block => block.text ?? "").join("\n");
    const prose_table_without_artifact = (() => {
        const tableRows = blocksTextForTables.split("\n").filter(line => /^\s*\|.*\|.*\|/.test(line));
        if (tableRows.length < 2)
            return [];
        const kinds = new Set(((input.artifacts ?? []) as Record<string, unknown>[]).map(artifact => String(artifact.kind ?? "").toLowerCase()));
        return kinds.has("table") ? [] : ["table"];
    })();
    const directional_inversions: string[] = [];
    for (const block of input.blocks)
        directional_inversions.push(...auditDirectionalConsistency(block.text));
    const season_misalignments = auditSeasonAlignment(question, numericEvidenceSources, extraEvidenceText)
        .concat(auditClaimSeasonAlignment(question, claims, numericEvidenceSources));
    const impossible_games_played = auditImpossibleGamesPlayed(question, numericEvidenceSources);
    season_misalignments.push(...impossible_games_played);
    season_misalignments.push(...auditImpossibleTeamRecord(question, numericEvidenceSources));
    season_misalignments.push(...directional_inversions);
    return { checked: claims.length, supported, unsupported, evidence_count: evidence.length, missing_in_artifacts, uncovered_asks, no_artifacts_on_artifact_ask, prose_table_without_artifact, metric_value_gaps, unsupported_claims, unevidenced_asks, missing_entities, season_misalignments };
}

export function unauditedGapDisclosures(
    audit: NumericAudit,
    isAcknowledged: (flag: string) => boolean
): string[] {
    const disclosures: string[] = [];
    const live = (flags: readonly string[]) => flags.filter(flag => !isAcknowledged(flag));
    const unsupported = live(audit.unsupported_claims);
    if (unsupported.length > 0)
        disclosures.push(`closed-out audit: ${unsupported.length} figure(s) in this answer trace to no tool output and the run ended before they could be verified — treat them as unverified`);
    const unevidenced = live(audit.unevidenced_asks);
    if (unevidenced.length > 0)
        disclosures.push(`closed-out audit: ${unevidenced.length} narrated ask facet(s) had no backing tool evidence when the run ended: ${unevidenced.slice(0, 2).join("; ")}`);
    const uncovered = live(audit.uncovered_asks);
    if (uncovered.length > 0)
        disclosures.push(`closed-out audit: ${uncovered.length} asked sub-question(s) are not covered in this answer: ${uncovered.slice(0, 2).join("; ")}`);
    const metricGaps = live(audit.metric_value_gaps);
    if (metricGaps.length > 0)
        disclosures.push(`closed-out audit: requested metric(s) never got a stated value: ${metricGaps.slice(0, 3).join("; ")}`);
    const entities = live(audit.missing_entities);
    if (entities.length > 0)
        disclosures.push(`closed-out audit: asked entities not named in the answer: ${entities.join(", ")}`);
    return disclosures;
}

export function createVerifyAnswerNumbersTool(getContextSources: () => SourceRecord[], question?: string, getPlanSummary?: () => unknown) {
    return defineTool({
        name: "verify_answer_numbers",
        label: "Verify answer numbers",
        description: "Audit a draft submit_answer payload: numeric literals vs successful tool results, prose figures missing from artifact payloads, question clauses with no matching terms in the answer, required stat/metric terms from the question absent from both prose and payloads, asks for tables/compares/charts with zero artifacts, stat-shaped figures tracing to no tool output (unsupported_claims), and ask facets narrated in the answer but absent from every tool result and call (unevidenced_asks); it does not submit the answer. The plan_ledger field is the run ledger's open steps and pending deliverables — informational, never a rejection cause.",
        parameters: submitAnswerSchema,
        async execute(_callId, args) {
            const audit = auditAnswerNumbers(args, getContextSources(), question) as Record<string, unknown>;
            if (getPlanSummary) {
                try {
                    audit.plan_ledger = getPlanSummary();
                }
                catch {
                }
            }
            return {
                content: [{ type: "text", text: JSON.stringify(audit) }],
                details: audit
            };
        }
    });
}

export const ZERO_EVIDENCE_DATA_ASK_FLAG = "zero data tool calls and no evidence sources before submitting a data-grounded answer";
