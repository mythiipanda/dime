import { Type } from "typebox";
import { Value } from "typebox/value";
import { objectValue } from "./python-tools.js";

const label = Type.String({ minLength: 1 });
const exactValueLabel = Type.String({ minLength: 1, maxLength: 32 });
const optionalLabel = Type.Optional(Type.String({ minLength: 1 }));
const numberValue = Type.Number();
const nullableNumber = Type.Union([Type.Number(), Type.Null()]);
const nullableBoolean = Type.Union([Type.Boolean(), Type.Null()]);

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

const nullableCount = Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]);

const histogramBinSchema = Type.Object({
    start: numberValue,
    end: numberValue,
    count: nullableCount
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
    histogram: Type.Object({
        kind: Type.Literal("histogram"),
        title: label,
        subtitle: optionalLabel,
        bins: Type.Array(histogramBinSchema, { minItems: 2 }),
        unit: optionalLabel,
        xLabel: optionalLabel,
        yLabel: optionalLabel,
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

const streamProvenance = () => Type.Unknown({ tsType: "DimeProvenance" });
const constructionTradeType = () => Type.Unknown({ tsType: 'import("@/lib/workbench-navigation").TradeConstructionSeed' });
const constructionCapType = () => Type.Unknown({ tsType: 'import("@/lib/workbench-navigation").CapScenarioSeed' });

const outputChartToneSchema = Type.Union([
    Type.Literal("ink"),
    Type.Literal("muted"),
    Type.Literal("accent"),
    Type.Literal("good"),
    Type.Literal("warn")
], { tsName: "ChartTone" });

const outputChartSeriesSchema = Type.Object({
    name: label,
    values: Type.Array(nullableNumber, { minItems: 1 }),
    valueLabels: Type.Optional(Type.Array(Type.Union([exactValueLabel, Type.Number(), Type.Null()]), { minItems: 1 })),
    tone: Type.Optional(outputChartToneSchema),
    unit: optionalLabel,
    rollingAverageWindow: Type.Optional(Type.Integer({ minimum: 2, maximum: 20 }))
}, { additionalProperties: false, tsName: "ChartSeriesPayload" });

const outputChartMarkSchema = Type.Object({
    value: numberValue,
    label: label
}, { additionalProperties: false, tsName: "ChartMark" });

const outputChartAnnotationSchema = Type.Object({
    index: Type.Integer({ minimum: 0 }),
    text: label
}, { additionalProperties: false, tsName: "ChartAnnotation" });

const outputTimelineEventSchema = Type.Object({
    date: Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }),
    label: label,
    value: Type.Optional(numberValue),
    valueLabel: Type.Optional(label),
    detail: Type.Optional(label),
    highlight: Type.Optional(Type.Boolean())
}, { additionalProperties: false, tsName: "TimelineEventPayload" });

const outputCardMetricSchema = Type.Object({
    column: label,
    label: label,
    value: nullableNumber,
    unit: Type.Optional(Type.String())
}, { additionalProperties: false });

const outputCardFieldSchema = Type.Object({
    column: label,
    label: label,
    value: Type.Union([Type.String(), Type.Null()])
}, { additionalProperties: false });

const outputPlayerCardSectionSchema = Type.Object({
    label: label,
    sourceRef: label,
    sourceRow: Type.Integer({ minimum: 0 }),
    metrics: Type.Optional(Type.Array(outputCardMetricSchema, { minItems: 1 })),
    fields: Type.Optional(Type.Array(outputCardFieldSchema, { minItems: 1 })),
    provenance: Type.Optional(streamProvenance())
}, { additionalProperties: false, tsName: "PlayerCardSectionPayload" });

const outputMemoAnchorSchema = Type.Object({
    ref: label,
    row: Type.Integer({ minimum: 0 }),
    columns: Type.Array(label, { minItems: 1 })
}, { additionalProperties: false, tsName: "MemoAnchor" });

const outputMemoSectionSchema = Type.Object({
    heading: label,
    body: label,
    anchors: Type.Optional(Type.Array(outputMemoAnchorSchema, { minItems: 1 }))
}, { additionalProperties: false, tsName: "MemoSectionPayload" });

const outputTradeVerdictCapLinesSchema = Type.Object({
    cap: numberValue,
    tax: numberValue,
    apron1: numberValue,
    apron2: numberValue,
    source: Type.Optional(Type.String()),
    projected: Type.Optional(Type.Boolean()),
    season: Type.Optional(Type.String())
}, { additionalProperties: false, tsName: "TradeVerdictCapLinesPayload" });

const outputTradeVerdictHardCapLineSchema = Type.Object({
    apron: label,
    amount: numberValue,
    room: nullableNumber,
    room_upper_bound: Type.Optional(numberValue),
    violated: nullableBoolean,
    causes: Type.Optional(Type.Array(label, { minItems: 1 }))
}, { additionalProperties: false, tsName: "TradeVerdictHardCapLinePayload" });

const outputTradeVerdictDecisiveMarginSchema = Type.Object({
    team: label,
    rule: label,
    margin: numberValue,
    incoming: Type.Optional(numberValue),
    allowedIncoming: Type.Optional(numberValue),
    payrollAfter: Type.Optional(numberValue),
    line: Type.Optional(numberValue),
    causes: Type.Optional(Type.Array(label, { minItems: 1 }))
}, { additionalProperties: false, tsName: "TradeVerdictDecisiveMarginPayload" });

const outputTradeVerdictPlayerSalarySchema = Type.Object({
    player: label,
    salary: numberValue,
    baseSalary: Type.Optional(numberValue),
    tradeKickerAmount: Type.Optional(numberValue)
}, { additionalProperties: false, tsName: "TradeVerdictPlayerSalaryPayload" });

const outputTradePickSchema = Type.Object({
    year: numberValue,
    round: numberValue,
    swap: Type.Optional(Type.Boolean()),
    protection: Type.Optional(Type.String())
}, { additionalProperties: false });

const outputTradeVerdictTeamSchema = Type.Object({
    team: label,
    playersOut: Type.Array(Type.String()),
    playersIn: Type.Array(Type.String()),
    playersOutDetail: Type.Optional(Type.Array(outputTradeVerdictPlayerSalarySchema, { minItems: 1 })),
    playersInDetail: Type.Optional(Type.Array(outputTradeVerdictPlayerSalarySchema, { minItems: 1 })),
    outgoing: Type.Optional(numberValue),
    outgoingMatching: Type.Optional(numberValue),
    incoming: Type.Optional(numberValue),
    payrollBefore: Type.Optional(numberValue),
    payrollAfter: Type.Optional(nullableNumber),
    payrollAfterKnown: Type.Optional(nullableNumber),
    payrollAfterUpperBound: Type.Optional(nullableNumber),
    allowedIncoming: Type.Optional(numberValue),
    matchingMargin: Type.Optional(nullableNumber),
    capRoomAfter: Type.Optional(nullableNumber),
    capRoomAfterUpperBound: Type.Optional(nullableNumber),
    taxRoomAfter: Type.Optional(nullableNumber),
    taxRoomAfterUpperBound: Type.Optional(nullableNumber),
    apron1Room: Type.Optional(nullableNumber),
    apron1RoomUpperBound: Type.Optional(nullableNumber),
    apron2Room: Type.Optional(nullableNumber),
    apron2RoomUpperBound: Type.Optional(nullableNumber),
    hardCapLines: Type.Optional(Type.Array(outputTradeVerdictHardCapLineSchema, { minItems: 1 })),
    matchRule: Type.Optional(label),
    hardCap: Type.Optional(label),
    overApron1: Type.Optional(Type.Boolean()),
    overApron2: Type.Optional(Type.Boolean()),
    matchingFailed: Type.Optional(nullableBoolean),
    aggregates: Type.Optional(Type.Boolean()),
    tpeCreation: Type.Optional(Type.Object({
        amount: numberValue,
        condition: Type.Optional(Type.String())
    }, { additionalProperties: false })),
    picksOut: Type.Optional(Type.Array(outputTradePickSchema, { minItems: 1 })),
    picksIn: Type.Optional(Type.Array(outputTradePickSchema, { minItems: 1 }))
}, { additionalProperties: false, tsName: "TradeVerdictTeamPayload" });

const outputCardMetrics = Type.Array(outputCardMetricSchema, { minItems: 1 });
const streamSource = Type.Optional(Type.String());
const streamFootnote = Type.Optional(Type.String());

const artifactPayloadSchemas = {
    table: Type.Object({
        kind: Type.Literal("table"),
        title: label,
        source: streamSource,
        provenance: Type.Optional(streamProvenance()),
        columns: Type.Array(tableColumnSchema, { minItems: 1 }),
        rows: Type.Array(Type.Array(Type.Union([Type.String(), Type.Number(), Type.Null(), Type.Array(Type.Number())])), { minItems: 1 }),
        footnote: streamFootnote
    }, { additionalProperties: false, tsName: "TableArtifactPayload" }),
    compare: Type.Object({
        kind: Type.Literal("compare"),
        title: label,
        source: streamSource,
        provenance: Type.Optional(streamProvenance()),
        aName: label,
        bName: label,
        rows: Type.Array(compareRowSchema, { minItems: 1 })
    }, { additionalProperties: false, tsName: "CompareArtifactPayload" }),
    chart: Type.Object({
        kind: Type.Literal("chart"),
        title: label,
        subtitle: optionalLabel,
        variant: Type.Optional(Type.Union([Type.Literal("line"), Type.Literal("bar"), Type.Literal("percentile")])),
        source: streamSource,
        provenance: Type.Optional(streamProvenance()),
        series: Type.Array(outputChartSeriesSchema, { minItems: 1 }),
        footnote: streamFootnote,
        unit: optionalLabel,
        xLabels: Type.Optional(Type.Array(label)),
        xLabel: optionalLabel,
        yLabel: optionalLabel,
        marks: Type.Optional(Type.Array(outputChartMarkSchema)),
        annotations: Type.Optional(Type.Array(outputChartAnnotationSchema)),
        labelValues: Type.Optional(Type.Boolean())
    }, { additionalProperties: false, tsName: "ChartArtifactPayload" }),
    histogram: Type.Object({
        kind: Type.Literal("histogram"),
        title: label,
        subtitle: optionalLabel,
        source: streamSource,
        provenance: Type.Optional(streamProvenance()),
        bins: Type.Array(Type.Object({
            start: numberValue,
            end: numberValue,
            count: nullableCount
        }, { additionalProperties: false, tsName: "HistogramBinPayload" }), { minItems: 2 }),
        unit: optionalLabel,
        xLabel: optionalLabel,
        yLabel: optionalLabel,
        footnote: streamFootnote
    }, { additionalProperties: false, tsName: "HistogramArtifactPayload" }),
    shot_chart: Type.Object({
        kind: Type.Literal("shot_chart"),
        title: label,
        source: streamSource,
        provenance: Type.Optional(streamProvenance()),
        zones: Type.Array(Type.Object({
            x: numberValue,
            y: numberValue,
            att: numberValue,
            pct: numberValue,
            label: Type.Optional(Type.String()),
            zone: Type.Optional(Type.String()),
            league_pct: Type.Optional(numberValue),
            makes: Type.Optional(numberValue),
            delta: Type.Optional(numberValue)
        }, { additionalProperties: false }), { minItems: 1 }),
        footnote: streamFootnote
    }, { additionalProperties: false, tsName: "ShotChartArtifactPayload" }),
    scatter: Type.Object({
        kind: Type.Literal("scatter"),
        title: label,
        source: streamSource,
        provenance: Type.Optional(streamProvenance()),
        xLabel: label,
        yLabel: label,
        points: Type.Array(scatterPointSchema, { minItems: 1 }),
        xMid: Type.Optional(numberValue),
        yMid: Type.Optional(numberValue),
        footnote: streamFootnote
    }, { additionalProperties: false, tsName: "ScatterArtifactPayload" }),
    timeline: Type.Object({
        kind: Type.Literal("timeline"),
        title: label,
        source: streamSource,
        provenance: Type.Optional(streamProvenance()),
        events: Type.Array(outputTimelineEventSchema, { minItems: 1 }),
        xLabel: optionalLabel,
        yLabel: optionalLabel,
        footnote: streamFootnote
    }, { additionalProperties: false, tsName: "TimelineArtifactPayload" }),
    player_card: Type.Object({
        kind: Type.Literal("player_card"),
        title: label,
        source: streamSource,
        provenance: Type.Optional(streamProvenance()),
        playerName: label,
        team: Type.Optional(Type.String()),
        sourceRef: label,
        sourceRow: Type.Integer({ minimum: 0 }),
        nameColumn: label,
        teamColumn: Type.Optional(Type.String()),
        metrics: outputCardMetrics,
        sections: Type.Optional(Type.Array(outputPlayerCardSectionSchema, { minItems: 1 }))
    }, { additionalProperties: false, tsName: "PlayerCardArtifactPayload" }),
    team_card: Type.Object({
        kind: Type.Literal("team_card"),
        title: label,
        source: streamSource,
        provenance: Type.Optional(streamProvenance()),
        teamName: label,
        sourceRef: label,
        sourceRow: Type.Integer({ minimum: 0 }),
        nameColumn: label,
        metrics: outputCardMetrics,
        sections: Type.Optional(Type.Array(outputPlayerCardSectionSchema, { minItems: 1 }))
    }, { additionalProperties: false, tsName: "TeamCardArtifactPayload" }),
    memo: Type.Object({
        kind: Type.Literal("memo"),
        title: label,
        source: streamSource,
        provenance: Type.Optional(streamProvenance()),
        subtitle: optionalLabel,
        text: Type.String(),
        sections: Type.Optional(Type.Array(outputMemoSectionSchema, { minItems: 1 })),
        footnote: streamFootnote
    }, { additionalProperties: false, tsName: "MemoArtifactPayload" }),
    report_link: Type.Object({
        kind: Type.Literal("report_link"),
        title: label,
        object_id: label,
        source: streamSource,
        provenance: Type.Optional(streamProvenance())
    }, { additionalProperties: false, tsName: "ReportLinkArtifactPayload" }),
    notebook_link: Type.Object({
        kind: Type.Literal("notebook_link"),
        title: label,
        object_id: label,
        dashboard: Type.Optional(Type.Literal(true)),
        source: streamSource,
        provenance: Type.Optional(streamProvenance())
    }, { additionalProperties: false, tsName: "NotebookLinkArtifactPayload" }),
    trade_verdict: Type.Object({
        kind: Type.Literal("trade_verdict"),
        construction: Type.Optional(constructionTradeType()),
        title: label,
        source: streamSource,
        provenance: Type.Optional(streamProvenance()),
        legal: nullableBoolean,
        issues: Type.Optional(Type.Array(Type.String())),
        teams: Type.Array(outputTradeVerdictTeamSchema, { minItems: 1 }),
        capLines: Type.Optional(outputTradeVerdictCapLinesSchema),
        decisiveMargin: Type.Optional(outputTradeVerdictDecisiveMarginSchema),
        checks: Type.Optional(Type.Array(Type.Object({
            rule: label,
            note: Type.Optional(Type.String())
        }, { additionalProperties: false }))),
        evaluationTool: Type.Optional(Type.String()),
        sourceRef: label
    }, { additionalProperties: false, tsName: "TradeVerdictArtifactPayload" }),
    cap_summary: Type.Object({
        kind: Type.Literal("cap_summary"),
        construction: Type.Optional(constructionCapType()),
        title: label,
        source: streamSource,
        provenance: Type.Optional(streamProvenance()),
        team: label,
        season: Type.Optional(Type.String()),
        payrollBefore: numberValue,
        payrollAfter: numberValue,
        delta: Type.Optional(numberValue),
        capRoom: Type.Optional(numberValue),
        capRoomBefore: Type.Optional(numberValue),
        taxRoom: Type.Optional(numberValue),
        roomApron1: Type.Optional(numberValue),
        roomApron2: Type.Optional(numberValue),
        teamSalaryBefore: Type.Optional(numberValue),
        teamSalaryAfter: Type.Optional(numberValue),
        capHoldsAfter: Type.Optional(numberValue),
        rosterChargesAfter: Type.Optional(numberValue),
        rosterBefore: Type.Optional(numberValue),
        rosterAfter: Type.Optional(numberValue),
        overTax: Type.Optional(Type.Boolean()),
        overApron1: Type.Optional(Type.Boolean()),
        overApron2: Type.Optional(Type.Boolean()),
        hardCap: Type.Optional(Type.String()),
        issues: Type.Optional(Type.Array(Type.String())),
        steps: Type.Optional(Type.Array(Type.Object({
            kind: label,
            detail: label,
            delta: Type.Optional(numberValue),
            payroll: Type.Optional(numberValue)
        }, { additionalProperties: false }))),
        restrictions: Type.Optional(Type.Array(Type.Object({
            threshold: label,
            rule: label
        }, { additionalProperties: false }))),
        evaluationTool: Type.Optional(Type.String()),
        sourceRef: label
    }, { additionalProperties: false, tsName: "CapSummaryArtifactPayload" })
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

function validateHistogramBins(artifact: Record<string, unknown>, index: number): Record<string, unknown> {
    const bins = artifact.bins as { start: number; end: number; count: number | null }[];
    if (!bins.some(bin => typeof bin.count === "number" && bin.count > 0))
        throw new Error(`Invalid histogram artifact at artifacts[${index}]: every bin count is null or zero, so nothing would render. Include at least one positive count or omit the artifact.${retryHint("histogram")}`);
    bins.forEach((bin, binIndex) => {
        const at = `artifacts[${index}].bins[${binIndex}]`;
        if (!Number.isFinite(bin.start) || !Number.isFinite(bin.end) || bin.end <= bin.start)
            throw new Error(`Invalid histogram artifact at ${at}: bin end must be greater than bin start and both edges must be finite.${retryHint("histogram")}`);
        if (bin.count !== null && (!Number.isInteger(bin.count) || bin.count < 0))
            throw new Error(`Invalid histogram artifact at ${at}: count must be a non-negative integer or null for missing data.${retryHint("histogram")}`);
    });
    const sorted = [...bins].sort((a, b) => a.start - b.start || a.end - b.end);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    if (!first || !last)
        throw new Error(`Invalid histogram artifact at artifacts[${index}]: bins must include finite numeric edges.${retryHint("histogram")}`);
    const width = first.end - first.start;
    const scale = Math.max(1, Math.abs(first.start), Math.abs(last.end));
    const tolerance = Math.max(scale * Number.EPSILON * 16, width * 1e-9);
    for (let binIndex = 0; binIndex < sorted.length; binIndex += 1) {
        const bin = sorted[binIndex];
        if (!bin)
            throw new Error(`Invalid histogram artifact at artifacts[${index}]: bins must include finite numeric edges.${retryHint("histogram")}`);
        if (Math.abs((bin.end - bin.start) - width) > tolerance)
            throw new Error(`Invalid histogram artifact at artifacts[${index}].bins[${binIndex}]: bins must use one equal width so counts stay comparable.${retryHint("histogram")}`);
        const previous = binIndex > 0 ? sorted[binIndex - 1] : undefined;
        if (previous && Math.abs(previous.end - bin.start) > tolerance)
            throw new Error(`Invalid histogram artifact at artifacts[${index}].bins[${binIndex}]: bins must be contiguous without overlaps or missing edge intervals; use count null for an unavailable bin.${retryHint("histogram")}`);
    }
    return { ...artifact, bins: sorted };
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
    if (kind === "histogram")
        return validateHistogramBins(artifact, index);
    if (kind === "timeline")
        return normalizeTimeline(artifact, index);
    return kind === "shot_chart" ? normalizeShotChart(artifact) : artifact;
}

export function sanitizeArtifactPayload(artifact: Record<string, unknown>): Record<string, unknown> {
    const kind = typeof artifact.kind === "string" ? artifact.kind : "";
    if (!isKnownArtifactKind(kind))
        return artifact;
    return Value.Clean(artifactSchemas[kind], structuredClone(artifact)) as Record<string, unknown>;
}
