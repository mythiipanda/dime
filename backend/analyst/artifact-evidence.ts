import { objectValue, type SourceRecord } from "./python-tools.js";
import { numbersClose } from "./verify-numeric.js";
import { buildSemanticEvidenceIndex, canonicalMetricName, normalizeEntityText, type CapFigure, type EvidenceRow, type SemanticEvidenceIndex } from "./semantic-evidence.js";

type SelectorShape = {
    rows?: readonly number[];
    columns?: readonly string[];
};

type EvidenceSourceEntry = {
    record: SourceRecord;
    data: Record<string, unknown>;
    selector?: SelectorShape;
};

type ArtifactColumn = {
    key: string;
    label: string;
    numeric: boolean;
    position: number;
};

const DERIVED_COLUMN_RE = /\b(?:total|sum|combined|average|mean|delta|difference|share|percent of|rank|margin|room|space|projected|change|delta|spread|weighted|per-?36|per-?100)\b/i;
const ENTITY_COLUMN_RE = /player|team|name|entity|lineup|unit/i;
const MEASURE_COLUMN_RE = /measure|line|metric|item|threshold|category/i;

function finiteNumber(value: unknown): number | undefined {
    if (typeof value === "number" && Number.isFinite(value))
        return value;
    if (typeof value === "string" && /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%?$/.test(value.trim().replace(/^\$/, ""))) {
        const parsed = Number(value.trim().replace(/^\$/, "").replace(/%$/, "").replace(/,/g, ""));
        if (Number.isFinite(parsed))
            return parsed;
    }
    return undefined;
}

function tableColumns(artifact: Record<string, unknown>): ArtifactColumn[] {
    if (!Array.isArray(artifact.columns))
        return [];
    return artifact.columns.flatMap((raw, position) => {
        const column = objectValue(raw);
        if (!column || typeof column.key !== "string")
            return [];
        return [{
            key: column.key,
            label: typeof column.label === "string" ? column.label : column.key,
            numeric: column.numeric === true,
            position
        }];
    });
}

function tableCell(row: unknown, column: ArtifactColumn): unknown {
    if (Array.isArray(row))
        return row[column.position];
    return objectValue(row)?.[column.key];
}

function tableRows(artifact: Record<string, unknown>): unknown[] {
    return Array.isArray(artifact.rows) ? artifact.rows : [];
}

function entityColumn(columns: readonly ArtifactColumn[]): ArtifactColumn | undefined {
    return columns.find(column => !column.numeric && ENTITY_COLUMN_RE.test(`${column.key} ${column.label}`))
        ?? columns.find(column => !column.numeric);
}

function numericCell(value: unknown): number | undefined {
    return finiteNumber(value);
}

function normalizedKey(value: unknown): string {
    return String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function declaresMillions(text: string): boolean {
    return /\$\s*m\b|\busd\s*m\b|\bmillions?\b|\bin\s+m\b/i.test(text);
}

function declaresPercent(text: string): boolean {
    return /%|\bpct\b|\bpercentage\b/i.test(text);
}

function valuesAgree(sourceValue: number, artifactValue: number, sourceUnit: string | undefined, destinationText: string, rawArtifactCell: unknown): boolean {
    const rawText = typeof rawArtifactCell === "string" ? rawArtifactCell : "";
    const millionDeclared = declaresMillions(destinationText) || /\bm(?:illion)?\b/i.test(rawText);
    const percentDeclared = declaresPercent(destinationText) || /%/.test(rawText);
    if ((sourceUnit ?? "").includes("usd_dollars") && millionDeclared)
        return numbersClose(sourceValue / 1_000_000, artifactValue);
    if (numbersClose(sourceValue, artifactValue))
        return true;
    if ((sourceUnit ?? "").includes("usd_millions") && !millionDeclared)
        return numbersClose(sourceValue * 1_000_000, artifactValue);
    if ((sourceUnit ?? "").includes("fraction_0_1") && percentDeclared)
        return numbersClose(sourceValue * 100, artifactValue);
    if ((sourceUnit ?? "").includes("pct_0_100") && /fraction|ratio/i.test(destinationText))
        return numbersClose(sourceValue / 100, artifactValue);
    return false;
}

function sourceRows(data: Record<string, unknown>): Record<string, unknown>[] {
    return Array.isArray(data.rows) ? data.rows.flatMap(row => objectValue(row) ? [objectValue(row)!] : []) : [];
}

function rowEntity(row: Record<string, unknown> | undefined): string {
    if (!row)
        return "";
    for (const [key, value] of Object.entries(row)) {
        if (typeof value === "string" && value.trim() && (ENTITY_COLUMN_RE.test(key) || key.toLowerCase() === "name"))
            return normalizeEntityText(value);
    }
    return "";
}

function artifactRowEntity(row: unknown, column: ArtifactColumn | undefined): string {
    if (!column)
        return "";
    return normalizeEntityText(tableCell(row, column));
}

function sourceColumnMatch(column: ArtifactColumn, candidates: readonly string[]): string | undefined {
    const keyNormalized = normalizedKey(column.key);
    const labelNormalized = normalizedKey(column.label);
    const metric = canonicalMetricName(column.key);
    const exact = candidates.find(candidate => normalizedKey(candidate) === keyNormalized || normalizedKey(candidate) === labelNormalized);
    if (exact)
        return exact;
    const semantic = candidates.filter(candidate => canonicalMetricName(candidate) === metric && metric.length > 2);
    return semantic.length === 1 ? semantic[0] : undefined;
}

function validateSelectedExactCopy(
    artifact: Record<string, unknown>,
    artifactIndex: number,
    entries: readonly EvidenceSourceEntry[],
    index: SemanticEvidenceIndex
): void {
    if (artifact.kind !== "table")
        return;
    const columns = tableColumns(artifact);
    const rows = tableRows(artifact);
    if (columns.length === 0 || rows.length === 0)
        return;
    const entityCol = entityColumn(columns);
    for (const entry of entries) {
        const selectedColumns = entry.selector?.columns;
        if (!selectedColumns || selectedColumns.length === 0)
            continue;
        const evidenceRows = sourceRows(entry.data);
        if (evidenceRows.length === 0)
            continue;
        const selectedRows = entry.selector?.rows ?? evidenceRows.map((_, rowIndex) => rowIndex);
        const sourceSelection = selectedRows.flatMap(rowIndex => evidenceRows[rowIndex] ? [{ row: evidenceRows[rowIndex], rowIndex }] : []);
        if (sourceSelection.length === 0)
            continue;
        for (const column of columns.filter(item => item.numeric || item.position !== entityCol?.position)) {
            const sourceKey = sourceColumnMatch(column, selectedColumns);
            if (!sourceKey)
                continue;
            rows.forEach((artifactRow, artifactRowIndex) => {
                const artifactValue = numericCell(tableCell(artifactRow, column));
                if (artifactValue === undefined)
                    return;
                const wantedEntity = artifactRowEntity(artifactRow, entityCol);
                const entityMatches = wantedEntity
                    ? sourceSelection.filter(candidate => rowEntity(candidate.row) === wantedEntity)
                    : [];
                const candidate = entityMatches.length === 1
                    ? entityMatches[0]
                    : sourceSelection.length === rows.length ? sourceSelection[artifactRowIndex] : undefined;
                if (!candidate)
                    return;
                const sourceValue = finiteNumber(candidate.row[sourceKey]);
                if (sourceValue === undefined)
                    return;
                const evidenceRow = index.rows.find(row => row.ref === entry.record.ref && row.rowIndex === candidate.rowIndex);
                const evidenceValue = evidenceRow?.values.find(value => value.key === sourceKey);
                const context = `${column.key} ${column.label} ${String(artifact.title ?? "")}`;
                if (!valuesAgree(sourceValue, artifactValue, evidenceValue?.unit, context, tableCell(artifactRow, column))) {
                    throw new Error(
                        `semantic artifact evidence: artifacts[${artifactIndex}] row ${artifactRowIndex} column '${column.key}' carries ${artifactValue}, ` +
                        `but source ref ${entry.record.ref} row ${candidate.rowIndex} column '${sourceKey}' carries ${sourceValue}; exact-copy artifact cells must match the selected evidence row with only declared unit conversion`
                    );
                }
            });
        }
    }
}

function capKindFromLabel(value: unknown): CapFigure["kind"] | undefined {
    const text = String(value ?? "").toLowerCase();
    if (/\broom\s+(?:below|under|to)\s+(?:the\s+)?first[-\s]+apron\b/.test(text))
        return "room_apron1";
    if (/\broom\s+(?:below|under|to)\s+(?:the\s+)?second[-\s]+apron\b/.test(text))
        return "room_apron2";
    if (/\bfirst[-\s]+apron\b|\bapron\s*(?:1|one)\b/.test(text))
        return "apron1";
    if (/\bsecond[-\s]+apron\b|\bapron\s*(?:2|two)\b/.test(text))
        return "apron2";
    if (/\bluxury\s+tax\b|\btax\s+line\b/.test(text))
        return "tax";
    if (/\bsalary\s+cap\b|\bcap\s+line\b/.test(text))
        return "cap";
    if ((/\b(?:committed\s+)?payroll\b|\bcommitted\s+salary\b/.test(text)) && !/\broster\b|\bdead\s+money\b/.test(text))
        return "payroll";
    return undefined;
}

function seasonInText(text: string): string | undefined {
    const match = /\b((?:19|20)\d{2})-(\d{2})\b/.exec(text);
    if (!match || Number(match[2]) !== (Number(match[1]) + 1) % 100)
        return undefined;
    return `${match[1]}-${match[2]}`;
}

function artifactSeason(artifact: Record<string, unknown>, row?: unknown): string | undefined {
    if (row !== undefined) {
        const record = objectValue(row);
        if (record) {
            for (const key of ["season", "_season", "cap_season", "capSeason"]) {
                const raw = record[key];
                const direct = seasonInText(String(raw ?? ""));
                if (direct)
                    return direct;
                if (typeof raw === "number" && Number.isInteger(raw) && raw >= 1900 && raw <= 2200)
                    return `${raw - 1}-${String(raw % 100).padStart(2, "0")}`;
            }
        }
        if (Array.isArray(row))
            for (const cell of row) {
                const direct = seasonInText(String(cell ?? ""));
                if (direct)
                    return direct;
            }
    }
    return seasonInText([artifact.title, artifact.subtitle, artifact.footnote].filter(value => typeof value === "string").join(" "));
}

function compatibleCapFigures(figures: readonly CapFigure[], kind: CapFigure["kind"], season: string | undefined): CapFigure[] {
    const scoped = season
        ? figures.filter(figure => figure.kind === kind && (figure.season === undefined || figure.season === season))
        : figures.filter(figure => figure.kind === kind);
    return scoped;
}

function validateCapLines(artifact: Record<string, unknown>, artifactIndex: number, index: SemanticEvidenceIndex): void {
    if (artifact.kind !== "table")
        return;
    const columns = tableColumns(artifact);
    const rows = tableRows(artifact);
    if (columns.length < 2 || rows.length === 0)
        return;
    const measure = columns.find(column => !column.numeric && MEASURE_COLUMN_RE.test(`${column.key} ${column.label}`))
        ?? columns.find(column => !column.numeric);
    const valueColumn = columns.find(column => column.numeric)
        ?? columns.find(column => tableRows(artifact).some(row => numericCell(tableCell(row, column)) !== undefined));
    if (!measure || !valueColumn)
        return;
    rows.forEach((row, rowIndex) => {
        const label = tableCell(row, measure);
        const kind = capKindFromLabel(label);
        if (!kind)
            return;
        const rawValue = tableCell(row, valueColumn);
        const artifactValue = numericCell(rawValue);
        if (artifactValue === undefined)
            return;
        const season = artifactSeason(artifact, row);
        const candidates = compatibleCapFigures(index.capFigures, kind, season);
        const context = `${String(label)} ${valueColumn.key} ${valueColumn.label} ${String(artifact.title ?? "")}`;
        const wrongSeason = season
            ? index.capFigures.filter(figure => figure.kind === kind && figure.season !== undefined && figure.season !== season)
            : [];
        if (candidates.length === 0) {
            if (wrongSeason.some(candidate => valuesAgree(candidate.value, artifactValue, "usd_dollars", context, rawValue)))
                throw new Error(`semantic artifact evidence: artifacts[${artifactIndex}] row ${rowIndex} copies a ${String(label)} figure from a different season than the artifact's ${season}`);
            return;
        }
        const matched = candidates.some(candidate => valuesAgree(candidate.value, artifactValue, "usd_dollars", context, rawValue));
        if (!matched && wrongSeason.some(candidate => valuesAgree(candidate.value, artifactValue, "usd_dollars", context, rawValue)))
            throw new Error(`semantic artifact evidence: artifacts[${artifactIndex}] row ${rowIndex} copies a ${String(label)} figure from a different season than the artifact's ${season}`);
        if (!matched) {
            const expected = [...new Set(candidates.map(candidate => Math.round(candidate.value)))].slice(0, 4).map(value => `$${value.toLocaleString("en-US")}`).join(" or ");
            throw new Error(
                `semantic artifact evidence: artifacts[${artifactIndex}] row ${rowIndex} labels ${artifactValue} as '${String(label)}', ` +
                `but the retrieved canonical ${String(label)} figure is ${expected}; cap-line labels are semantic roles, so swapped apron lines, wrong seasons, or undeclared million-dollar scaling are invalid`
            );
        }
    });
}

function candidateMetricValues(row: EvidenceRow, column: ArtifactColumn): { value: number; unit?: string; key: string }[] {
    const artifactMetric = canonicalMetricName(column.key);
    const keyNormalized = normalizedKey(column.key);
    return row.values.flatMap(value => {
        const exactKey = normalizedKey(value.key) === keyNormalized;
        const sameMetric = value.metric === artifactMetric && artifactMetric.length > 2;
        if (!exactKey && !sameMetric)
            return [];
        return [{ value: value.value, ...(value.unit ? { unit: value.unit } : {}), key: value.key }];
    });
}

function validateLeaderboardRows(artifact: Record<string, unknown>, artifactIndex: number, index: SemanticEvidenceIndex): void {
    if (artifact.kind !== "table")
        return;
    const columns = tableColumns(artifact);
    const rows = tableRows(artifact);
    const entityCol = entityColumn(columns);
    if (!entityCol || rows.length === 0)
        return;
    rows.forEach((row, rowIndex) => {
        const wantedEntity = artifactRowEntity(row, entityCol);
        if (!wantedEntity)
            return;
        const matchingRows = index.rows.filter(evidence => evidence.entity === wantedEntity || (evidence.entity !== undefined && (evidence.entity.includes(wantedEntity) || wantedEntity.includes(evidence.entity))));
        if (matchingRows.length === 0)
            return;
        const season = artifactSeason(artifact, row);
        for (const column of columns) {
            if (column.position === entityCol.position)
                continue;
            const artifactValue = numericCell(tableCell(row, column));
            if (artifactValue === undefined)
                continue;
            if (DERIVED_COLUMN_RE.test(`${column.key} ${column.label}`))
                continue;
            const candidates = matchingRows.flatMap(evidence => candidateMetricValues(evidence, column).map(candidate => ({ ...candidate, season: evidence.season, ref: evidence.ref })));
            if (candidates.length === 0)
                continue;
            const context = `${column.key} ${column.label} ${String(artifact.title ?? "")}`;
            const rawCell = tableCell(row, column);
            const seasonlessOrSame = season ? candidates.filter(candidate => candidate.season === undefined || candidate.season === season) : candidates;
            if (seasonlessOrSame.some(candidate => valuesAgree(candidate.value, artifactValue, candidate.unit, context, rawCell)))
                continue;
            const wrongSeason = season ? candidates.filter(candidate => candidate.season !== undefined && candidate.season !== season) : [];
            if (wrongSeason.some(candidate => valuesAgree(candidate.value, artifactValue, candidate.unit, context, rawCell))) {
                throw new Error(
                    `semantic artifact evidence: artifacts[${artifactIndex}] row ${rowIndex} column '${column.key}' copies ${artifactValue} from a different season than the artifact's ${season}; re-query or relabel the season rather than mixing rows`
                );
            }
            if (seasonlessOrSame.length > 0) {
                const expected = [...new Set(seasonlessOrSame.map(candidate => candidate.value))].slice(0, 3).join(" or ");
                throw new Error(
                    `semantic artifact evidence: artifacts[${artifactIndex}] row ${rowIndex} column '${column.key}' carries ${artifactValue}, ` +
                    `but the matching entity/metric evidence carries ${expected}; mutated exact-copy leaderboard cells are invalid even when the source ref and columns exist`
                );
            }
        }
    });
}

function validateCompareRows(artifact: Record<string, unknown>, artifactIndex: number, index: SemanticEvidenceIndex): void {
    if (artifact.kind !== "compare" || !Array.isArray(artifact.rows))
        return;
    const sides = [
        { key: "a" as const, entity: normalizeEntityText(artifact.aName) },
        { key: "b" as const, entity: normalizeEntityText(artifact.bName) }
    ].filter(side => side.entity);
    if (sides.length === 0)
        return;
    const season = artifactSeason(artifact);
    artifact.rows.forEach((rawRow, rowIndex) => {
        const row = objectValue(rawRow);
        if (!row || typeof row.label !== "string" || DERIVED_COLUMN_RE.test(row.label))
            return;
        const column: ArtifactColumn = { key: row.label, label: row.label, numeric: true, position: 0 };
        for (const side of sides) {
            const artifactValue = finiteNumber(row[side.key]);
            if (artifactValue === undefined)
                continue;
            const matchingRows = index.rows.filter(evidence => evidence.entity !== undefined && (evidence.entity === side.entity || evidence.entity.includes(side.entity) || side.entity.includes(evidence.entity)));
            const candidates = matchingRows.flatMap(evidence => candidateMetricValues(evidence, column).map(candidate => ({ ...candidate, season: evidence.season, ref: evidence.ref })));
            if (candidates.length === 0)
                continue;
            const context = `${row.label} ${String(artifact.title ?? "")}`;
            const seasonlessOrSame = season ? candidates.filter(candidate => candidate.season === undefined || candidate.season === season) : candidates;
            if (seasonlessOrSame.some(candidate => valuesAgree(candidate.value, artifactValue, candidate.unit, context, row[side.key])))
                continue;
            const wrongSeason = season ? candidates.filter(candidate => candidate.season !== undefined && candidate.season !== season) : [];
            if (wrongSeason.some(candidate => valuesAgree(candidate.value, artifactValue, candidate.unit, context, row[side.key])))
                throw new Error(`semantic artifact evidence: artifacts[${artifactIndex}] compare row ${rowIndex} copies '${row.label}' from a different season than the artifact's ${season}`);
            if (seasonlessOrSame.length > 0)
                throw new Error(`semantic artifact evidence: artifacts[${artifactIndex}] compare row ${rowIndex} side '${side.key}' carries ${artifactValue} for '${row.label}', but matching entity/metric evidence carries ${[...new Set(seasonlessOrSame.map(candidate => candidate.value))].slice(0, 3).join(" or ")}`);
        }
    });
}

export function assertArtifactSemanticEvidence(
    artifact: Record<string, unknown>,
    artifactIndex: number,
    entries: readonly EvidenceSourceEntry[]
): void {
    if (entries.length === 0)
        return;
    const index = buildSemanticEvidenceIndex(entries.map(entry => entry.record));
    validateCapLines(artifact, artifactIndex, index);
    validateSelectedExactCopy(artifact, artifactIndex, entries, index);
    validateLeaderboardRows(artifact, artifactIndex, index);
    validateCompareRows(artifact, artifactIndex, index);
}
