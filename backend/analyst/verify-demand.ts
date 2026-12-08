import { numbersClose } from "./verify-numeric.js";
import type { SourceRecord } from "./python-tools.js";
import { buildSemanticEvidenceIndex, normalizeEntityText, type CapFigure, type EvidenceRow } from "./semantic-evidence.js";

type SubmissionShape = {
    blocks: readonly { text: string }[];
    artifacts?: readonly unknown[];
};

type CountDemand = {
    noun: string;
};

const MONEY_TOKEN_RE = /\$\s*([-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*([MBKmbk](?:illion)?)?/g;
const PERCENT_TOKEN_RE = /([-+]?(?:\d{1,3}(?:,\d{3})+|\d+)?\.\d+|[-+]?\d+)\s*%/g;
const NUMBER_TOKEN_RE = /(?<![\w.])[-+]?(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)(?!\w|\.\d)/g;
const SEASON_SPAN_RE = /\b(?:19|20)\d{2}\s*[-/–—]\s*\d{2,4}\b/g;
const QUALITATIVE_NEGATIVE_RE = /\b(?:without|no|omit|exclude|drop|avoid)\s+(?:numbers|figures|numeric\s+figures)\b|\bqualitative(?:ly)?\b|\bconceptual(?:ly)?\b|\bexplain\s+(?:the\s+)?(?:concept|rule|rules|meaning)\b/i;
const FIGURE_CONTEXT_RE = /\b(?:exact|exactly|figure|figures|amount|value|how much|how many|what(?:'s| is| are| was| were)|payroll|salary|room|space|headroom|line|threshold|audit|committed|margin)\b/i;
const COUNT_DEMAND_RE = /\bhow\s+many\s+([a-z][a-z -]{1,35}?)(?:\s+(?:are|were|did|do|qualify|qualified|appear|played|remain|exist|made|hit|met|meet)\b|[?.,;!\n]|$)/i;
const RECORD_ASK_RE = /\b(?:record|wins?\s+and\s+losses|win-loss|win\/loss)\b/i;

const NUMBER_WORDS = new Map<string, number>([
    ["zero", 0], ["one", 1], ["two", 2], ["three", 3], ["four", 4], ["five", 5],
    ["six", 6], ["seven", 7], ["eight", 8], ["nine", 9], ["ten", 10],
    ["eleven", 11], ["twelve", 12], ["thirteen", 13], ["fourteen", 14], ["fifteen", 15],
    ["sixteen", 16], ["seventeen", 17], ["eighteen", 18], ["nineteen", 19], ["twenty", 20]
]);

const STAT_TERMS: Record<string, RegExp> = {
    points: /\b(?:points per game|ppg|points|scoring)\b/i,
    rebounds: /\b(?:rebounds per game|rpg|rebounds|rebounding)\b/i,
    assists: /\b(?:assists per game|apg|assists)\b/i,
    steals: /\b(?:steals per game|spg|steals)\b/i,
    blocks: /\b(?:blocks per game|bpg|blocks)\b/i,
    minutes: /\b(?:minutes per game|mpg|minutes)\b/i,
    games: /\b(?:games played|appearances|games)\b/i,
    true_shooting: /\b(?:true shooting|ts%)\b/i,
    field_goal_pct: /\b(?:field goal percentage|fg%)\b/i,
    three_point_pct: /\b(?:three[- ]point percentage|3p%)\b/i,
    free_throw_pct: /\b(?:free throw percentage|ft%)\b/i,
    net_rating: /\bnet (?:rating|rtg)\b/i,
    offensive_rating: /\boffensive (?:rating|rtg)\b/i,
    defensive_rating: /\bdefensive (?:rating|rtg)\b/i
};

function pushNumber(values: Set<number>, value: number) {
    if (Number.isFinite(value))
        values.add(value);
}

function collectTextNumbers(text: string, values: Set<number>) {
    const cleaned = text.replace(SEASON_SPAN_RE, " ");
    for (const match of cleaned.matchAll(MONEY_TOKEN_RE)) {
        const num = Number(match[1].replace(/,/g, ""));
        if (!Number.isFinite(num))
            continue;
        pushNumber(values, num);
        const suffix = (match[2] ?? "").toLowerCase();
        if (suffix.startsWith("b"))
            pushNumber(values, num * 1_000_000_000);
        else if (suffix.startsWith("m"))
            pushNumber(values, num * 1_000_000);
        else if (suffix.startsWith("k"))
            pushNumber(values, num * 1_000);
    }
    for (const match of cleaned.matchAll(PERCENT_TOKEN_RE)) {
        const num = Number(match[1].replace(/,/g, ""));
        if (!Number.isFinite(num))
            continue;
        pushNumber(values, num);
        pushNumber(values, num / 100);
    }
    for (const match of cleaned.matchAll(NUMBER_TOKEN_RE)) {
        const num = Number(match[0].replace(/,/g, ""));
        pushNumber(values, num);
    }
}

function collectStructuredNumbers(node: unknown, values: Set<number>, depth = 0) {
    if (depth > 8 || node === null || node === undefined)
        return;
    if (typeof node === "number") {
        pushNumber(values, node);
        return;
    }
    if (typeof node === "string") {
        if (/^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(node.trim()))
            pushNumber(values, Number(node.replace(/,/g, "")));
        return;
    }
    if (Array.isArray(node)) {
        for (const item of node)
            collectStructuredNumbers(item, values, depth + 1);
        return;
    }
    if (typeof node === "object")
        for (const value of Object.values(node as Record<string, unknown>))
            collectStructuredNumbers(value, values, depth + 1);
}

function submissionNumbers(input: SubmissionShape): Set<number> {
    const values = new Set<number>();
    for (const block of input.blocks)
        collectTextNumbers(block.text, values);
    for (const artifact of input.artifacts ?? [])
        collectStructuredNumbers(artifact, values);
    return values;
}

function numberWordsInSubmission(input: SubmissionShape): Set<number> {
    const out = new Set<number>();
    const text = input.blocks.map(block => block.text.toLowerCase()).join(" ");
    for (const [word, value] of NUMBER_WORDS)
        if (new RegExp(`\\b${word}\\b`, "i").test(text))
            out.add(value);
    return out;
}

function hasNumber(values: Set<number>, target: number, scaled: boolean): boolean {
    for (const value of values) {
        if (numbersClose(value, target))
            return true;
        if (!scaled || value === 0 || target === 0)
            continue;
        if (numbersClose(value * 1_000, target) || numbersClose(value, target * 1_000)
            || numbersClose(value * 1_000_000, target) || numbersClose(value, target * 1_000_000))
            return true;
    }
    return false;
}

function seasonsInQuestion(question: string): string[] {
    const out: string[] = [];
    for (const match of question.matchAll(/\b((?:19|20)\d{2})\s*[-/–—]\s*(\d{2})\b/g)) {
        if (Number(match[2]) === (Number(match[1]) + 1) % 100)
            out.push(`${match[1]}-${match[2]}`);
    }
    return [...new Set(out)];
}

function stipulatedCapConstant(question: string, label: RegExp): boolean {
    const lower = question.toLowerCase();
    for (const match of lower.matchAll(/(?:\$\s*)?[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*(?:m|million|b|billion)?/g)) {
        if (!/[$mb]|\bmillion\b|\bbillion\b|\./i.test(match[0]))
            continue;
        const index = match.index ?? 0;
        const window = lower.slice(Math.max(0, index - 90), Math.min(lower.length, index + match[0].length + 90));
        if (label.test(window))
            return true;
    }
    return false;
}

function capDemands(question: string): Set<CapFigure["kind"]> {
    const out = new Set<CapFigure["kind"]>();
    if (!FIGURE_CONTEXT_RE.test(question))
        return out;
    const lower = question.toLowerCase();
    if (/\b(?:payroll|committed\s+(?:salary|payroll)|team\s+salary|total\s+salary)\b/i.test(question))
        out.add("payroll");
    if (/\b(?:first[-\s]+apron|apron\s*(?:1|one))\b/i.test(question) && !stipulatedCapConstant(question, /first[-\s]+apron|apron\s*(?:1|one)/i))
        out.add("apron1");
    if (/\b(?:second[-\s]+apron|apron\s*(?:2|two))\b/i.test(question) && !stipulatedCapConstant(question, /second[-\s]+apron|apron\s*(?:2|two)/i))
        out.add("apron2");
    if (/\b(?:salary\s+cap|cap\s+line)\b/i.test(question) && !/\bcap\s+(?:space|room)\b/i.test(question) && !stipulatedCapConstant(question, /salary\s+cap|cap\s+line/i))
        out.add("cap");
    if (/\b(?:luxury\s+tax|tax\s+line)\b/i.test(question) && !stipulatedCapConstant(question, /luxury\s+tax|tax\s+line/i))
        out.add("tax");
    const magnitudeRoomAsk = /\b(?:room|space|headroom|margin)\b|\bhow\s+much\b/i.test(question);
    if (/\b(?:first[-\s]+apron|apron\s*(?:1|one))\b/i.test(question) && magnitudeRoomAsk)
        out.add("room_apron1");
    if (/\b(?:second[-\s]+apron|apron\s*(?:2|two))\b/i.test(question) && magnitudeRoomAsk)
        out.add("room_apron2");
    if (lower.includes("apron audit")) {
        out.add("payroll");
        out.add("apron1");
    }
    return out;
}

function formatValue(value: number, money: boolean): string {
    if (!money)
        return String(Number(value.toFixed(6)));
    return `$${Math.round(value).toLocaleString("en-US")} (${Math.round(value)})`;
}

function compatibleSeason<T extends { season?: string }>(figure: T, seasons: readonly string[]): boolean {
    return seasons.length === 0 || figure.season === undefined || seasons.includes(figure.season);
}

function uniqueValues<T extends { value: number }>(figures: readonly T[]): number[] {
    const values: number[] = [];
    for (const figure of figures)
        if (!values.some(value => numbersClose(value, figure.value)))
            values.push(figure.value);
    return values;
}

function capLabel(kind: CapFigure["kind"]): string {
    return {
        payroll: "payroll",
        cap: "salary cap line",
        tax: "luxury tax line",
        apron1: "first apron",
        apron2: "second apron",
        room_apron1: "room relative to the first apron",
        room_apron2: "room relative to the second apron"
    }[kind];
}

function properEntities(text: string): string[] {
    return [...new Set((text.match(/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3}\b/g) ?? [])
        .filter(token => !/^(?:What|How|Exact|Exactly|The|This|That|Current|Season|NBA|Compare|Rank|List)$/.test(token))
        .map(token => normalizeEntityText(token))
        .filter(token => token.length >= 4))];
}

function rowsMatchingEntity(rows: readonly EvidenceRow[], entities: readonly string[]): EvidenceRow[] {
    if (entities.length === 0)
        return [];
    return rows.filter(row => {
        if (!row.entity)
            return false;
        return entities.some(entity => row.entity!.includes(entity) || entity.includes(row.entity!));
    });
}

function statDemands(question: string): string[] {
    if (!/\b(?:exact|exactly|what(?:'s| is| was)|how many|how much)\b/i.test(question))
        return [];
    return Object.entries(STAT_TERMS).filter(([, pattern]) => pattern.test(question)).map(([metric]) => metric);
}

function countDemand(question: string): CountDemand | undefined {
    const match = COUNT_DEMAND_RE.exec(question);
    if (!match)
        return undefined;
    return { noun: match[1].trim().toLowerCase().replace(/\s+/g, " ") };
}

function nounMatchesKey(noun: string, key: string): boolean {
    const keyText = key.toLowerCase().replace(/_/g, " ");
    const tokens = noun.split(" ").filter(token => token.length > 2 && !/^(?:are|were|did|do|the|a|an|of|in|on|for)$/.test(token));
    if (tokens.length === 0)
        return false;
    return tokens.some(token => keyText.includes(token) || keyText.includes(token.replace(/s$/, "")));
}

function flagFor(label: string, values: readonly number[], refs: readonly string[], money: boolean): string {
    const shown = values.slice(0, 4).map(value => formatValue(value, money)).join(", ");
    const suffix = values.length > 4 ? ` and ${values.length - 4} more` : "";
    return `dropped_retrieved_figures: ${label} — retrieved evidence already carries ${shown}${suffix} (refs ${[...new Set(refs)].slice(0, 4).join(", ")}), but neither prose nor artifact payloads carry the demanded figure; restore the exact retrieved figure instead of pruning it under audit pressure`;
}

export function auditDroppedRetrievedFigures(
    question: string | undefined,
    input: SubmissionShape,
    sources: readonly SourceRecord[]
): string[] {
    if (!question || QUALITATIVE_NEGATIVE_RE.test(question))
        return [];
    const index = buildSemanticEvidenceIndex(sources);
    if (index.rows.length === 0 && index.capFigures.length === 0 && index.countFigures.length === 0)
        return [];
    const numbers = submissionNumbers(input);
    const wordNumbers = numberWordsInSubmission(input);
    const seasons = seasonsInQuestion(question);
    const flags: string[] = [];
    for (const kind of capDemands(question)) {
        const figures = index.capFigures.filter(figure => figure.kind === kind && compatibleSeason(figure, seasons));
        const values = uniqueValues(figures);
        if (values.length === 0)
            continue;
        if (!values.some(value => hasNumber(numbers, value, true) || (kind.startsWith("room_") && hasNumber(numbers, Math.abs(value), true))))
            flags.push(flagFor(capLabel(kind), values, figures.map(figure => figure.ref), true));
    }
    const entities = properEntities(question);
    const entityRows = rowsMatchingEntity(index.rows, entities);
    for (const metric of statDemands(question)) {
        const matchingMetric = index.rows.filter(row => row.values.some(value => value.metric === metric));
        const candidates = entityRows.length > 0
            ? entityRows.filter(row => row.values.some(value => value.metric === metric))
            : matchingMetric.length === 1 ? matchingMetric : [];
        const rows = candidates.filter(row => compatibleSeason(row, seasons));
        const values = uniqueValues(rows.flatMap(row => row.values.filter(value => value.metric === metric)));
        if (values.length === 0)
            continue;
        const percentMetric = /shooting|pct/.test(metric);
        if (!values.some(value => hasNumber(numbers, value, percentMetric)))
            flags.push(flagFor(`${metric.replace(/_/g, " ")} figure`, values, rows.map(row => row.ref), false));
    }
    const count = countDemand(question);
    if (count) {
        const strong = index.countFigures.filter(figure => figure.strong && compatibleSeason(figure, seasons));
        const nounMatched = strong.filter(figure => nounMatchesKey(count.noun, figure.key));
        const pool = nounMatched.length > 0 ? nounMatched : uniqueValues(strong).length === 1 ? strong : [];
        const values = uniqueValues(pool);
        if (values.length > 0 && !values.some(value => hasNumber(numbers, value, false) || wordNumbers.has(value)))
            flags.push(flagFor(`explicit count of ${count.noun}`, values, pool.map(figure => figure.ref), false));
    }
    if (RECORD_ASK_RE.test(question)) {
        const recordRows = (entityRows.length > 0 ? entityRows : index.rows.length === 1 ? index.rows : [])
            .filter(row => compatibleSeason(row, seasons));
        for (const metric of ["wins", "losses"]) {
            const rows = recordRows.filter(row => row.values.some(value => value.metric === metric));
            const values = uniqueValues(rows.flatMap(row => row.values.filter(value => value.metric === metric)));
            if (values.length > 0 && !values.some(value => hasNumber(numbers, value, false) || wordNumbers.has(value)))
                flags.push(flagFor(`${metric} in the requested record`, values, rows.map(row => row.ref), false));
        }
    }
    return flags.slice(0, 6);
}
