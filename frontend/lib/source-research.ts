import type { SourceSnapshot } from "./integrations";
import { parseMeasure } from "./numeric-semantics";
import { isBostonExample } from "./example-spreadsheets";
import { analysisQuery, columnKey, identifierColumn, literal, nameColumn, quoted, versionedTable } from "./table-analysis";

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
};

export type RankedRow = {
  name: string;
  value: number;
  row: Row;
  rank: number;
  unique: boolean;
};

type Metric = { unit: "$" | "%" | ""; expression: string; heading: string };

function metricSpec(column: string, values: Row[string][], dollars: boolean): Metric | undefined {
  const parsed = values.map(parseMeasure);
  if (!parsed.every(measure => measure && (!measure.unit || measure.unit === "%"))) return;
  const { currency, unit } = parsed[0]!;
  if (!parsed.every(m => m?.currency === currency && m.unit === unit)) return;
  const symbol = dollars || currency ? "$" : unit === "%" ? "%" : "";
  const heading = symbol && !column.includes(symbol) ? `${column} (${symbol})` : column;
  let expression = quoted(column);
  if (values.some(value => typeof value === "string")) {
    let clean = `REPLACE(REPLACE(CAST(${expression} AS VARCHAR), ',', ''), '−', '-')`;
    if (currency || unit) clean = `REPLACE(${clean}, '${symbol}', '')`;
    expression = `CAST(${clean} AS DOUBLE)`;
  }
  return { unit: symbol, expression, heading };
}

export function researchColumns(source: SourceSnapshot) {
  const formats = new Map<string, Metric>();
  const text: string[] = [];
  const groups = new Map<string, (string | number)[]>();
  const boston = isBostonExample(source);
  for (const column of source.columns) {
    if (identifierColumn(column)) continue;
    const values = source.rows.map(row => row[column]).filter(value => value !== null);
    if (!values.length) continue;
    const key = columnKey(column);
    const dimension = /^(year|season|season year|jersey number)$/.test(key);
    const metric = !dimension && metricSpec(column, values, boston && column === "Salary");
    if (metric) {
      formats.set(column, metric);
      continue;
    }
    if (values.every(value => typeof value === "string")) text.push(column);
    const distinct = [...new Set(values)];
    if (distinct.length > 1 && distinct.length <= 50 &&
      distinct.every((value): value is string | number => typeof value === "number" || typeof value === "string" && !!value.trim()))
      groups.set(column, distinct.sort((a, b) => String(a).localeCompare(String(b), "en", { numeric: true })));
  }

  const label = nameColumn(text) || text[0];
  const labels = text.filter(column => column === label ||
    !/^(year|season|team|club|position|status|role|pos|tm|type|conference|division|contract status)$/.test(columnKey(column)));
  for (const name of labels) groups.delete(name);
  const metrics = [...formats.keys()];
  return { labels, metrics, formats, groups, label, metric: metrics[0] };
}

function folded(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

export function rankTable(source: SourceSnapshot, ranking: Ranking) {
  const { label, metric, order, filters, limit, page } = ranking;
  const data = source.rows.filter(row => filters.every(filter => row[filter.column] === filter.value));
  const names = new Map<string, number>();
  const valid: Omit<RankedRow, "rank" | "unique">[] = [];
  for (const row of data) {
    const name = row[label];
    if (typeof name !== "string" || !name.trim()) continue;
    names.set(name, (names.get(name) ?? 0) + 1);
    const measure = parseMeasure(row[metric]);
    if (measure) valid.push({ name, value: measure.value, row });
  }
  valid.sort((a, b) => (order === "Highest" ? b.value - a.value : a.value - b.value) ||
    (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const rows = valid.map((item, i) => ({ ...item, rank: i + 1, unique: names.get(item.name) === 1 }));
  const term = folded(ranking.search);
  const matches = term ? rows.filter(item => folded(item.name).includes(term)) : rows;
  const visible = matches.slice(page * limit, (page + 1) * limit);
  return { rows, matches, visible, omitted: data.length - rows.length };
}

export function rankingSql(source: SourceSnapshot, ranking: Ranking, picked: RankedRow[], spec: Metric) {
  const { label, metric, order, limit, page, filters } = ranking;
  const key = quoted(label);
  const amount = spec.expression;
  const clauses = [`${quoted(metric)} IS NOT NULL`, `TRIM(${key}) <> ''`];
  for (const filter of filters) clauses.push(`${quoted(filter.column)} = ${literal(filter.value)}`);
  if (picked.length) clauses.push(`${key} IN (${picked.map(item => literal(item.name)).join(", ")})`);
  else if (ranking.search.trim())
    clauses.push(`CONTAINS(LOWER(STRIP_ACCENTS(${key})), LOWER(STRIP_ACCENTS(${literal(ranking.search.trim())})))`);
  const direction = order === "Highest" ? "DESC" : "ASC";
  const from = `FROM ${versionedTable(source)}\nWHERE ${clauses.join("\n  AND ")}`;
  const base = `${from}\nORDER BY ${amount} ${direction}, ${key} ASC`;
  const query = picked.length ? base : `${base}\nLIMIT ${limit}${page ? ` OFFSET ${page * limit}` : ""}`;
  const headline = picked.length ? spec.heading : `${order} ${spec.heading}${page ? ` · page ${page + 1}` : ""}`;
  const value = amount === quoted(spec.heading) ? amount : `${amount} AS ${quoted(spec.heading)}`;
  return { key, amount, from, query, headline, select: `SELECT ${key}, ${value}\n${query}` };
}

export function researchCells(source: SourceSnapshot, ranking: Ranking, compare: string[]) {
  const { label, metric, filters } = ranking;
  const { labels, formats, groups } = researchColumns(source);
  const spec = formats.get(metric);
  if (!labels.includes(label) || !spec) throw new Error("Choose a name and a numeric column.");
  if (filters.some(filter => !groups.get(filter.column)?.includes(filter.value)))
    throw new Error("Choose a filter from this source version.");
  const { rows, visible } = rankTable(source, ranking);
  const picked = rows.filter(item => item.unique && compare.includes(item.name));
  if (compare.length && (picked.length !== compare.length || picked.length > 4))
    throw new Error("Select up to four distinct names in the same group.");
  if (!picked.length && !visible.length) throw new Error("Choose a ranking with matching rows.");
  const { key, amount, from, query, headline, select } = rankingSql(source, ranking, picked, spec);
  const chart = analysisQuery(headline, "bar", select, {
    label_column: label, value_column: spec.heading, wide: picked.length !== 2,
  });
  const cells = [chart];
  if (picked.length === 2) {
    const units = spec.unit === "%" ? "Percentage points" : spec.heading;
    const gap = `MAX(${amount}) - MIN(${amount})`;
    cells.push(analysisQuery("Difference", "metric",
      `SELECT ${gap} AS ${quoted(units)}\n${from}\nHAVING COUNT(*) = 2 AND COUNT(DISTINCT ${key}) = 2`));
  }
  cells.push(analysisQuery(picked.length ? "Comparison" : "Ranked rows", "table", `SELECT *\n${query}`, { wide: true }));
  return cells;
}
