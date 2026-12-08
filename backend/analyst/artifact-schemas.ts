import { Type } from "typebox";
import { Value } from "typebox/value";
import { objectValue } from "./python-tools.js";

const label = Type.String({ minLength: 1 });
const exactValueLabel = Type.String({ minLength: 1, maxLength: 32 });
const optionalLabel = Type.Optional(Type.String({ minLength: 1 }));
const numberValue = Type.Number();
const nullableNumber = Type.Union([Type.Number(), Type.Null()]);

const tableColumnSchema = Type.Object({
    key: label,
    label: label,
    numeric: Type.Optional(Type.Boolean()),
    sparkline: Type.Optional(Type.Boolean())
}, { additionalProperties: false });

const compareRowSchema = Type.Object({
    label: label,
    a: numberValue,
    b: numberValue
}, { additionalProperties: false });

const chartToneSchema = Type.Union([
    Type.Literal("ink"),
    Type.Literal("muted"),
    Type.Literal("accent"),
    Type.Literal("good"),
    Type.Literal("warn")
]);

const chartSeriesSchema = Type.Object({
    name: label,
    values: Type.Array(nullableNumber, { minItems: 1 }),
    valueLabels: Type.Optional(Type.Array(Type.Union([exactValueLabel, Type.Number(), Type.Null()]), { minItems: 1 })),
    tone: Type.Optional(chartToneSchema),
    rollingAverageWindow: Type.Optional(Type.Integer({ minimum: 2, maximum: 20 }))
}, { additionalProperties: false });

const shotZoneSchema = Type.Object({
    x: numberValue,
    y: numberValue,
    att: Type.Number({ minimum: 0 }),
    pct: Type.Number({ minimum: 0 }),
    makes: Type.Optional(Type.Number({ minimum: 0 })),
    delta: Type.Optional(numberValue),
    delta_pp: Type.Optional(numberValue),
    league_pct: Type.Optional(nullableNumber),
    zone: optionalLabel,
    label: optionalLabel
}, { additionalProperties: false });

const scatterPointSchema = Type.Object({
    label: label,
    x: numberValue,
    y: numberValue,
    highlight: Type.Optional(Type.Boolean()),
    labelFew: Type.Optional(Type.Boolean())
}, { additionalProperties: false });

const timelineEventSchema = Type.Object({
    date: Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }),
    label: label,
    value: Type.Optional(numberValue),
    valueLabel: Type.Optional(label),
    detail: Type.Optional(label),
    highlight: Type.Optional(Type.Boolean())
}, { additionalProperties: false });

const chartMarkSchema = Type.Object({
    value: numberValue,
    label: label
}, { additionalProperties: false });

const chartAnnotationSchema = Type.Object({
    index: Type.Integer({ minimum: 0 }),
    text: label
}, { additionalProperties: false });

export const artifactSourceSelectorSchema = Type.Object({
    ref: Type.String({ minLength: 1 }),
    rows: Type.Optional(Type.Array(Type.Integer({ minimum: 0 }), { minItems: 1 })),
    columns: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }))
}, { additionalProperties: false });

export const artifactAnchorSelectorSchema = Type.Object({
    ref: Type.String({ minLength: 1 }),
    row: Type.Integer({ minimum: 0 }),
    columns: Type.Array(Type.String({ minLength: 1 }), { minItems: 1 })
}, { additionalProperties: false });

const memoSectionSchema = Type.Object({
    heading: label,
    body: label,
    anchors: Type.Optional(Type.Array(artifactAnchorSelectorSchema, { minItems: 1 }))
}, { additionalProperties: false });

const optionalSources = Type.Optional(Type.Array(artifactSourceSelectorSchema, { minItems: 1 }));

const artifactSchemas = {
    table: Type.Object({
        kind: Type.Literal("table"),
        title: label,
        columns: Type.Array(tableColumnSchema, { minItems: 1 }),
        rows: Type.Array(Type.Unknown(), { minItems: 1 }),
        footnote: optionalLabel,
        sources: optionalSources
    }, { additionalProperties: false }),
    compare: Type.Object({
        kind: Type.Literal("compare"),
        title: label,
        aName: label,
        bName: label,
        rows: Type.Array(compareRowSchema, { minItems: 1 }),
        sources: optionalSources
    }, { additionalProperties: false }),
    chart: Type.Object({
        kind: Type.Literal("chart"),
        title: label,
        subtitle: optionalLabel,
        variant: Type.Optional(Type.Union([Type.Literal("line"), Type.Literal("bar"), Type.Literal("percentile")])),
        series: Type.Array(chartSeriesSchema, { minItems: 1 }),
        unit: optionalLabel,
        xLabels: Type.Optional(Type.Array(label)),
        xLabel: optionalLabel,
        yLabel: optionalLabel,
        marks: Type.Optional(Type.Array(chartMarkSchema)),
        annotations: Type.Optional(Type.Array(chartAnnotationSchema)),
        labelValues: Type.Optional(Type.Boolean()),
        footnote: optionalLabel,
        sources: optionalSources
    }, { additionalProperties: false }),
    shot_chart: Type.Object({
        kind: Type.Literal("shot_chart"),
        title: label,
        zones: Type.Array(shotZoneSchema, { minItems: 1 }),
        footnote: optionalLabel,
        sources: optionalSources
    }, { additionalProperties: false }),
    scatter: Type.Object({
        kind: Type.Literal("scatter"),
        title: label,
        xLabel: label,
        yLabel: label,
        xMid: Type.Optional(numberValue),
        yMid: Type.Optional(numberValue),
        points: Type.Array(scatterPointSchema, { minItems: 1 }),
        footnote: optionalLabel,
        sources: optionalSources
    }, { additionalProperties: false }),
    timeline: Type.Object({
        kind: Type.Literal("timeline"),
        title: label,
        xLabel: optionalLabel,
        yLabel: optionalLabel,
        events: Type.Array(timelineEventSchema, { minItems: 1 }),
        footnote: optionalLabel,
        sources: optionalSources
    }, { additionalProperties: false }),
    memo: Type.Object({
        kind: Type.Literal("memo"),
        title: label,
        subtitle: optionalLabel,
        sections: Type.Array(memoSectionSchema, { minItems: 1 }),
        footnote: optionalLabel,
        sources: optionalSources
    }, { additionalProperties: false })
} as const;

type KnownArtifactKind = keyof typeof artifactSchemas;

function isKnownArtifactKind(kind: string): kind is KnownArtifactKind {
    return Object.hasOwn(artifactSchemas, kind);
}

function schemaProblems(schema: (typeof artifactSchemas)[KnownArtifactKind], artifact: unknown): string {
    const byPath = new Map<string, string[]>();
    for (const error of Value.Errors(schema, artifact)) {
        const path = error.instancePath || "/";
        const messages = byPath.get(path) ?? [];
        if (!messages.includes(error.message))
            messages.push(error.message);
        byPath.set(path, messages);
    }
    return [...byPath.entries()].slice(0, 6)
        .map(([path, messages]) => `${path}: ${messages.join(" or ")}`)
        .join("; ");
}

function retryHint(kind: string): string {
    return ` Load the visual-artifacts skill for the exact ${kind} schema and resubmit.`;
}

function isCell(value: unknown): value is string | number | null {
    if (value === null || typeof value === "string")
        return true;
    return typeof value === "number" && Number.isFinite(value);
}

function isSparklineCell(value: unknown): boolean {
    return Array.isArray(value) && value.length >= 2 && value.length <= 64 && value.every(item => typeof item === "number" && Number.isFinite(item));
}

function validateTableRows(artifact: Record<string, unknown>, index: number) {
    const declared = artifact.columns as { key: string; sparkline?: boolean }[];
    const columns = declared.map(column => column.key);
    const sparklineKeys = new Set(declared.filter(column => column.sparkline).map(column => column.key));
    const cellValid = (value: unknown, sparkline: boolean) => isCell(value) || (sparkline && (value === null || isSparklineCell(value)));
    const rows = artifact.rows as unknown[];
    rows.forEach((row, rowIndex) => {
        const at = `artifacts[${index}].rows[${rowIndex}]`;
        if (Array.isArray(row)) {
            if (row.length !== columns.length)
                throw new Error(`Invalid table artifact at ${at}: expected ${columns.length} cell(s) to match the declared columns, got ${row.length}.${retryHint("table")}`);
            if (!row.every((cell, cellIndex) => cellValid(cell, sparklineKeys.has(columns[cellIndex]))))
                throw new Error(`Invalid table artifact at ${at}: array cells must be string, finite number or null; only columns declared with sparkline: true may carry number arrays.${retryHint("table")}`);
            return;
        }
        const record = objectValue(row);
        if (!record)
            throw new Error(`Invalid table artifact at ${at}: each row must be an array of cells or an object keyed by column.${retryHint("table")}`);
        for (const key of columns) {
            if (!Object.hasOwn(record, key))
                throw new Error(`Invalid table artifact at ${at}: missing column '${key}'. Object rows must provide every declared column; use null for a missing value.${retryHint("table")}`);
        }
        for (const [key, value] of Object.entries(record)) {
            if (!cellValid(value, sparklineKeys.has(key)))
                throw new Error(`Invalid table artifact at ${at}.${key}: cell values must be string, finite number or null; only columns declared with sparkline: true may carry number arrays.${retryHint("table")}`);
        }
    });
}

function validateChartValues(artifact: Record<string, unknown>, index: number) {
    const series = artifact.series as { values: (number | null)[]; valueLabels?: (string | number | null)[] }[];
    if (!series.some(entry => entry.values.some(value => value !== null)))
        throw new Error(`Invalid chart artifact at artifacts[${index}]: every series value is null, so nothing would render. Include at least one numeric observation or omit the artifact.${retryHint("chart")}`);
    const xLabels = artifact.xLabels as unknown[] | undefined;
    if (Array.isArray(xLabels)) {
        for (const entry of series) {
            if (entry.values.length !== xLabels.length)
                throw new Error(`Invalid chart artifact at artifacts[${index}]: xLabels has ${xLabels.length} entries but a series has ${entry.values.length} values — axis labels must align one-to-one with series points.${retryHint("chart")}`);
        }
    }
    for (const entry of series) {
        if (entry.valueLabels && entry.valueLabels.length !== entry.values.length)
            throw new Error(`Invalid chart artifact at artifacts[${index}]: valueLabels must align one-to-one with the values in each series. Use null for an unavailable exact value.${retryHint("chart")}`);
    }
    if ((artifact.variant ?? "line") !== "line" && series.some(entry => (entry as { rollingAverageWindow?: number }).rollingAverageWindow !== undefined))
        throw new Error(`Invalid chart artifact at artifacts[${index}]: rollingAverageWindow applies only to line charts, where the renderer can overlay the trailing mean without confusing ranked bars or percentile ladders.${retryHint("chart")}`);
    if ((artifact.variant ?? "line") !== "percentile") return;
    if (series.length !== 1)
        throw new Error(`Invalid chart artifact at artifacts[${index}]: percentile profiles use exactly one series so the ladder stays legible. Use a compare artifact for a second player.${retryHint("chart")}`);
    if (!Array.isArray(xLabels) || xLabels.length === 0)
        throw new Error(`Invalid chart artifact at artifacts[${index}]: percentile profiles require xLabels naming each metric.${retryHint("chart")}`);
    if (!series[0].valueLabels)
        throw new Error(`Invalid chart artifact at artifacts[${index}]: percentile profiles require valueLabels with the exact raw metric beside each percentile. Use null when the raw value is unavailable.${retryHint("chart")}`);
    if (series[0].values.some(value => value !== null && (value < 0 || value > 100)))
        throw new Error(`Invalid chart artifact at artifacts[${index}]: percentile values must stay within 0 to 100.${retryHint("chart")}`);
    const marks = artifact.marks as { value: number }[] | undefined;
    if (marks?.some(mark => mark.value < 0 || mark.value > 100))
        throw new Error(`Invalid chart artifact at artifacts[${index}]: percentile reference marks must stay within 0 to 100.${retryHint("chart")}`);
}

function normalizeTimeline(artifact: Record<string, unknown>, index: number): Record<string, unknown> {
    if (artifact.kind !== "timeline" || !Array.isArray(artifact.events))
        return artifact;
    const events = artifact.events.map((raw, eventIndex) => {
        const event = objectValue(raw);
        if (!event)
            throw new Error(`Invalid timeline artifact at artifacts[${index}].events[${eventIndex}]: each event must be an object.${retryHint("timeline")}`);
        const date = String(event.date ?? "");
        const parsed = new Date(`${date}T00:00:00Z`);
        if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date)
            throw new Error(`Invalid timeline artifact at artifacts[${index}].events[${eventIndex}]: date must be a real ISO calendar date.${retryHint("timeline")}`);
        if (event.value === undefined && event.valueLabel === undefined)
            throw new Error(`Invalid timeline artifact at artifacts[${index}].events[${eventIndex}]: carry value or valueLabel as the metric annotation.${retryHint("timeline")}`);
        return event;
    });
    events.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    return { ...artifact, events };
}

function normalizeShotChart(artifact: Record<string, unknown>): Record<string, unknown> {
    if (artifact.kind !== "shot_chart" || !Array.isArray(artifact.zones) || artifact.zones.length === 0)
        return artifact;
    const zones = artifact.zones.map(objectValue);
    const fractional = zones.every(z => z && typeof z.pct === "number" && z.pct >= 0 && z.pct <= 1);
    return {
        ...artifact,
        zones: zones.map(z => {
            const source = z as Record<string, unknown>;
            const out: Record<string, unknown> = { ...source, pct: fractional ? Math.round((z!.pct as number) * 1000) / 10 : z!.pct };
            if (out.delta === undefined && typeof out.delta_pp === "number") out.delta = Math.round(out.delta_pp * 10) / 10;
            delete out.delta_pp;
            return out;
        })
    };
}

export function validateAnswerArtifact(artifact: Record<string, unknown>, index: number): Record<string, unknown> {
    const kind = typeof artifact.kind === "string" ? artifact.kind : "";
    if (!isKnownArtifactKind(kind))
        return artifact;
    const schema = artifactSchemas[kind];
    if (!Value.Check(schema, artifact)) {
        const problems = schemaProblems(schema, artifact);
        throw new Error(`Invalid ${kind} artifact at artifacts[${index}]: ${problems}. Load the visual-artifacts skill for the exact ${kind} schema and resubmit.`);
    }
    if (kind === "table")
        validateTableRows(artifact, index);
    if (kind === "chart")
        validateChartValues(artifact, index);
    if (kind === "timeline")
        return normalizeTimeline(artifact, index);
    return kind === "shot_chart" ? normalizeShotChart(artifact) : artifact;
}
