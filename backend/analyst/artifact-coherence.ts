type Artifact = Record<string, unknown>;

type MetricFact = {
    entity: string;
    entityDisplay: string;
    metric: string;
    metricDisplay: string;
    value: number;
    scope: string;
    path: string;
};

function objectValue(value: unknown): Record<string, unknown> | undefined {
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function normalizedEntity(value: unknown): string {
    return String(value ?? "")
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "");
}

function cleanMetric(value: unknown): string {
    return String(value ?? "")
        .toLowerCase()
        .replace(/[_-]+/g, " ")
        .replace(/\([^)]*\)/g, " ")
        .replace(/[%$]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

const METRIC_ALIASES = new Map<string, string>([
    ["ts", "true shooting"],
    ["ts pct", "true shooting"],
    ["true shooting", "true shooting"],
    ["true shooting percentage", "true shooting"],
    ["efg", "effective field goal percentage"],
    ["efg pct", "effective field goal percentage"],
    ["effective field goal percentage", "effective field goal percentage"],
    ["usg", "usage rate"],
    ["usage", "usage rate"],
    ["usage rate", "usage rate"],
    ["ppg", "points per game"],
    ["points per game", "points per game"],
    ["apg", "assists per game"],
    ["assists per game", "assists per game"],
    ["rpg", "rebounds per game"],
    ["rebounds per game", "rebounds per game"],
    ["net rtg", "net rating"],
    ["net rating", "net rating"],
    ["ortg", "offensive rating"],
    ["off rtg", "offensive rating"],
    ["offensive rating", "offensive rating"],
    ["drtg", "defensive rating"],
    ["def rtg", "defensive rating"],
    ["defensive rating", "defensive rating"]
]);

function metricKey(value: unknown): string {
    const cleaned = cleanMetric(value);
    return METRIC_ALIASES.get(cleaned) ?? cleaned;
}

function finiteNumber(value: unknown): number | undefined {
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function seasonScopeText(value: unknown): string {
    return typeof value === "string" && /^(?:19|20)\d{2}-\d{2}$/.test(value) ? `season:${value}` : "";
}

function textScope(text: string): string {
    const seasons = [...new Set([...text.matchAll(/\b(?:19|20)\d{2}-\d{2}\b/g)].map(match => match[0]))].sort();
    if (seasons.length > 0) return `season:${seasons.join(",")}`;
    if (/\bcareer\b/i.test(text)) return "career";
    return "";
}

function artifactScope(artifact: Artifact, local?: Artifact): string {
    const provenance = objectValue(local?.provenance) ?? objectValue(artifact.provenance);
    const declared = seasonScopeText(provenance?.season);
    if (declared) return declared;
    return textScope([artifact.title, artifact.subtitle, artifact.footnote, local?.label].filter(value => typeof value === "string").join(" "));
}

function scopesCompatible(a: string, b: string): boolean {
    if (a.includes("obs:") || b.includes("obs:")) return a === b;
    return a === "" || b === "" || a === b;
}

function numbersClose(a: number, b: number): boolean {
    const diff = Math.abs(a - b);
    return diff <= 0.051 || diff <= Math.max(Math.abs(a), Math.abs(b)) * 0.002;
}

function valuesEquivalent(a: number, b: number, metric: string): boolean {
    if (numbersClose(a, b)) return true;
    if (a === 0 || b === 0) return false;
    if (numbersClose(a * 100, b) || numbersClose(a, b * 100)) return true;
    const money = /salary|payroll|cap|room|space|money|usd|contract/.test(metric);
    return money && (numbersClose(a * 1_000_000, b) || numbersClose(a, b * 1_000_000));
}

function addFact(facts: MetricFact[], artifactIndex: number, path: string, entityRaw: unknown, metricRaw: unknown, valueRaw: unknown, scope: string) {
    const value = finiteNumber(valueRaw);
    const entityDisplay = typeof entityRaw === "string" ? entityRaw.trim() : "";
    const metricDisplay = typeof metricRaw === "string" ? metricRaw.trim() : "";
    const entity = normalizedEntity(entityDisplay);
    const metric = metricKey(metricDisplay);
    if (value === undefined || entity.length < 2 || metric.length < 2) return;
    facts.push({
        entity,
        entityDisplay,
        metric,
        metricDisplay,
        value,
        scope,
        path: `artifacts[${artifactIndex}]${path}`
    });
}

function metricList(value: unknown): Artifact[] {
    return Array.isArray(value) ? value.flatMap(item => objectValue(item) ? [objectValue(item)!] : []) : [];
}

function extractCardFacts(artifact: Artifact, index: number, facts: MetricFact[]) {
    const entity = artifact.kind === "team_card" ? artifact.teamName : artifact.playerName;
    const scope = artifactScope(artifact);
    for (const metric of metricList(artifact.metrics))
        addFact(facts, index, ".metrics", entity, metric.label, metric.value, scope);
    const sections = Array.isArray(artifact.sections) ? artifact.sections : [];
    sections.forEach((rawSection, sectionIndex) => {
        const section = objectValue(rawSection);
        if (!section) return;
        const sectionScope = artifactScope(artifact, section);
        for (const metric of metricList(section.metrics))
            addFact(facts, index, `.sections[${sectionIndex}]`, entity, metric.label, metric.value, sectionScope);
    });
}

function extractCompareFacts(artifact: Artifact, index: number, facts: MetricFact[]) {
    const rows = Array.isArray(artifact.rows) ? artifact.rows : [];
    const scope = artifactScope(artifact);
    rows.forEach((rawRow, rowIndex) => {
        const row = objectValue(rawRow);
        if (!row) return;
        addFact(facts, index, `.rows[${rowIndex}]`, artifact.aName, row.label, row.a, scope);
        addFact(facts, index, `.rows[${rowIndex}]`, artifact.bName, row.label, row.b, scope);
    });
}

function extractScatterFacts(artifact: Artifact, index: number, facts: MetricFact[]) {
    const points = Array.isArray(artifact.points) ? artifact.points : [];
    const scope = artifactScope(artifact);
    points.forEach((rawPoint, pointIndex) => {
        const point = objectValue(rawPoint);
        if (!point) return;
        addFact(facts, index, `.points[${pointIndex}]`, point.label, artifact.xLabel, point.x, scope);
        addFact(facts, index, `.points[${pointIndex}]`, point.label, artifact.yLabel, point.y, scope);
    });
}

function normalizedColumnName(value: unknown): string {
    return String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function tableRowValue(row: unknown, key: string, position: number): unknown {
    if (Array.isArray(row)) return row[position];
    const record = objectValue(row);
    return record?.[key];
}

function rowScope(row: unknown, columns: Artifact[]): string {
    for (let columnIndex = 0; columnIndex < columns.length; columnIndex += 1) {
        const column = columns[columnIndex];
        const key = typeof column.key === "string" ? column.key : "";
        const normalized = normalizedColumnName(key || column.label);
        if (!["season", "seasonyear", "seasonid", "capseason"].includes(normalized)) continue;
        const value = tableRowValue(row, key, columnIndex);
        if (value !== undefined && value !== null && value !== "") return `row-season:${String(value)}`;
    }
    return "";
}

function extractTableFacts(artifact: Artifact, index: number, facts: MetricFact[]) {
    const columns = Array.isArray(artifact.columns) ? artifact.columns.flatMap(item => objectValue(item) ? [objectValue(item)!] : []) : [];
    const rows = Array.isArray(artifact.rows) ? artifact.rows : [];
    if (columns.length === 0) return;
    const entityColumns = columns
        .map((column, position) => ({ column, position }))
        .filter(({ column }) => {
            const name = normalizedColumnName(`${column.key ?? ""} ${column.label ?? ""}`);
            return column.numeric !== true && /player|team|name|entity/.test(name);
        });
    const fallbackEntity = columns
        .map((column, position) => ({ column, position }))
        .filter(({ column }) => column.numeric !== true)
        .slice(0, 1);
    const entityColumn = (entityColumns.length > 0 ? entityColumns : fallbackEntity)[0];
    if (!entityColumn) return;
    const scope = artifactScope(artifact);
    rows.forEach((row, rowIndex) => {
        const entityKey = typeof entityColumn.column.key === "string" ? entityColumn.column.key : "";
        const entity = tableRowValue(row, entityKey, entityColumn.position);
        if (typeof entity !== "string" || !entity.trim()) return;
        const localScope = [scope, rowScope(row, columns)].filter(Boolean).join("|");
        columns.forEach((column, position) => {
            if (position === entityColumn.position) return;
            const key = typeof column.key === "string" ? column.key : "";
            const value = tableRowValue(row, key, position);
            addFact(facts, index, `.rows[${rowIndex}].${key || position}`, entity, column.label ?? key, value, localScope);
        });
    });
}

function parseNumberish(value: unknown): number | undefined {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value !== "string") return undefined;
    const match = /([-+]?\d[\d,]*(?:\.\d+)?)\s*([kmb])?/i.exec(value.replace(/\$/g, ""));
    if (!match) return undefined;
    const base = Number(match[1].replace(/,/g, ""));
    if (!Number.isFinite(base)) return undefined;
    const magnitude = (match[2] ?? "").toLowerCase();
    return base * (magnitude === "b" ? 1_000_000_000 : magnitude === "m" ? 1_000_000 : magnitude === "k" ? 1_000 : 1);
}

function observationScope(label: unknown): string {
    const text = String(label ?? "").trim();
    return text ? `obs:${text.toLowerCase()}` : "";
}

function extractChartFacts(artifact: Artifact, index: number, facts: MetricFact[]) {
    const series = Array.isArray(artifact.series) ? artifact.series.flatMap(item => objectValue(item) ? [objectValue(item)!] : []) : [];
    const xLabels = Array.isArray(artifact.xLabels) ? artifact.xLabels.map(String) : [];
    const scope = artifactScope(artifact);
    if (artifact.variant === "percentile") {
        series.forEach((entry, seriesIndex) => {
            const values = Array.isArray(entry.values) ? entry.values : [];
            const labels = Array.isArray(entry.valueLabels) ? entry.valueLabels : [];
            values.forEach((_, valueIndex) => {
                addFact(facts, index, `.series[${seriesIndex}].valueLabels[${valueIndex}]`, entry.name, xLabels[valueIndex], parseNumberish(labels[valueIndex]), scope);
            });
        });
        return;
    }
    series.forEach((entry, seriesIndex) => {
        const values = Array.isArray(entry.values) ? entry.values : [];
        values.forEach((value, valueIndex) => {
            if (xLabels[valueIndex])
                addFact(facts, index, `.series[${seriesIndex}].values[${valueIndex}]`, xLabels[valueIndex], entry.name, value, scope);
        });
    });
    const trendMetric = typeof artifact.yLabel === "string" && artifact.yLabel.trim()
        ? artifact.yLabel
        : typeof artifact.unit === "string" && artifact.unit.trim()
            ? artifact.unit
            : artifact.title;
    series.forEach((entry, seriesIndex) => {
        const values = Array.isArray(entry.values) ? entry.values : [];
        values.forEach((value, valueIndex) => {
            const scoped = [scope, observationScope(xLabels[valueIndex])].filter(Boolean).join("|");
            addFact(facts, index, `.series[${seriesIndex}].values[${valueIndex}]`, entry.name, trendMetric, value, scoped);
        });
    });
}

function extractFacts(artifact: Artifact, index: number, facts: MetricFact[]) {
    if (artifact.kind === "player_card" || artifact.kind === "team_card") extractCardFacts(artifact, index, facts);
    else if (artifact.kind === "compare") extractCompareFacts(artifact, index, facts);
    else if (artifact.kind === "scatter") extractScatterFacts(artifact, index, facts);
    else if (artifact.kind === "table") extractTableFacts(artifact, index, facts);
    else if (artifact.kind === "chart") extractChartFacts(artifact, index, facts);
}

function formatFactValue(value: number): string {
    return String(Number(value.toFixed(6)));
}

export function assertArtifactMetricCoherence(artifacts: Artifact[]) {
    const facts: MetricFact[] = [];
    artifacts.forEach((artifact, index) => extractFacts(artifact, index, facts));
    const groups = new Map<string, MetricFact[]>();
    for (const fact of facts) {
        const key = `${fact.entity}\u0000${fact.metric}`;
        const group = groups.get(key) ?? [];
        group.push(fact);
        groups.set(key, group);
    }
    for (const group of groups.values()) {
        for (let leftIndex = 0; leftIndex < group.length; leftIndex += 1) {
            for (let rightIndex = leftIndex + 1; rightIndex < group.length; rightIndex += 1) {
                const left = group[leftIndex];
                const right = group[rightIndex];
                if (!scopesCompatible(left.scope, right.scope)) continue;
                if (valuesEquivalent(left.value, right.value, left.metric)) continue;
                throw new Error(
                    `Inconsistent artifact values for ${left.entityDisplay} ${left.metricDisplay}: ` +
                    `${formatFactValue(left.value)} at ${left.path} versus ${formatFactValue(right.value)} at ${right.path}. ` +
                    "Keep one source row and one exact value per entity and metric within an answer; correct the artifact or narrow the metric label/scope."
                );
            }
        }
    }
}
