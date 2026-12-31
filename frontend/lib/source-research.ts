import type { SourceSnapshot } from "./integrations";
import type { NotebookCell, ResearchLink } from "./notebooks";
import { parseMeasure } from "./numeric-semantics";
import { salaryHeaderUnit } from "./contracts";
import { isBostonExample } from "./example-spreadsheets";
import {
  analysisQuery, columnKey, folded, groupCondition, groupOptions, identifierColumn, inGroup,
  literal, nameColumn, nameKey, playerRows, quoted, rosterGroup, versionedTable,
} from "./table-analysis";

type Row = SourceSnapshot["rows"][number];
type Group = { column: string; value: string | number };

export type Ranking = {
  label: string;
  metric: string;
  order: "Highest" | "Lowest";
  limit: 5 | 10 | 25;
  page: number;
  search: string;
  filters: Group[];
  percentage?: "fraction" | "points";
};

export type RankedRow = {
  name: string;
  value: number;
  row: Row;
  rank: number;
  unique: boolean;
};

export type ComparisonRow = Pick<RankedRow, "name" | "row"> & { value: number | undefined };

export type Metric = { unit: "$" | "%" | ""; expression: string; heading: string; rawPercentage: boolean };

function observation(value: Row[string]) {
  const normalized = typeof value === "string" ? value.trim()
    .replace(/^\$\s*([+−-])/, "$1$")
    .replace(/^([+−-]?\$?)\.(?=\d)/, (_, prefix) => prefix + "0.") : value;
  return parseMeasure(normalized);
}

export function metricValue(value: Row[string]) {
  return observation(value)?.value;
}

function metricSpec(column: string, values: Row[string][], dollars: boolean): Metric | undefined {
  const present = values.filter(value => typeof value !== "string" || !/^(?:[-−–—]|n\/?a|#n\/a|null|dnp)?$/i.test(value.trim()));
  const parsed = present.map(observation);
  if (!parsed.length || !parsed.every(measure => measure && (!measure.unit || measure.unit === "%"))) return;
  const { currency, unit } = parsed[0]!;
  if ((dollars && unit) || !parsed.every(m => m?.unit === unit && (dollars || m.currency === currency))) return;
  const symbol = dollars || currency ? "$" : unit === "%" ? "%" : "";
  const rawPercentage = !symbol && (column.includes("%") || /\b(pct|percent|percentage)\b/.test(columnKey(column)));
  const labeled = column.includes(symbol) || (symbol === "$" && salaryHeaderUnit(column) === "dollars");
  const heading = rawPercentage && !/\(raw\)$/i.test(column) ? `${column} (raw)` : symbol && !labeled ? `${column} (${symbol})` : column;
  let expression = quoted(column);
  if (values.some(value => typeof value === "string")) {
    const clean = `REGEXP_REPLACE(CAST(${expression} AS VARCHAR), '[,$%[:space:]]', '', 'g')`;
    expression = `TRY_CAST(REPLACE(${clean}, '−', '-') AS DOUBLE)`;
  }
  return { unit: symbol, expression, heading, rawPercentage };
}

export function rankingMetric(view: Ranking, spec: Metric): Metric {
  if (!view.percentage) return spec;
  if (!spec.rawPercentage) throw new Error("Choose a percentage scale only for a numeric percentage column.");
  const expression = view.percentage === "fraction" ? `(${spec.expression} * 100)` : spec.expression;
  return { unit: "%", expression, heading: view.metric.includes("%") ? view.metric : `${view.metric} (%)`, rawPercentage: false };
}

function dimension(column: string) {
  return rosterGroup(column) || /\bdate\b|^(dob|jersey number|position|status|role|pos|type|conference|division|contract status)$/.test(columnKey(column));
}

export function researchColumns(source: SourceSnapshot) {
  const formats = new Map<string, Metric>();
  const text: string[] = [];
  const groups = new Map<string, (string | number)[]>();
  const boston = isBostonExample(source);
  for (const column of source.columns) {
    if (identifierColumn(column) && !rosterGroup(column)) continue;
    const values = source.rows.map(row => row[column]).filter(value => value !== null);
    if (!values.length) continue;
    const dollars = (boston && column === "Salary") || salaryHeaderUnit(column) === "dollars";
    const metric = !dimension(column) && metricSpec(column, values, dollars);
    if (metric) {
      formats.set(column, metric);
      continue;
    }
    if (values.every(value => typeof value === "string")) text.push(column);
    const distinct = groupOptions(values);
    if (distinct.length > 1 && distinct.length <= 50) groups.set(column, distinct);
  }

  const label = nameColumn(text) || text.find(column => !dimension(column)) || text[0];
  const labels = text.filter(column => column === label || !dimension(column));
  for (const name of labels) groups.delete(name);
  const metrics = [...formats.keys()];
  return { labels, metrics, formats, groups, label, metric: metrics[0] };
}

export function rankTable(source: SourceSnapshot, ranking: Ranking) {
  const { label, metric, order, filters, limit, page } = ranking;
  const filtered = source.rows.filter(row => filters.every(filter => inGroup(row[filter.column], filter.value)));
  const { rows: data, totals } = playerRows(filtered, label);
  // A player can stay in the comparison even when this metric is blank.
  const names = new Map<string, ComparisonRow | null>();
  const valid: Omit<RankedRow, "rank" | "unique">[] = [];
  for (const row of data) {
    const name = row[label];
    if (typeof name !== "string" || !name.trim()) continue;
    const key = nameKey(name);
    const value = metricValue(row[metric]);
    const item = value === undefined ? { name, value, row }
      : { name, value: ranking.percentage === "fraction" ? value * 100 : value, row };
    names.set(key, names.has(key) ? null : item);
    if (item.value !== undefined) valid.push(item);
  }
  valid.sort((a, b) => (order === "Highest" ? b.value - a.value : a.value - b.value) ||
    (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const rows = valid.map((item, i) => ({ ...item, rank: i + 1, unique: !!names.get(nameKey(item.name)) }));
  const term = folded(ranking.search);
  const matches = term ? rows.filter(item => folded(item.name).includes(term)) : rows;
  const visible = matches.slice(page * limit, (page + 1) * limit);
  function comparisonRow(name: string) {
    const item = names.get(nameKey(name));
    return item?.name === name ? item : undefined;
  }
  return { rows, matches, visible, omitted: data.length - rows.length, totals, comparisonRow };
}

export function rankingSql(source: SourceSnapshot, ranking: Ranking, picked: Pick<RankedRow, "name">[], format: Metric) {
  const { label, order, limit, page, filters } = ranking;
  const spec = rankingMetric(ranking, format);
  const key = quoted(label);
  const amount = spec.expression;
  const clauses = [`${amount} IS NOT NULL`, `TRIM(${key}) <> ''`];
  const { condition } = playerRows(source.rows, label);
  if (condition) clauses.push(condition);
  for (const filter of filters) clauses.push(groupCondition(source, filter.column, filter.value));
  if (picked.length) clauses.push(`${key} IN (${picked.map(item => literal(item.name)).join(", ")})`);
  else if (ranking.search.trim())
    clauses.push(`CONTAINS(LOWER(STRIP_ACCENTS(${key})), LOWER(STRIP_ACCENTS(${literal(ranking.search.trim())})))`);
  const direction = order === "Highest" ? "DESC" : "ASC";
  const from = `FROM ${versionedTable(source)}\nWHERE ${clauses.join("\n  AND ")}`;
  const base = `${from}\nORDER BY ${amount} ${direction}, ${key} ASC`;
  const query = picked.length ? base : `${base}\nLIMIT ${limit}${page ? ` OFFSET ${page * limit}` : ""}`;
  const headline = picked.length ? spec.heading : `${order} ${spec.heading}${page ? ` · page ${page + 1}` : ""}`;
  const value = amount === quoted(spec.heading) ? amount : `${amount} AS ${quoted(spec.heading)}`;
  return { spec, key, amount, from, query, headline, select: `SELECT ${key}, ${value}\n${query}` };
}

export function researchCells(source: SourceSnapshot, ranking: Ranking, compare: string[]) {
  const { label, metric, filters } = ranking;
  const { labels, formats, groups } = researchColumns(source);
  const format = formats.get(metric);
  if (!labels.includes(label)) throw new Error(`Check the names in “${label}”. This version needs a text column.`);
  if (!format) throw new Error(`Check “${metric}”. This version needs a numeric column with consistent units.`);
  const missing = filters.find(filter => !groups.get(filter.column)?.includes(filter.value));
  if (missing) throw new Error(`The filter “${missing.column} · ${missing.value}” isn’t available in this version.`);
  const { rows, visible } = rankTable(source, ranking);
  const picked = rows.filter(item => item.unique && compare.includes(item.name));
  if (compare.length > 4 || new Set(compare).size !== compare.length)
    throw new Error("Select up to four distinct names in the same group.");
  const unavailable = compare.find(name => !picked.some(row => row.name === name));
  if (unavailable) {
    if (rows.some(row => row.name === unavailable))
      throw new Error(`“${unavailable}” appears more than once. Filter to one row per player or use distinct names.`);
    throw new Error(`“${unavailable}” has no matching row with a value for ${metric}. Check the name and filters.`);
  }
  if (!picked.length && !visible.length) throw new Error("Choose a ranking with matching rows.");
  const { spec, key, amount, from, query, headline, select } = rankingSql(source, ranking, picked, format);
  const group = crypto.randomUUID();
  const view = picked.length ? { ...ranking, page: 0, search: "" } : ranking;
  const cell = (output: ResearchLink["output"], ...args: Parameters<typeof analysisQuery>): NotebookCell => ({
    ...analysisQuery(...args),
    analysis: { kind: "research", group, output, unit: format.unit, selected: compare, view },
  });
  const chart = cell("ranking", headline, "bar", select, {
    label_column: label, value_column: spec.heading, wide: picked.length !== 2,
  });
  const cells = [chart];
  if (picked.length === 2) {
    const units = spec.unit === "%" ? "Percentage points" : spec.heading;
    const gap = `MAX(${amount}) - MIN(${amount})`;
    cells.push(cell("difference", "Difference", "metric",
      `SELECT ${gap} AS ${quoted(units)}\n${from}\nHAVING COUNT(*) = 2 AND COUNT(DISTINCT ${key}) = 2`));
  }
  let fields = ranking.percentage === "fraction" ? `* REPLACE (${amount} AS ${quoted(metric)})` : "*";
  const renames = [...formats].flatMap(([column, field]) => {
    const heading = column === metric ? spec.heading : field.heading;
    if (!field.rawPercentage || source.columns.some(name => name.toLowerCase() === heading.toLowerCase())) return [];
    return [`${quoted(column)} AS ${quoted(heading)}`];
  });
  if (renames.length) fields += ` RENAME (${renames.join(", ")})`;
  cells.push(cell("rows", picked.length ? "Comparison" : "Ranked rows", "table", `SELECT ${fields}\n${query}`, { wide: true }));
  return cells;
}
