import type { AnchorSelector, PiSource } from "./evidence";

const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (...values: unknown[]) => values.find((value): value is string => typeof value === "string" && !!value.trim()) || "";

export const SPOKEN_STATS: Record<string, string> = {
  pts: "points", ast: "assists", reb: "rebounds", stl: "steals", blk: "blocks", gp: "games", min: "minutes", tov: "turnovers", oreb: "offensive rebounds", dreb: "defensive rebounds", pf: "fouls", fgm: "field goals made", fga: "field goal attempts", tpm: "threes made", tpa: "three attempts", ftm: "free throws made", fta: "free throw attempts",
};

export function spokenUnit(unit: string): string {
  return unit === "%" ? "percent" : unit.replace(/\//g, " per ");
}

export function unitNamesStat(column: string, unit: string): boolean {
  if (!unit.trim()) return false;
  const stat = SPOKEN_STATS[column.toLowerCase()] ?? column.toLowerCase();
  return spokenUnit(unit).startsWith(stat);
}

export function evidenceValue(column: string, value: unknown): string {
  if (value == null) return "—";
  if (typeof value === "object") return JSON.stringify(value);
  if (typeof value === "number" && Number.isSafeInteger(value) && /(?:^|[\s_])(salary|salaries|payroll|amount|cost|dollars)(?:$|[\s_])/i.test(column)) {
    return value.toLocaleString("en-US");
  }
  return String(value);
}

export function citationDetails(source: PiSource, anchor: AnchorSelector, prefix = "") {
  const data = record(source.data), meta = record(data.meta), provenance = record(data.provenance);
  const row = source.rows[anchor.row];
  const resolved = !!row && anchor.columns.length > 0 && anchor.columns.every(column => Object.hasOwn(row, column));
  const identityKeys = ["player", "player_name", "name", "team", "team_name"];
  const keys = Object.keys(row ?? {}).filter(key => row[key] != null && String(row[key]).trim() !== "");
  const identityKey = identityKeys.map(name => keys.find(key => key.toLowerCase() === name)).find(Boolean);
  const identity = identityKey && row ? String(row[identityKey]) : "";
  const leadColumn = anchor.columns[0] ?? "";
  const unit = source.units[leadColumn] ?? "";
  const leadValue = resolved && row ? row[leadColumn] : undefined;
  const columnLabel = leadColumn.replace(/[/_-]+/g, " ").replace(/^\w/, c => c.toUpperCase());
  const headline = resolved && row
    ? { identity, column: columnLabel, value: evidenceValue(leadColumn, leadValue), unit: leadValue == null ? "" : unit }
    : null;
  return {
    label: source.label,
    headline,
    table: text(meta.table, source.label, source.tool) || "Not recorded",
    season: text(meta.season, provenance.season, data.season, row?._season) || "Not recorded",
    origin: text(meta.source, provenance.origin, source.tool) || "Dime evidence",
    query: text(data.sql, meta.sql, meta.query, provenance.sql),
    args: source.args,
    count: source.rows.length,
    rows: resolved ? [Object.fromEntries(anchor.columns.map(column => [source.units[column] ? `${column} (${source.units[column]})` : column, row[column]]))] : [],
    extraRows: resolved ? [Object.fromEntries(anchor.columns.filter(column => column !== leadColumn).map(column => [source.units[column] ? `${column} (${source.units[column]})` : column, row[column]]))].filter(entry => Object.keys(entry).length > 0) : [],
    columns: anchor.columns,
    target: resolved ? `${prefix}source-${anchor.ref}-row-${anchor.row}` : null,
  };
}
