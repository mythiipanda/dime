type ArtifactColumn = {
    key?: unknown;
    label?: unknown;
};

const SCORING_RATE_RE = /\bppg\b|\bpoints?\s+per\s+game\b|\bper-game\s+scoring\b|\bscoring\s+average\b/i;
const TOTAL_SCORING_RE = /\btotal\s+points\b|\bpoints?\s+total\b|\btotal\s+scoring\b|\bseason\s+totals?\b/i;
const SCORING_BOARD_RE = /\bscoring\s+(?:leaders?|leaderboards?)\b|\btop\s+(?:[a-z0-9]+\s+){0,3}scorers?\b|\bleading\s+scorers?\b|\bnba\s+scorers?\b|\bleague\s+scoring\b|\bscoring\s+race\b/i;

function compactName(value: unknown): string {
    return typeof value === "string" ? value.toLowerCase().replace(/[^a-z0-9]+/g, "") : "";
}

function columnNames(column: ArtifactColumn): string[] {
    return [compactName(column.key), compactName(column.label)];
}

function isScoringRateColumn(column: ArtifactColumn): boolean {
    return columnNames(column).some(name => ["ppg", "pointspergame", "ptspergame", "ptsg", "pointsgame", "ptsgame", "scoringaverage"].includes(name));
}

function isTotalPointsColumn(column: ArtifactColumn): boolean {
    return columnNames(column).some(name => ["pts", "points", "totalpoints", "totalpts", "pointstotal", "seasonpoints"].includes(name));
}

function isPlayerColumn(column: ArtifactColumn): boolean {
    return columnNames(column).some(name => ["player", "playername", "name", "scorer"].includes(name));
}

function isRankColumn(column: ArtifactColumn): boolean {
    const raw = [column.key, column.label].some(value => typeof value === "string" && value.trim() === "#");
    return raw || columnNames(column).some(name => ["rank", "rk"].includes(name));
}

function findColumn(columns: ArtifactColumn[], predicate: (column: ArtifactColumn) => boolean): number {
    return columns.findIndex(column => predicate(column));
}

function rowCell(row: unknown, key: string, index: number): unknown {
    if (Array.isArray(row))
        return row[index];
    if (row !== null && typeof row === "object")
        return (row as Record<string, unknown>)[key];
    return undefined;
}

function numericCell(value: unknown): number | null {
    if (typeof value === "number" && Number.isFinite(value))
        return value;
    if (typeof value === "string") {
        const normalized = value.trim().replace(/,/g, "");
        if (/^-?\d+(?:\.\d+)?$/.test(normalized))
            return Number(normalized);
    }
    return null;
}

function columnValues(rows: unknown[], columns: ArtifactColumn[], index: number): Array<number | null> {
    const key = typeof columns[index].key === "string" ? columns[index].key as string : "";
    return rows.map(row => numericCell(rowCell(row, key, index)));
}

function sortableValue(value: number | null): number {
    return value ?? Number.NEGATIVE_INFINITY;
}

function isDescending(values: Array<number | null>): boolean {
    for (let index = 1; index < values.length; index += 1) {
        if (sortableValue(values[index]) > sortableValue(values[index - 1]) + 1e-9)
            return false;
    }
    return true;
}

function strictlyDescending(values: Array<number | null>): boolean {
    if (!isDescending(values))
        return false;
    for (let index = 1; index < values.length; index += 1) {
        if (sortableValue(values[index]) < sortableValue(values[index - 1]) - 1e-9)
            return true;
    }
    return false;
}

function positionalRanks(rows: unknown[], columns: ArtifactColumn[], index: number): boolean {
    return columnValues(rows, columns, index).every((value, rowIndex) => value === rowIndex + 1);
}

function writeCell(row: unknown, key: string, index: number, value: number): unknown {
    if (Array.isArray(row)) {
        const copy = [...row];
        copy[index] = value;
        return copy;
    }
    return { ...(row as Record<string, unknown>), [key]: value };
}

export function scoringRateIsHeadline(text: string): boolean {
    const rate = SCORING_RATE_RE.exec(text);
    const total = TOTAL_SCORING_RE.exec(text);
    if (rate && total)
        return rate.index < total.index;
    if (rate)
        return true;
    if (total)
        return false;
    return SCORING_BOARD_RE.test(text);
}

export function orderScoringLeaderboardArtifact(
    artifact: Record<string, unknown>,
    proseContext: string
): Record<string, unknown> {
    if (artifact.kind !== "table" || !Array.isArray(artifact.columns) || !Array.isArray(artifact.rows))
        return artifact;
    const title = typeof artifact.title === "string" ? artifact.title : "";
    if (!scoringRateIsHeadline(`${title}\n${proseContext}`))
        return artifact;
    const columns = artifact.columns as ArtifactColumn[];
    const rows = artifact.rows as unknown[];
    if (columns.length === 0 || rows.length < 2)
        return artifact;
    const rateIndex = findColumn(columns, isScoringRateColumn);
    const playerIndex = findColumn(columns, isPlayerColumn);
    if (rateIndex < 0 || playerIndex < 0)
        return artifact;
    const rankIndex = findColumn(columns, isRankColumn);
    const totalIndex = findColumn(columns, isTotalPointsColumn);
    const totalOrdered = totalIndex >= 0 && strictlyDescending(columnValues(rows, columns, totalIndex));
    if (rankIndex < 0 && !totalOrdered)
        return artifact;
    const rateValues = columnValues(rows, columns, rateIndex);
    if (rateValues.filter(value => value !== null).length < 2 || isDescending(rateValues))
        return artifact;
    const ordered = rows
        .map((row, index) => ({ row, index, value: sortableValue(rateValues[index]) }))
        .sort((a, b) => b.value - a.value || a.index - b.index)
        .map(entry => entry.row);
    if (rankIndex < 0 || !positionalRanks(rows, columns, rankIndex))
        return { ...artifact, rows: ordered };
    const rankKey = typeof columns[rankIndex].key === "string" ? columns[rankIndex].key as string : "";
    return {
        ...artifact,
        rows: ordered.map((row, index) => writeCell(row, rankKey, rankIndex, index + 1))
    };
}
