export function finiteNumber(value: unknown): number | null {
    return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export type StatMetricKey =
    | "points_per_game" | "rebounds_per_game" | "assists_per_game" | "steals_per_game" | "blocks_per_game" | "minutes_per_game"
    | "total_points" | "total_rebounds" | "total_assists" | "total_steals" | "total_blocks" | "total_minutes"
    | "games_played" | "field_goal_percentage" | "three_point_percentage" | "free_throw_percentage" | "effective_field_goal_percentage"
    | "true_shooting" | "usage_rate" | "offensive_rating" | "defensive_rating" | "net_rating"
    | "wins" | "losses" | "win_percentage" | "pace" | "pie";

export type StatMetricSpec = {
    key: StatMetricKey;
    label: string;
    terms: string[];
};

const SIMPLE_STAT_METRICS: StatMetricSpec[] = [
    { key: "points_per_game", label: "points per game", terms: ["points per game", "ppg", "scoring average", "scoring"] },
    { key: "rebounds_per_game", label: "rebounds per game", terms: ["rebounds per game", "rpg", "rebounding average", "rebounding"] },
    { key: "assists_per_game", label: "assists per game", terms: ["assists per game", "apg", "playmaking average"] },
    { key: "steals_per_game", label: "steals per game", terms: ["steals per game", "spg"] },
    { key: "blocks_per_game", label: "blocks per game", terms: ["blocks per game", "bpg"] },
    { key: "minutes_per_game", label: "minutes per game", terms: ["minutes per game", "mpg"] },
    { key: "total_points", label: "total points", terms: ["total points", "points total", "points"] },
    { key: "total_rebounds", label: "total rebounds", terms: ["total rebounds", "rebounds total", "rebounds"] },
    { key: "total_assists", label: "total assists", terms: ["total assists", "assists total", "assists"] },
    { key: "total_steals", label: "total steals", terms: ["total steals", "steals total", "steals"] },
    { key: "total_blocks", label: "total blocks", terms: ["total blocks", "blocks total", "blocks"] },
    { key: "total_minutes", label: "total minutes", terms: ["total minutes", "minutes total", "minutes"] },
    { key: "games_played", label: "games played", terms: ["games played", "games"] },
    { key: "field_goal_percentage", label: "field goal percentage", terms: ["field goal percentage", "field goal pct", "fg%", "fg pct"] },
    { key: "three_point_percentage", label: "three-point percentage", terms: ["three point percentage", "three-point percentage", "three point pct", "three-point pct", "3p%", "3pt%", "3p pct"] },
    { key: "free_throw_percentage", label: "free throw percentage", terms: ["free throw percentage", "free throw pct", "ft%", "ft pct"] },
    { key: "effective_field_goal_percentage", label: "effective field goal percentage", terms: ["effective field goal percentage", "efg%", "efg"] },
    { key: "true_shooting", label: "true shooting percentage", terms: ["true shooting percentage", "true shooting", "ts%", "ts pct"] },
    { key: "usage_rate", label: "usage rate", terms: ["usage rate", "usg%", "usage"] },
    { key: "offensive_rating", label: "offensive rating", terms: ["offensive rating", "ortg", "offensive rtg"] },
    { key: "defensive_rating", label: "defensive rating", terms: ["defensive rating", "drtg", "defensive rtg"] },
    { key: "net_rating", label: "net rating", terms: ["net rating", "net rtg", "netrtg"] },
    { key: "wins", label: "wins", terms: ["wins", "win total", "win"] },
    { key: "losses", label: "losses", terms: ["losses", "loss total", "loss", "lose"] },
    { key: "win_percentage", label: "win percentage", terms: ["win percentage", "win pct", "win%", "winning percentage"] },
    { key: "pace", label: "pace", terms: ["pace"] },
    { key: "pie", label: "PIE", terms: ["pie"] },
];

export const STAT_METRIC_BY_KEY = new Map(SIMPLE_STAT_METRICS.map(spec => [spec.key, spec]));

function escapedTerm(term: string): string {
    return term.replace(/[.*+?^${}()|[\]\\%]/g, "\\$&");
}

function statTermRegex(term: string): RegExp {
    return new RegExp(`(?<![\\w%+/-])${escapedTerm(term)}(?![\\w%+/-])`, "gi");
}

type MetricMatch = { key: StatMetricKey; start: number; end: number };

export function statMetricMatches(text: string): StatMetricKey[] {
    const candidates: MetricMatch[] = [];
    for (const spec of SIMPLE_STAT_METRICS) {
        for (const term of spec.terms) {
            for (const match of text.matchAll(statTermRegex(term))) {
                const start = match.index ?? 0;
                candidates.push({ key: spec.key, start, end: start + match[0].length });
            }
        }
    }
    const chosen: MetricMatch[] = [];
    for (const candidate of [...candidates].sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start)) {
        if (!chosen.some(existing => candidate.start < existing.end && existing.start < candidate.end))
            chosen.push(candidate);
    }
    const keys: StatMetricKey[] = [];
    for (const match of chosen.sort((a, b) => a.start - b.start))
        if (!keys.includes(match.key))
            keys.push(match.key);
    return keys;
}

export function questionSeasonLabels(question: string): string[] {
    const labels: string[] = [];
    for (const match of question.matchAll(/\b((?:19|20)\d{2})-(\d{2})\b/g)) {
        const start = Number(match[1]);
        if ((start + 1) % 100 !== Number(match[2]))
            continue;
        const label = `${match[1]}-${match[2]}`;
        if (!labels.includes(label))
            labels.push(label);
    }
    return labels;
}

export function percentageMetric(metric: StatMetricKey): boolean {
    return metric === "field_goal_percentage" || metric === "three_point_percentage" || metric === "free_throw_percentage"
        || metric === "effective_field_goal_percentage" || metric === "true_shooting" || metric === "usage_rate" || metric === "win_percentage";
}

export function deterministicCompositionNote(kind: string, ref: string): string {
    return `deterministic-composition: ${kind} evidence ${ref || "unlabeled-ref"} was complete and verified, so the host composed the submission without another model turn`;
}

export function decimalString(value: number, scale = 0): string {
    const normalized = Object.is(value, -0) ? 0 : value;
    const exponentParts = String(normalized).split(/e/i);
    const coefficient = exponentParts[0] ?? "0";
    const exponent = Number(exponentParts[1] ?? "0") + scale;
    const negative = coefficient.startsWith("-");
    const unsigned = negative ? coefficient.slice(1) : coefficient;
    const decimalParts = unsigned.split(".");
    const integerPart = decimalParts[0] ?? "0";
    const fractionPart = decimalParts[1] ?? "";
    const digits = `${integerPart}${fractionPart}`;
    const point = integerPart.length + exponent;
    let text: string;
    if (point <= 0)
        text = `0.${"0".repeat(-point)}${digits}`;
    else if (point >= digits.length)
        text = `${digits}${"0".repeat(point - digits.length)}`;
    else
        text = `${digits.slice(0, point)}.${digits.slice(point)}`;
    text = text.replace(/^0+(?=\d)/, "");
    if (text.includes("."))
        text = text.replace(/0+$/, "").replace(/\.$/, "");
    return `${negative ? "-" : ""}${text}`;
}

export function uniqueColumns(columns: (string | undefined)[]): string[] {
    return [...new Set(columns.filter((column): column is string => typeof column === "string" && column.length > 0))];
}
