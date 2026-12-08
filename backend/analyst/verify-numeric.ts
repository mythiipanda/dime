import { sourceResult, type SourceRecord } from "./python-tools.js";

export type ScaleClass = "money" | "percent" | "bare";

export type EvidenceEntry = {
    value: number;
    key?: string;
    rowText?: string;
};

export const NUMERIC_AUDIT_POLICY = {
    supported_collisions: [
        "rounding-tolerance: exact-scale figures within 0.051 absolute or 0.2 percent relative are one figure",
        "percent-encoding: percent-bearing prose matches ratio-or-percent-scale evidence through the explicit num and num/100 expansion",
        "money-suffix: dollar-bearing prose matches K/M/B-suffix-expanded evidence magnitudes",
        "unattributed-evidence: values with no column or row provenance cannot be semantically disproven and match by value alone",
        "unbound-claim: claims whose context names no known metric family cannot be cross-metric rejected",
        "unknown-column: evidence columns outside the metric taxonomy cannot be cross-metric rejected",
        "entityless-evidence: entity binding only constrains matches when the claimed entity appears in some evidence row"
    ],
    rejected_collisions: [
        "bare-scale-shift: unit-less figures never verify against evidence at a x100/x1e3/x1e6-shifted scale",
        "cross-metric: the claim context names a metric family and the only matching evidence column is a different known family",
        "cross-entity: the claim names an entity present in evidence rows but the only matching values sit in rows labeled by a different proper-name entity"
    ]
} as const;

export function numbersClose(a: number, b: number): boolean {
    const diff = Math.abs(a - b);
    if (diff <= 0.051)
        return true;
    return diff <= Math.max(Math.abs(a), Math.abs(b)) * 0.002;
}

export function classifyClaimScale(raw: string): ScaleClass {
    if (/%/.test(raw))
        return "percent";
    if (/\$/.test(raw))
        return "money";
    return "bare";
}

const SCALE_SHIFTS_BY_CLASS: Record<ScaleClass, number[]> = {
    money: [1e3, 1e6],
    percent: [100],
    bare: []
};

export function numbersCloseScaled(a: number, b: number): boolean {
    if (numbersClose(a, b))
        return true;
    if (a === 0 || b === 0)
        return false;
    for (const shift of [100, 1e3, 1e6])
        if (numbersClose(a * shift, b) || numbersClose(a, b * shift))
            return true;
    return false;
}

export function claimValueMatchesEvidence(scaleClass: ScaleClass, claimValue: number, evidenceValue: number): boolean {
    if (numbersClose(claimValue, evidenceValue))
        return true;
    if (claimValue === 0 || evidenceValue === 0)
        return false;
    for (const shift of SCALE_SHIFTS_BY_CLASS[scaleClass])
        if (numbersClose(claimValue * shift, evidenceValue) || numbersClose(claimValue, evidenceValue * shift))
            return true;
    return false;
}

type MetricFamily = {
    family: string;
    keyRe: RegExp;
    textRe: RegExp;
};

const METRIC_FAMILIES: MetricFamily[] = [
    { family: "points", keyRe: /^(?:pts|points|ppg|_?pts_)/i, textRe: /\b(?:points|ppg|pts|scoring)\b/i },
    { family: "rebounds", keyRe: /^(?:reb|rebounds?|trb|oreb|dreb|rpg)/i, textRe: /\b(?:rebounds?|rebounding|rpg|oreb|dreb)\b/i },
    { family: "assists", keyRe: /^(?:ast|assists?|apg)/i, textRe: /\b(?:assists?|apg|ast)\b/i },
    { family: "steals", keyRe: /^(?:stl|steals?|spg)/i, textRe: /\b(?:steals?|spg)\b/i },
    { family: "blocks", keyRe: /^(?:blk|blocks?|bpg)/i, textRe: /\b(?:blocks?|bpg)\b/i },
    { family: "turnovers", keyRe: /^(?:tov|turnovers?|to)/i, textRe: /\b(?:turnovers?|tov)\b/i },
    { family: "minutes", keyRe: /^(?:min|minutes|mpg|mins)/i, textRe: /\b(?:minutes|mpg)\b/i },
    { family: "games", keyRe: /^(?:gp|games|g)$|^(?:games_played)/i, textRe: /\b(?:games played|games)\b/i },
    { family: "true_shooting", keyRe: /^(?:ts|ts_pct|true_shooting)/i, textRe: /\b(?:true shooting|ts%)\b/i },
    { family: "field_goal_pct", keyRe: /^(?:fg_pct|fgp|field_goal)/i, textRe: /\b(?:field goal (?:percentage|pct)|fg%)\b/i },
    { family: "three_pt", keyRe: /^(?:fg3|3p|three|tp)/i, textRe: /\b(?:three[- ]point|3p%?|threes)\b/i },
    { family: "free_throw", keyRe: /^(?:ft|fta|ftm|ft_pct|free_throw)/i, textRe: /\b(?:free throws?|ft%|fta|ftm)\b/i },
    { family: "salary", keyRe: /^(?:salary|cap_hit|contract|payroll|cap)/i, textRe: /\b(?:salary|salaries|cap hit|contract|payroll)\b/i },
    { family: "usage", keyRe: /^(?:usg|usage)/i, textRe: /\b(?:usage|usg%)\b/i },
    { family: "net_rating", keyRe: /^(?:net_rating|netrtg|net_rtg)/i, textRe: /\bnet (?:rating|rtg)\b/i },
    { family: "off_rating", keyRe: /^(?:off_rating|ortg|off_rtg)/i, textRe: /\boffensive (?:rating|rtg)\b/i },
    { family: "def_rating", keyRe: /^(?:def_rating|drtg|def_rtg)/i, textRe: /\bdefensive (?:rating|rtg)\b/i },
    { family: "wins", keyRe: /^(?:wins?|w)$/, textRe: /\bwins?\b/i },
    { family: "losses", keyRe: /^(?:losses|l)$/, textRe: /\blosses\b/i },
    { family: "win_pct", keyRe: /^(?:win_pct|w_pct|winpct)/i, textRe: /\b(?:win(?:ning)? percentage|win%)\b/i },
    { family: "plus_minus", keyRe: /^(?:plus_minus|pm|plusminus)/i, textRe: /\bplus[- ]minus\b/i }
];

export function metricFamilyOfColumnKey(key: string): string | null {
    const normalized = key.toLowerCase().replace(/[\s-]+/g, "_");
    for (const metric of METRIC_FAMILIES)
        if (metric.keyRe.test(normalized))
            return metric.family;
    return null;
}

export function metricFamiliesInContext(context: string): Set<string> {
    const families = new Set<string>();
    for (const metric of METRIC_FAMILIES)
        if (metric.textRe.test(context))
            families.add(metric.family);
    return families;
}

const PROPER_NAME_RE = /(?:[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)/g;

export function properNamesInText(text: string): string[] {
    return (text.match(PROPER_NAME_RE) ?? []).filter(token => token.length > 5).map(token => token.toLowerCase());
}

function rowTextOfRecord(record: Record<string, unknown>): string {
    const parts: string[] = [];
    for (const value of Object.values(record))
        if (typeof value === "string")
            parts.push(value);
    return parts.join(" ");
}

const NUMERIC_TEXT_RE = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;
const EMBEDDED_NUMBER_RE = /(?<![\w.])[-+]?(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)(?!\w|\.\d)/g;
const SEASON_SPAN_RE = /\b(?:19|20)\d{2}\s*[-/–—]\s*\d{2,4}\b/g;

function embeddedEvidenceNumbers(value: string): number[] {
    const out: number[] = [];
    for (const match of value.replace(SEASON_SPAN_RE, " ").matchAll(EMBEDDED_NUMBER_RE)) {
        const num = Number(match[0].replace(/,/g, ""));
        if (Number.isFinite(num))
            out.push(num);
    }
    return out;
}

function evidenceNumber(value: unknown): number | null {
    if (typeof value === "number" && Number.isFinite(value))
        return value;
    if (typeof value === "string" && NUMERIC_TEXT_RE.test(value.trim())) {
        const num = Number(value.replace(/,/g, ""));
        if (Number.isFinite(num))
            return num;
    }
    return null;
}

export function collectEvidenceEntries(node: unknown, entries: EvidenceEntry[], key?: string, rowText?: string, depth = 0): void {
    if (node === null || node === undefined || depth > 8)
        return;
    const direct = evidenceNumber(node);
    if (direct !== null) {
        entries.push(key !== undefined || rowText !== undefined ? { value: direct, key, rowText } : { value: direct });
        return;
    }
    if (typeof node === "string") {
        for (const value of embeddedEvidenceNumbers(node))
            entries.push({ value });
        return;
    }
    if (Array.isArray(node)) {
        const objectItems = node.filter(item => item !== null && typeof item === "object" && !Array.isArray(item));
        const rowLike = objectItems.length > 0 && objectItems.length >= node.length / 2;
        for (const item of node) {
            if (rowLike && item !== null && typeof item === "object" && !Array.isArray(item)) {
                const text = rowTextOfRecord(item as Record<string, unknown>);
                for (const [field, fieldValue] of Object.entries(item as Record<string, unknown>))
                    collectEvidenceEntries(fieldValue, entries, field, text || rowText, depth + 1);
            }
            else {
                collectEvidenceEntries(item, entries, key, rowText, depth + 1);
            }
        }
        return;
    }
    if (typeof node === "object") {
        for (const [field, fieldValue] of Object.entries(node as Record<string, unknown>))
            collectEvidenceEntries(fieldValue, entries, rowText === undefined ? field : key ?? field, rowText, depth + 1);
    }
}

export function collectSourceEvidenceEntries(sources: readonly SourceRecord[], derivedValues: readonly number[]): EvidenceEntry[] {
    const entries: EvidenceEntry[] = [];
    for (const record of sources) {
        try {
            const result = sourceResult(record);
            if (result.isError)
                continue;
            collectEvidenceEntries(result.structuredContent.result, entries);
        }
        catch {
        }
    }
    for (const value of derivedValues)
        entries.push({ value });
    return entries;
}

export type EntityRowIndex = {
    boundEntities: readonly string[];
};

export function buildEntityRowIndex(entries: readonly EvidenceEntry[], claimEntities: readonly string[]): EntityRowIndex {
    const rowTexts = entries.map(entry => (entry.rowText ?? "").toLowerCase()).filter(text => text.length > 0);
    const bound = claimEntities.filter(entity => rowTexts.some(text => text.includes(entity)));
    return { boundEntities: bound };
}

function rowLabeledByOtherEntity(rowText: string | undefined, claimEntities: readonly string[]): boolean {
    if (!rowText)
        return false;
    const lower = rowText.toLowerCase();
    if (claimEntities.some(entity => lower.includes(entity)))
        return false;
    return properNamesInText(rowText).length > 0;
}

export function claimSupportedByEntries(
    claim: { values: number[]; raw: string; context: string },
    entries: readonly EvidenceEntry[]
): boolean {
    const scaleClass = classifyClaimScale(claim.raw);
    const claimFamilies = metricFamiliesInContext(claim.context);
    const claimEntities = properNamesInText(claim.context);
    const { boundEntities } = buildEntityRowIndex(entries, claimEntities);
    for (const value of claim.values) {
        for (const entry of entries) {
            if (!claimValueMatchesEvidence(scaleClass, value, entry.value))
                continue;
            if (entry.key && claimFamilies.size > 0) {
                const keyFamily = metricFamilyOfColumnKey(entry.key);
                if (keyFamily !== null && !claimFamilies.has(keyFamily))
                    continue;
            }
            if (boundEntities.length > 0 && rowLabeledByOtherEntity(entry.rowText, claimEntities))
                continue;
            return true;
        }
    }
    return false;
}

export function resolveMirrorValue(
    exactValues: readonly number[],
    siblingValues: readonly number[],
    percentClaim = false
): number | null {
    if (exactValues.length === 0)
        return null;
    const siblings = siblingValues.filter(value => Number.isFinite(value));
    if (siblings.length === 0)
        return exactValues[0];
    const ratioScale = siblings.every(value => Math.abs(value) <= 1.5);
    const percentScale = siblings.every(value => Math.abs(value) > 1.5);
    if (ratioScale) {
        const ratioCandidate = exactValues.find(value => Math.abs(value) <= 1.5);
        if (ratioCandidate !== undefined)
            return ratioCandidate;
        return percentClaim ? null : exactValues[0];
    }
    if (percentScale) {
        const percentCandidate = exactValues.find(value => Math.abs(value) > 1.5);
        if (percentCandidate !== undefined)
            return percentCandidate;
        return percentClaim ? null : exactValues[0];
    }
    return exactValues[0];
}
