"use client";

import { useMemo, useRef, useState } from "react";
import { ArrowDownIcon, ArrowUpIcon, ArrowsLeftRightIcon, DotsThreeIcon, PushPinIcon } from "@phosphor-icons/react";
import { columnSizingFeature, createColumnHelper, metaHelper, rowSortingFeature, tableFeatures, useTable, type SortingState } from "@tanstack/react-table";
import type { WarehouseColumn } from "@/lib/warehouse";
import { Tooltip } from "@/components/motion/tooltip";
import { Button } from "@/components/ds/Button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useTouchCapable } from "@/lib/hooks/use-touch-capable";
import { analyticalColumnGroup, analyticalColumnGroupRank, columnDecimalPrecision, columnLabel, columnScaleHint, fmtCell, isFractionUnit, isIdColumn, isNumericType, type WarehouseColumnGroup } from "./format";
import { TableScrollRegion } from "./scroll-region";
import { addPlayerToCompare, openPlayerDetail, playerReferenceForRow, playerReferenceKey, type PlayerReference } from "./row-actions";

export type WarehouseRow = Record<string, unknown>;

export type SampleShape = {
  playerNameCol: string | null;
  teamCols: Set<string>;
};

type GridColumnMeta = {
  warehouseColumn: WarehouseColumn;
  numeric: boolean;
};

const gridFeatures = tableFeatures({
  columnSizingFeature,
  rowSortingFeature,
  columnMeta: metaHelper<GridColumnMeta>(),
});
const columnHelper = createColumnHelper<typeof gridFeatures, WarehouseRow>();
const rowIdentityIds = new WeakMap<WarehouseRow, string>();
let nextRowIdentity = 0;
const getRowId = (row: WarehouseRow) => {
  const existing = rowIdentityIds.get(row);
  if (existing) return existing;
  nextRowIdentity += 1;
  const created = `row-${nextRowIdentity}`;
  rowIdentityIds.set(row, created);
  return created;
};

const CELL_PADDING = 26;

const HEADER_COMPACT: Record<string, string> = {
  apg: "AST",
  ast: "AST",
  ast_to: "AST/TO",
  assists: "AST",
  blk: "BLK",
  blocks: "BLK",
  bpg: "BLK",
  bpm: "BPM",
  dbpm: "DBPM",
  def_rating: "DEF RTG",
  defensive_rating: "DEF RTG",
  defrtg: "DEF RTG",
  dreb: "DREB",
  drtg: "DEF RTG",
  effective_fg: "eFG",
  efg: "eFG",
  fg: "FG",
  fg2: "2P",
  fg3: "3P",
  fga_pg: "FGA/G",
  fgm_pg: "FGM/G",
  ft: "FT",
  ftr: "FTr",
  g: "GP",
  games: "GP",
  games_played: "GP",
  gp: "GP",
  gs: "GS",
  l: "L",
  l_pct: "L",
  loss: "L",
  loss_pct: "L",
  losses: "L",
  losspct: "L",
  min: "MIN",
  minutes: "MIN",
  minutes_per_game: "MIN",
  mpg: "MIN",
  net_rating: "NET RTG",
  netrtg: "NET RTG",
  obpm: "OBPM",
  off_rating: "OFF RTG",
  offensive_rating: "OFF RTG",
  offrtg: "OFF RTG",
  oreb: "OREB",
  ortg: "OFF RTG",
  pace: "PACE",
  pace_per40: "PACE/40",
  per: "PER",
  pie: "PIE",
  points: "PTS",
  poss: "POSS",
  ppg: "PTS",
  pts: "PTS",
  reb: "REB",
  rebounds: "REB",
  rpg: "REB",
  spg: "STL",
  stl: "STL",
  steals: "STL",
  to: "TOV",
  tov: "TOV",
  tm_tov: "Team TOV",
  true_shooting: "TS",
  ts: "TS",
  turnovers: "TOV",
  usage_rate: "USG",
  usg: "USG",
  vorp: "VORP",
  w: "W",
  w_pct: "W",
  win: "W",
  win_pct: "W",
  winpct: "W",
  wins: "W",
  ws: "WS",
};

function headerBaseName(name: string): string {
  return name.toLowerCase().replace(/^(e|sp_work)_/, "").replace(/_(pct|percent)$/, "");
}

function headerText(column: WarehouseColumn): string {
  const base = headerBaseName(column.name);
  const unprefixed = column.name.toLowerCase().replace(/^(e|sp_work)_/, "");
  const estimated = /^(e|sp_work)_/i.test(column.name);
  const mapped = HEADER_COMPACT[unprefixed] ?? HEADER_COMPACT[base] ?? columnLabel(column);
  const hint = columnScaleHint(column);
  const intrinsicPercent = /^(ts|true_shooting|efg|effective_fg)$/i.test(base);
  let label = mapped;
  if ((hint === "%" || intrinsicPercent) && !label.endsWith("%")) label = `${label}%`;
  else if (hint === "per game") label = `${label}/G`;
  else if (hint === "per 100") label = `${label}/100`;
  return `${estimated ? "Est. " : ""}${label}`;
}

function headerTextNeed(column: WarehouseColumn): number {
  return headerText(column).length * 6 + 8;
}

function cellContentLength(column: WarehouseColumn, rows: WarehouseRow[], precision: number | null): number {
  let cellLength = 0;
  rows.forEach(row => {
    const value = row[column.name];
    if (value != null) cellLength = Math.max(cellLength, fmtCell(value, precision).length);
  });
  return cellLength;
}

function columnNeed(column: WarehouseColumn, rows: WarehouseRow[], precision: number | null): number {
  const cellLength = cellContentLength(column, rows, precision);
  const headerLength = headerTextNeed(column);
  const contentLength = Math.max(headerLength, Math.min(cellLength, 24) * 7.7);
  return contentLength + CELL_PADDING;
}

const NUMERIC_WIDTH_CAP = 116;
const IDENTITY_WIDTH_CAP = 176;
const IDENTITY_WIDTH_MIN = 112;
const TEXT_WIDTH_CAP = 208;
const TEXT_WIDTH_MIN = 72;
const ORDINAL_WIDTH = 48;

const NUMERIC_WIDTHS: Record<WarehouseColumnGroup, { max: number; floor: number }> = {
  context: { max: 76, floor: 42 },
  rating: { max: 116, floor: 72 },
  shooting: { max: 106, floor: 58 },
  production: { max: 92, floor: 54 },
  volume: { max: 92, floor: 54 },
  rank: { max: 76, floor: 42 },
  other: { max: 96, floor: 56 },
};

function numericWidthTarget(column: WarehouseColumn, need: number): number {
  const target = NUMERIC_WIDTHS[analyticalColumnGroup(column.name)];
  return Math.min(target.max, need);
}

function numericWidthFloor(column: WarehouseColumn): number {
  return NUMERIC_WIDTHS[analyticalColumnGroup(column.name)].floor;
}

function columnWidthFloor(column: WarehouseColumn, index: number): number {
  if (!isNumericType(column.type)) return index === 0 ? IDENTITY_WIDTH_MIN : TEXT_WIDTH_MIN;
  return numericWidthFloor(column);
}

function contentWidths(columns: WarehouseColumn[], rows: WarehouseRow[], precisionByColumn: Map<string, number | null>): Map<string, number> {
  const widths = columns.map((column, index) => {
    const need = columnNeed(column, rows, precisionByColumn.get(column.name) ?? null);
    if (!isNumericType(column.type)) return Math.min(index === 0 ? IDENTITY_WIDTH_CAP : TEXT_WIDTH_CAP, need);
    return numericWidthTarget(column, need);
  });
  return new Map(columns.map((column, index) => [column.name, widths[index]]));
}

function reduceTowardFloor(widths: number[], indexes: number[], floors: number[], amount: number): number {
  let remaining = amount;
  for (let round = 0; round < 8 && remaining > 0.5; round += 1) {
    const eligible = indexes.filter(index => widths[index] > floors[index] + 0.5);
    const excess = eligible.reduce((sum, index) => sum + widths[index] - floors[index], 0);
    if (!eligible.length || excess <= 0) break;
    const needed = remaining;
    let consumed = 0;
    eligible.forEach(index => {
      const reduction = Math.min(widths[index] - floors[index], needed * ((widths[index] - floors[index]) / excess));
      widths[index] -= reduction;
      consumed += reduction;
    });
    remaining -= consumed;
    if (consumed <= 0.5) break;
  }
  return remaining;
}

function shrunkWidths(columns: WarehouseColumn[], content: Map<string, number>, available: number): Map<string, number> {
  const floors = columns.map((column, index) => columnWidthFloor(column, index));
  const widths = columns.map(column => content.get(column.name) ?? 96);
  let deficit = widths.reduce((sum, width) => sum + width, 0) - available;
  const textIndexes = columns.map((column, index) => index).filter(index => !isNumericType(columns[index].type));
  const numericIndexes = columns.map((column, index) => index).filter(index => isNumericType(columns[index].type));
  deficit = reduceTowardFloor(widths, textIndexes.filter(index => index !== 0), floors, deficit);
  deficit = reduceTowardFloor(widths, textIndexes.filter(index => index === 0), floors, deficit);
  (["rank", "volume", "context", "other", "production", "shooting", "rating"] as WarehouseColumnGroup[]).forEach(group => {
    const indexes = numericIndexes.filter(index => analyticalColumnGroup(columns[index].name) === group);
    if (!indexes.length || deficit <= 0.5) return;
    deficit = reduceTowardFloor(widths, indexes, floors, deficit);
  });
  return new Map(columns.map((column, index) => [column.name, widths[index]]));
}

function fittedWidths(columns: WarehouseColumn[], rows: WarehouseRow[], availableWidth: number, precisionByColumn: Map<string, number | null>, activeSortId?: string): Map<string, number> {
  if (availableWidth < 100) return new Map();
  const content = contentWidths(columns, rows, precisionByColumn);
  if (activeSortId) {
    const activeNeed = content.get(activeSortId);
    if (activeNeed != null) content.set(activeSortId, activeNeed + 14);
  }
  const widths = columns.map(column => content.get(column.name) ?? 96);
  const totalNeed = widths.reduce((sum, need) => sum + need, 0);
  const available = availableWidth - ORDINAL_WIDTH - 1;
  if (totalNeed <= available) return content;
  return shrunkWidths(columns, content, available);
}

function numericPrecision(column: WarehouseColumn, rows: WarehouseRow[]): number | null {
  if (!isNumericType(column.type)) return null;
  if (/^floorprint(?:_|$)/i.test(column.name)) return 1;
  return columnDecimalPrecision(rows.map(row => row[column.name]));
}

export function countFittingColumns(columns: WarehouseColumn[], rows: WarehouseRow[], width: number, minimum = 1): number {
  if (width < 100) return Math.min(minimum, columns.length);
  const budget = width - ORDINAL_WIDTH - 4;
  const precisionByColumn = new Map<string, number | null>(columns.map(column => [column.name, numericPrecision(column, rows)]));
  const widths = contentWidths(columns, rows, precisionByColumn);
  let used = 0;
  let count = 0;
  for (const column of columns) {
    const need = widths.get(column.name) ?? NUMERIC_WIDTH_CAP;
    if (count >= minimum && used + need > budget) break;
    used += need;
    count += 1;
  }
  return Math.max(count, Math.min(minimum, columns.length));
}

function widthStyle(width: number | undefined): React.CSSProperties | undefined {
  return width ? { width: `${width}px`, minWidth: `${width}px`, maxWidth: `${width}px` } : undefined;
}

function expandedWidths(columns: WarehouseColumn[], rows: WarehouseRow[], precisionByColumn: Map<string, number | null>): Map<string, number> {
  const content = contentWidths(columns, rows, precisionByColumn);
  return new Map(columns.map(column => {
    const minimum = isNumericType(column.type) ? numericWidthFloor(column) : 48;
    return [column.name, Math.min(280, Math.max(minimum, content.get(column.name) ?? minimum))];
  }));
}

function compareCellValues(valueA: unknown, valueB: unknown): number {
  if (typeof valueA === "number" && typeof valueB === "number") return valueA - valueB;
  return String(valueA).localeCompare(String(valueB), undefined, { numeric: true, sensitivity: "base" });
}

const IMPACT_METRIC_RE = /^(pie|per|obpm|dbpm|bpm|vorp)$/;

function isRateMetricColumn(name: string): boolean {
  const base = name.toLowerCase().replace(/^(e|sp_work)_/, "");
  return /^(off|def|net)(_rating|rtg)$/.test(base) || /^(o|d)?rtg$/.test(base) || /^(offensive|defensive)_rating$/.test(base) || IMPACT_METRIC_RE.test(base) || /^floorprint(?:_|$)/.test(base);
}

type SampleKey = { minutesOf: (row: WarehouseRow) => number | null; lowThreshold: number; legend: string; compactLegend: string } | null;

const TOTAL_MINUTES_FLOOR = 150;

function numericColumns(columns: WarehouseColumn[]): Set<string> {
  return new Set(columns.filter(column => isNumericType(column.type)).map(column => column.name.toLowerCase()));
}

function medianOf(rows: WarehouseRow[], key: string): number {
  const values = rows.map(row => row[key]).filter((value): value is number => typeof value === "number").sort((a, b) => a - b);
  return values.length ? values[Math.floor(values.length / 2)] : 0;
}

function sampleKeyFor(columns: WarehouseColumn[], rows: WarehouseRow[]): SampleKey {
  const numeric = numericColumns(columns);
  const games = columns.find(column => /^(gp|g|games|games_played)$/i.test(column.name) && numeric.has(column.name.toLowerCase()));
  const minutes = columns.find(column => /^(min|mpg|minutes|minutes_per_game)$/i.test(column.name) && numeric.has(column.name.toLowerCase()));
  if (minutes) {
    const perGame = medianOf(rows, minutes.name) < 60;
    if (perGame && games) return {
      lowThreshold: TOTAL_MINUTES_FLOOR,
      legend: `fewer than ${TOTAL_MINUTES_FLOOR} total minutes`,
      compactLegend: `under ${TOTAL_MINUTES_FLOOR} total min`,
      minutesOf: row => typeof row[games.name] === "number" && typeof row[minutes.name] === "number" ? (row[games.name] as number) * (row[minutes.name] as number) : null,
    };
    if (perGame) return {
      lowThreshold: 8,
      legend: "fewer than 8 minutes per game",
      compactLegend: "under 8 min/game",
      minutesOf: row => typeof row[minutes.name] === "number" ? row[minutes.name] as number : null,
    };
    return {
      lowThreshold: TOTAL_MINUTES_FLOOR,
      legend: `fewer than ${TOTAL_MINUTES_FLOOR} minutes`,
      compactLegend: `under ${TOTAL_MINUTES_FLOOR} min`,
      minutesOf: row => typeof row[minutes.name] === "number" ? row[minutes.name] as number : null,
    };
  }
  if (games) return {
    lowThreshold: 10,
    legend: "fewer than 10 games",
    compactLegend: "under 10 games",
    minutesOf: row => typeof row[games.name] === "number" ? row[games.name] as number : null,
  };
  return null;
}

function qualifiedSort(rows: WarehouseRow[], entry: { id: string; desc: boolean }, sample: Exclude<SampleKey, null>): WarehouseRow[] {
  const qualified = (row: WarehouseRow): boolean => {
    const minutes = sample.minutesOf(row);
    return minutes != null && minutes >= sample.lowThreshold;
  };
  return [...rows].sort((rowA, rowB) => {
    const qualA = qualified(rowA);
    const qualB = qualified(rowB);
    if (qualA !== qualB) return qualA ? -1 : 1;
    const valueA = rowA[entry.id];
    const valueB = rowB[entry.id];
    if (typeof valueA !== "number" && typeof valueB !== "number") return 0;
    if (typeof valueA !== "number") return 1;
    if (typeof valueB !== "number") return -1;
    return entry.desc ? valueB - valueA : valueA - valueB;
  });
}

function sortWarehouseRows(rows: WarehouseRow[], sorting: SortingState, stabilized: boolean, sample: SampleKey): WarehouseRow[] {
  if (!sorting.length) return rows;
  if (stabilized && sorting.length === 1 && sample && isRateMetricColumn(sorting[0].id)) return qualifiedSort(rows, sorting[0], sample);
  return [...rows].sort((rowA, rowB) => {
    for (const entry of sorting) {
      const valueA = rowA[entry.id];
      const valueB = rowB[entry.id];
      if (valueA == null && valueB == null) continue;
      if (valueA == null) return 1;
      if (valueB == null) return -1;
      const delta = compareCellValues(valueA, valueB);
      if (delta) return entry.desc ? -delta : delta;
    }
    return 0;
  });
}

function nextSortingState(current: SortingState, column: WarehouseColumn, numeric: boolean): SortingState {
  const existing = current.find(entry => entry.id === column.name);
  if (!existing) return [{ id: column.name, desc: numeric }];
  if (numeric) return existing.desc ? [{ id: column.name, desc: false }] : [];
  return existing.desc ? [] : [{ id: column.name, desc: true }];
}

function displayNumber(raw: number, column: WarehouseColumn, precision: number | null, fractionMultiplier: number): { value: number; precision: number | null } {
  if (!isFractionUnit(column.unit)) return { value: raw, precision };
  const multiplier = fractionMultiplier === 100 && Math.abs(raw) > 1.000001 ? 1 : fractionMultiplier;
  return { value: raw * multiplier, precision: precision == null ? null : Math.max(precision - (multiplier === 100 ? 2 : 0), 0) };
}

function fractionDisplayMultiplier(column: WarehouseColumn, rows: WarehouseRow[]): number {
  if (!isFractionUnit(column.unit)) return 1;
  const values = rows.map(row => row[column.name]).filter((value): value is number => typeof value === "number" && Number.isFinite(value)).map(value => Math.abs(value)).sort((a, b) => a - b);
  if (!values.length) return 100;
  const median = values[Math.floor(values.length / 2)];
  return median > 1.000001 ? 1 : 100;
}

function isSignedMetricColumn(name: string): boolean {
  return /plus_?minus|net_?rating|netrtg/i.test(name) || /(^|_)diff(erence)?$/i.test(name) || /^floorprint(?:_|$)/i.test(name);
}

function metricTierTone(name: string): string {
  const group = analyticalColumnGroup(name);
  if (group === "rating") return "text-ink font-medium";
  if ((group === "shooting" || group === "production") && analyticalColumnGroupRank(name) < 3) return "text-ink-2 font-normal";
  return "text-ink-3 font-normal";
}

function cellContent(raw: unknown, column: WarehouseColumn, shape: SampleShape, numeric: boolean, precision: number | null, lowSample: boolean, fractionMultiplier: number): React.ReactNode {
  if (raw == null) return <span className="text-ink-3">-</span>;
  if (numeric && typeof raw === "number" && isIdColumn(column.name)) return <span className="font-mono text-ink-3">{String(raw)}</span>;
  if (!numeric && column.name === shape.playerNameCol && typeof raw === "string") return <span className={`font-medium ${lowSample ? "text-ink-2" : "text-ink"}`}>{raw}</span>;
  if (!numeric && shape.teamCols.has(column.name) && typeof raw === "string") return <span className="text-ink-3">{raw}</span>;
  if (numeric && typeof raw === "number") {
    const display = displayNumber(raw, column, precision, fractionMultiplier);
    const signed = isSignedMetricColumn(column.name);
    const formatted = fmtCell(display.value, isIdColumn(column.name) ? null : display.precision);
    const text = signed && display.value > 0 ? `+${formatted}` : formatted;
    const tone = lowSample ? "text-ink-3" : signed && display.value < 0 ? "text-red" : metricTierTone(column.name);
    return <span className={`tabular-nums ${tone}`}>{text}</span>;
  }
  return fmtCell(raw);
}

function rowIsLowSample(row: WarehouseRow, sample: SampleKey): boolean {
  if (!sample) return false;
  const minutes = sample.minutesOf(row);
  return minutes != null && minutes < sample.lowThreshold;
}

export function splitSmallSamples(columns: WarehouseColumn[], rows: WarehouseRow[]): { legend: string | null; compactLegend: string | null; small: WarehouseRow[]; standard: WarehouseRow[] } {
  const sample = sampleKeyFor(columns, rows);
  if (!sample) return { legend: null, compactLegend: null, small: [], standard: rows };
  const small: WarehouseRow[] = [];
  const standard: WarehouseRow[] = [];
  rows.forEach(row => {
    if (rowIsLowSample(row, sample)) small.push(row);
    else standard.push(row);
  });
  return { legend: small.length ? sample.legend : null, compactLegend: small.length ? sample.compactLegend : null, small, standard };
}

const METRIC_EXPANSIONS: Record<string, string> = {
  ast: "Assists",
  blk: "Blocks",
  bpm: "Box plus-minus",
  dbpm: "Defensive box plus-minus",
  defrtg: "Defensive rating",
  drtg: "Defensive rating",
  efg: "Effective field goal percentage",
  fg: "Field goal percentage",
  fg3: "Three-point percentage",
  floorprint: "Floorprint",
  floorprint_box: "Floorprint box component",
  floorprint_box_defense: "Floorprint defensive box component",
  floorprint_box_offense: "Floorprint offensive box component",
  floorprint_defense: "Floorprint defense",
  floorprint_lineup: "Floorprint lineup component",
  floorprint_offense: "Floorprint offense",
  ft: "Free throw percentage",
  gp: "Games played",
  min: "Minutes",
  mpg: "Minutes per game",
  netrtg: "Net rating",
  obpm: "Offensive box plus-minus",
  offrtg: "Offensive rating",
  ortg: "Offensive rating",
  per: "Player efficiency rating",
  pie: "Player impact estimate",
  prior_floorprint: "Prior Floorprint",
  pts: "Points",
  reb: "Rebounds",
  stl: "Steals",
  tov: "Turnovers",
  ts: "True shooting percentage",
  usg: "Usage rate",
  vorp: "Value over replacement player",
  ws: "Win shares",
};

function metricExpansion(column: WarehouseColumn): string | null {
  const raw = column.name.toLowerCase();
  const estimated = raw.startsWith("e_");
  const base = raw.replace(/^(e|sp_work)_/, "");
  const withoutScale = base.replace(/_(pct|percent)$/, "");
  const hadScaleSuffix = withoutScale !== base;
  const key = METRIC_EXPANSIONS[base] ? base : withoutScale;
  const expansion = METRIC_EXPANSIONS[key];
  if (!expansion) return null;
  const qualify = (text: string) => estimated ? `Estimated ${text.charAt(0).toLowerCase()}${text.slice(1)}` : text;
  const unit = (column.unit ?? "").toLowerCase();
  const rateColumn = hadScaleSuffix || /^(fraction_0_1|pct_0_100|percent|pct)$/i.test(unit);
  if (!rateColumn) {
    if (key === "fg") return qualify("Field goals");
    if (key === "fg3") return qualify("Three-point field goals");
    if (key === "ft") return qualify("Free throws");
  }
  if (unit === "minutes_per_game" && key === "min") return qualify("Minutes per game");
  if (unit === "points_per_game" && key === "pts") return qualify("Points per game");
  if (unit === "rebounds_per_game" && key === "reb") return qualify("Rebounds per game");
  if (unit === "assists_per_game" && key === "ast") return qualify("Assists per game");
  return qualify(expansion);
}

function scaleDescription(hint: string): string {
  if (hint === "%") return "percent scale";
  if (hint === "per 100") return "per 100 possessions";
  if (hint === "0–1") return "0 to 1 scale";
  return hint;
}

function scaleIsInExpansion(expansion: string | null, hint: string | null): boolean {
  return Boolean(expansion && hint?.startsWith("per ") && expansion.toLowerCase().endsWith(hint));
}

function headerTooltip(column: WarehouseColumn): string | null {
  const expansion = metricExpansion(column);
  const label = columnLabel(column);
  const hint = columnScaleHint(column);
  const expandsLabel = expansion != null && expansion.toLowerCase() !== label.toLowerCase();
  const scaleText = scaleIsInExpansion(expansion, hint) ? null : hint;
  if (!expandsLabel && !column.note && !scaleText) return null;
  const parts = [expansion ?? label];
  if (scaleText) parts.push(scaleDescription(scaleText));
  if (column.note) parts.push(column.note);
  return parts.join(", ");
}

function SortCaret({ direction }: { direction: "asc" | "desc" }) {
  if (direction === "asc") return <ArrowUpIcon aria-hidden="true" width={14} height={14} className="shrink-0 text-accent-ink" />;
  return <ArrowDownIcon aria-hidden="true" width={14} height={14} className="shrink-0 text-accent-ink" />;
}

function PlayerRowActions({ player, pinned, pending, touch, onPin, onCompare }: { player: PlayerReference; pinned: boolean; pending: boolean; touch: boolean; onPin: () => void; onCompare: () => void }) {
  const [open, setOpen] = useState(false);
  if (touch) return <div className="absolute inset-0 flex items-center justify-center">
    <Popover open={open} onOpenChange={setOpen}><PopoverTrigger asChild><Button type="button" variant="quiet" size="xs" aria-label={`Actions for ${player.name}`} title={`Actions for ${player.name}`} className={`h-full min-h-11 w-full min-w-11 justify-center px-0 ${pinned ? "text-accent-ink" : "text-ink-3 hover:text-ink"}`} onClick={event => event.stopPropagation()}>
      {pinned ? <PushPinIcon aria-hidden="true" weight="fill" width={16} height={16} /> : <DotsThreeIcon aria-hidden="true" width={16} height={16} />}
    </Button></PopoverTrigger>
      <PopoverContent align="start" side="right" aria-label={`Actions for ${player.name}`} className="w-48 gap-0.5 p-1.5">
        <Button type="button" variant="quiet" size="sm" loading={pending} aria-label={`Compare ${player.name}`} className="min-h-11 w-full justify-start" onClick={() => { setOpen(false); onCompare(); }}><ArrowsLeftRightIcon aria-hidden="true" width={14} height={14} />Compare</Button>
        <Button type="button" variant="quiet" size="sm" aria-pressed={pinned} aria-label={pinned ? `Unpin ${player.name}` : `Pin ${player.name}`} className="min-h-11 w-full justify-start" onClick={() => { setOpen(false); onPin(); }}><PushPinIcon aria-hidden="true" weight={pinned ? "fill" : "regular"} width={14} height={14} />{pinned ? "Unpin" : "Pin"}</Button>
      </PopoverContent>
    </Popover>
  </div>;
  return <div className="pointer-events-none invisible absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-150 group-hover:visible group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:visible group-focus-within:pointer-events-auto group-focus-within:opacity-100 motion-reduce:transition-none">
    <Button type="button" variant="quiet" size="xs" loading={pending} aria-label={`Compare ${player.name}`} title={`Compare ${player.name}`} className="h-8 w-6 justify-center px-0 text-ink-3 hover:text-ink" style={{ minWidth: 24, minHeight: 32 }} onClick={event => { event.stopPropagation(); onCompare(); }}>
      <ArrowsLeftRightIcon aria-hidden="true" width={14} height={14} />
    </Button>
    <Button type="button" variant="quiet" size="xs" aria-pressed={pinned} aria-label={pinned ? `Unpin ${player.name}` : `Pin ${player.name}`} title={pinned ? `Unpin ${player.name}` : `Pin ${player.name}`} className={`h-8 w-6 justify-center px-0 ${pinned ? "text-accent-ink" : "text-ink-3 hover:text-ink"}`} style={{ minWidth: 24, minHeight: 32 }} onClick={event => { event.stopPropagation(); onPin(); }}>
      <PushPinIcon aria-hidden="true" weight={pinned ? "fill" : "regular"} width={14} height={14} />
    </Button>
  </div>;
}

const COLUMN_GROUP_LABELS: Partial<Record<WarehouseColumnGroup, string>> = {
  rating: "Impact",
  shooting: "Shooting",
  production: "Production",
  volume: "Volume",
  context: "Context",
  rank: "Ranks",
};

type ColumnGroupSegment = {
  key: WarehouseColumnGroup | null;
  start: number;
  length: number;
};

function columnGroupSegments(columns: WarehouseColumn[]): ColumnGroupSegment[] {
  const segments: ColumnGroupSegment[] = [];
  columns.forEach((column, index) => {
    const key = isNumericType(column.type) ? analyticalColumnGroup(column.name) : null;
    const last = segments[segments.length - 1];
    if (index > 0 && key !== null && last?.key === key) last.length += 1;
    else segments.push({ key, start: index, length: 1 });
  });
  return segments;
}

function ColumnGroupHeader({ columns, pinnedFirst }: { columns: WarehouseColumn[]; pinnedFirst: boolean }) {
  const segments = columnGroupSegments(columns);
  const labels = new Set(segments.map(segment => segment.key ? COLUMN_GROUP_LABELS[segment.key] : null).filter(Boolean));
  if (labels.size < 2) return null;
  return <tr>
    <td aria-hidden="true" style={widthStyle(ORDINAL_WIDTH)} className="border-b border-transparent px-1 pb-1 pt-1.5" />
    {segments.map(segment => {
      const label = segment.key ? COLUMN_GROUP_LABELS[segment.key] ?? null : null;
      const pinned = pinnedFirst && segment.start === 0;
      return <th key={segment.start} colSpan={segment.length} scope={label ? "colgroup" : undefined} aria-hidden={label ? undefined : true} className={`border-b ${label ? "border-line" : "border-transparent"} px-2 pb-1 pt-1.5 align-bottom text-center font-head text-[0.6875rem] font-semibold leading-3 text-ink-3 ${pinned ? "sticky left-0 z-30 border-r border-line bg-page text-left" : ""}`}>
        {label ? <span className="block truncate">{label}</span> : null}
      </th>;
    })}
  </tr>;
}

export function WarehouseSampleGrid({ columns, rows, shape, fitted, width, version, sorting, onSortingChange, sortable, stabilizedDefault, sampleBasisColumns = columns }: { columns: WarehouseColumn[]; rows: WarehouseRow[]; shape: SampleShape; fitted: boolean; width: number; version: unknown; sorting: SortingState; onSortingChange: React.Dispatch<React.SetStateAction<SortingState>>; sortable: boolean; stabilizedDefault?: boolean; sampleBasisColumns?: WarehouseColumn[] }) {
  const touchCapable = useTouchCapable();
  const fitWidth = width;
  const useFitted = fitted;
  const precisionByColumn = useMemo(() => new Map<string, number | null>(columns.map(column => [column.name, numericPrecision(column, rows)])), [columns, rows]);
  const fractionMultiplierByColumn = useMemo(() => new Map<string, number>(columns.map(column => [column.name, fractionDisplayMultiplier(column, rows)])), [columns, rows]);
  const widths = useMemo(() => {
    const active = sorting[0]?.id;
    if (useFitted) return fittedWidths(columns, rows, fitWidth, precisionByColumn, active);
    const base = expandedWidths(columns, rows, precisionByColumn);
    const activeWidth = active ? base.get(active) : undefined;
    if (!active || activeWidth == null) return base;
    return new Map(base).set(active, activeWidth + 14);
  }, [columns, rows, useFitted, fitWidth, precisionByColumn, sorting]);
  const tableColumns = useMemo(() => columnHelper.columns(columns.map(column => columnHelper.accessor(row => row[column.name], {
    id: column.name,
    header: columnLabel(column),
    meta: { warehouseColumn: column, numeric: isNumericType(column.type) },
    size: widths.get(column.name) ?? 120,
    sortDescFirst: isNumericType(column.type),
    sortUndefined: "last",
  }))), [columns, widths]);
  const sampleKey = useMemo(() => sampleKeyFor(sampleBasisColumns, rows), [sampleBasisColumns, rows]);
  const stabilized = Boolean(stabilizedDefault) && sortable;
  const [pinnedPlayer, setPinnedPlayer] = useState<PlayerReference | null>(null);
  const [comparePending, setComparePending] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const sortedRows = useMemo(() => {
    const sorted = sortWarehouseRows(rows, sorting, stabilized, sampleKey);
    if (!pinnedPlayer) return sorted;
    const pinnedKey = playerReferenceKey(pinnedPlayer);
    const index = sorted.findIndex(row => {
      const player = playerReferenceForRow(row, shape);
      return player != null && playerReferenceKey(player) === pinnedKey;
    });
    if (index <= 0) return sorted;
    return [sorted[index], ...sorted.slice(0, index), ...sorted.slice(index + 1)];
  }, [rows, sorting, stabilized, sampleKey, pinnedPlayer, shape]);
  const comparePlayer = (player: PlayerReference) => {
    const key = playerReferenceKey(player);
    setComparePending(key);
    setActionError(null);
    void addPlayerToCompare(player, pinnedPlayer).then(result => {
      if (result === "missing") setActionError(`${player.name} could not be matched for comparison.`);
      if (result === "full") setActionError("Compare already has four players. Remove one before adding another.");
    }).finally(() => setComparePending(current => current === key ? null : current));
  };
  const table = useTable({ features: gridFeatures, columns: tableColumns, data: sortedRows, getRowId, state: { sorting }, onSortingChange, manualSorting: true, autoResetSorting: false });
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>());
  const [focusedRowId, setFocusedRowId] = useState<string | null>(null);
  const interactiveRowIds = table.getRowModel().rows.filter(row => playerReferenceForRow(row.original, shape)).map(row => row.id);
  const focusableRowId = focusedRowId && interactiveRowIds.includes(focusedRowId) ? focusedRowId : interactiveRowIds[0] ?? null;
  const moveRowFocus = (currentId: string, direction: 1 | -1) => {
    const index = interactiveRowIds.indexOf(currentId);
    if (index < 0) return;
    const nextId = interactiveRowIds[Math.min(interactiveRowIds.length - 1, Math.max(0, index + direction))];
    if (!nextId || nextId === currentId) return;
    setFocusedRowId(nextId);
    requestAnimationFrame(() => rowRefs.current.get(nextId)?.focus());
  };
  const firstColumnWidth = useFitted ? 0 : widths.get(columns[0]?.name ?? "") ?? 176;
  const fittedTableWidth = useMemo(() => ORDINAL_WIDTH + [...widths.values()].reduce((sum, columnWidth) => sum + columnWidth, 0), [widths]);
  return <>
  {actionError ? <p role="alert" className="mb-1 text-meta text-red">{actionError}</p> : null}
  <TableScrollRegion label="Table rows" maxHeight={480} version={version} fadeStart={firstColumnWidth} compact bottomReserve={0}>
      <table style={useFitted ? { width: `${fittedTableWidth}px` } : undefined} className={`border-separate border-spacing-0 text-left text-ui ${useFitted ? "table-fixed" : "w-max"}`}>
      <colgroup><col style={widthStyle(ORDINAL_WIDTH)} />{columns.map(column => {
        const sortedColumn = sortable && sorting.some(entry => entry.id === column.name);
        return <col key={column.name} style={widthStyle(widths.get(column.name))} className={sortedColumn ? "bg-accent-tint/35 dark:bg-accent-tint/10" : undefined} />;
      })}</colgroup>
      <thead className="sticky top-0 z-20 bg-page">
      <ColumnGroupHeader columns={columns} pinnedFirst={!useFitted} />
      {table.getHeaderGroups().map(headerGroup => <tr key={headerGroup.id}>
        <th scope="col" aria-label="Row position" style={widthStyle(ORDINAL_WIDTH)} className="border-b border-line-strong px-1 py-1.5 text-center align-bottom font-head text-meta font-semibold leading-4 text-ink-3"><span aria-hidden="true" className="block whitespace-nowrap">#</span></th>
        {headerGroup.headers.map((header, columnIndex) => {
        const meta = header.column.columnDef.meta;
        const column = meta?.warehouseColumn ?? columns[columnIndex];
        const numeric = meta?.numeric ?? false;
        const pinned = columnIndex === 0 && !useFitted;
        const activeSort = sorting.find(entry => entry.id === column.name);
        const sorted: false | "asc" | "desc" = sortable && activeSort ? (activeSort.desc ? "desc" : "asc") : false;
        const ariaSort = sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : sortable ? "none" : undefined;
        const headerCopy = headerText(column);
        const labelContent = <span className={`flex w-full min-w-0 items-center gap-1 whitespace-nowrap leading-4 ${numeric ? "justify-end text-right" : "justify-start text-left"}`}>
          {sorted && numeric ? <SortCaret direction={sorted} /> : null}
          <span className="min-w-0 whitespace-normal wrap-anywhere">{headerCopy}</span>
          {sorted && !numeric ? <SortCaret direction={sorted} /> : null}
        </span>;
        const tooltip = headerTooltip(column);
        const expansion = metricExpansion(column);
        const accessibleLabel = expansion ?? columnLabel(column);
        const rawHint = columnScaleHint(column);
        const buttonLabel = rawHint && !scaleIsInExpansion(expansion, rawHint) ? `${accessibleLabel}, ${scaleDescription(rawHint)}` : expansion ? accessibleLabel : undefined;
        const sortControl = <button type="button" aria-description={buttonLabel} onClick={() => onSortingChange(current => nextSortingState(current, column, numeric))} className="group/sort relative flex min-h-0 w-full min-w-0 cursor-pointer touch-manipulation rounded-sm py-0.5 any-pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
          {labelContent}
        </button>;
        const headRule = sorted ? "border-accent-ink" : "border-line-strong";
        return <th key={header.id} scope="col" aria-sort={ariaSort} aria-label={buttonLabel} className={`border-b ${headRule} px-2 py-1.5 max-[360px]:px-1 align-bottom font-head text-meta font-semibold ${sorted ? "text-accent-ink" : "text-ink-2"} ${numeric ? "text-right" : "text-left"} ${pinned ? "sticky left-0 z-30 border-r border-line bg-page" : ""}`}>
          {sortable ? tooltip ? <Tooltip content={tooltip} side="bottom" align={numeric ? "end" : "start"} sideOffset={5}>{sortControl}</Tooltip> : sortControl : labelContent}
        </th>;
      })}</tr>)}</thead>
      <tbody>{table.getRowModel().rows.map((row, rowIndex) => {
        const lowSample = rowIsLowSample(row.original, sampleKey);
        const player = playerReferenceForRow(row.original, shape);
        const playerKey = player ? playerReferenceKey(player) : null;
        const playerPinned = playerKey != null && pinnedPlayer != null && playerReferenceKey(pinnedPlayer) === playerKey;
        const openDetail = player ? () => openPlayerDetail(player) : null;
        return <tr key={row.id} ref={element => {
          if (element) rowRefs.current.set(row.id, element);
          else rowRefs.current.delete(row.id);
        }} tabIndex={player && row.id === focusableRowId ? 0 : player ? -1 : undefined} aria-label={player ? `${player.name} row` : undefined} onFocus={player ? () => setFocusedRowId(row.id) : undefined} onClick={openDetail ?? undefined} onKeyDown={player ? event => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            moveRowFocus(row.id, event.key === "ArrowDown" ? 1 : -1);
            return;
          }
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openPlayerDetail(player);
          }
        } : undefined} className={`group transition-colors motion-reduce:transition-none hover:bg-hover ${player ? "cursor-pointer focus-visible:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent" : ""}`}>
          <td style={widthStyle(ORDINAL_WIDTH)} className="relative border-b border-line px-1 py-2 any-pointer-coarse:py-3.5 text-center text-meta tabular-nums text-ink-3 transition-colors motion-reduce:transition-none">
            <span className="transition-opacity duration-150 group-hover:opacity-0 group-focus-within:opacity-0 any-pointer-coarse:opacity-0 motion-reduce:transition-none">{playerPinned ? <PushPinIcon aria-label={`${player?.name ?? "Player"} pinned`} weight="fill" width={14} height={14} className="mx-auto text-accent-ink" /> : rowIndex + 1}</span>
            {player ? <PlayerRowActions player={player} pinned={playerPinned} pending={comparePending === playerKey} touch={touchCapable} onPin={() => setPinnedPlayer(current => current && playerReferenceKey(current) === playerKey ? null : player)} onCompare={() => comparePlayer(player)} /> : null}
          </td>
          {row.getAllCells().map((cell, columnIndex) => {
        const meta = cell.column.columnDef.meta;
        const column = meta?.warehouseColumn ?? columns[columnIndex];
        const numeric = meta?.numeric ?? false;
        const raw = cell.getValue();
        const cellWidth = widths.get(column.name);
        const pinnedColumn = columnIndex === 0 && !useFitted;
        const precision = precisionByColumn.get(column.name) ?? null;
        const fractionMultiplier = fractionMultiplierByColumn.get(column.name) ?? 1;
        const display = numeric && typeof raw === "number" ? displayNumber(raw, column, precision, fractionMultiplier) : null;
        const titled = display ? fmtCell(display.value, display.precision) : fmtCell(raw);
        const sortedColumn = sortable && sorting.some(entry => entry.id === column.name);
        return <td key={cell.id} style={widthStyle(cellWidth)} className={`${pinnedColumn ? "sticky left-0 z-10 border-r border-line bg-page group-hover:bg-hover" : "relative"} border-b border-line ${column.name === shape.playerNameCol ? "leading-tight wrap-anywhere" : "truncate whitespace-nowrap"} px-2 py-2 any-pointer-coarse:py-3.5 transition-colors motion-reduce:transition-none ${sortedColumn && numeric ? "font-medium" : ""} ${numeric ? "ds-data-cell text-right text-ink" : "text-ink-2"}`} title={titled}>
          <span className="relative">{cellContent(raw, column, shape, numeric, precision, lowSample, fractionMultiplier)}</span>
        </td>;
      })}</tr>;
      })}</tbody>
      </table>
  </TableScrollRegion>
  </>;
}
