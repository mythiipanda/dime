import type { WarehouseColumn, WarehouseTableSummary } from "@/lib/warehouse";

export const PRIORITY_COLUMN_COUNT = 8;

export function fmtRows(n: number) {
  return n.toLocaleString("en-US");
}

export function fmtDate(iso: string | null): string {
  if (!iso) return "Not recorded";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "Not recorded";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(ms);
}

export function fmtDateTime(iso: string | null): string {
  if (!iso) return "Not recorded";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "Not recorded";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(ms);
}

export function fmtRelativeAge(iso: string | null): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const days = Math.floor((Date.now() - ms) / 86400000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return months === 1 ? "1 month ago" : `${months} months ago`;
  const years = Math.floor(days / 365);
  return years === 1 ? "1 year ago" : `${years} years ago`;
}

export function fmtCell(value: unknown, decimals?: number | null): string {
  if (value === null || value === undefined) return "-";
  if (typeof value === "number") {
    if (decimals != null) return value.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    return Number.isInteger(value) ? value.toLocaleString("en-US") : String(Number(value.toPrecision(5)));
  }
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function decimalsNeeded(value: number): number {
  if (Number.isInteger(value)) return 0;
  for (let digits = 1; digits <= 4; digits += 1) {
    if (Math.abs(value - Number(value.toFixed(digits))) < 1e-9) return digits;
  }
  return 4;
}

export function columnDecimalPrecision(values: unknown[]): number | null {
  let precision = 0;
  let sawFraction = false;
  values.forEach(value => {
    if (typeof value !== "number" || !Number.isFinite(value)) return;
    const needed = decimalsNeeded(value);
    if (needed > 0) sawFraction = true;
    precision = Math.max(precision, needed);
  });
  return sawFraction ? precision : null;
}

export function isNumericType(type: string): boolean {
  return /^(BIGINT|INTEGER|SMALLINT|TINYINT|HUGEINT|DOUBLE|FLOAT|REAL|DECIMAL|NUMERIC|UBIGINT|UINTEGER|USMALLINT|UTINYINT)/i.test(type);
}

export function tableMatches(table: WarehouseTableSummary, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (table.name.toLowerCase().includes(q)) return true;
  return table.columns.some(column => `${column.name} ${column.type} ${column.unit ?? ""}`.toLowerCase().includes(q));
}

export function freshnessLabel(table: WarehouseTableSummary): string {
  if (table.freshness.state === "recorded") return table.freshness.last_fetch ? fmtDate(table.freshness.last_fetch) : `Through ${table.freshness.data_through}`;
  if (table.freshness.state === "partial") return "Partial metadata";
  return "No freshness metadata";
}

export const PLAYER_NAME_RE = /^(player|player_name|name|full_name)$/i;
export const TEAM_RE = /^(team|team_abbrev|team_abbreviation|team_abbr|team_tricode|orig_team)$/i;
export const SEASON_RE = /^_?season$/i;
export const METADATA_COLUMN_RE = /^_(source|fetched_at|entity|ingested_at|updated_at|load_id)$/i;

const METRIC_VARIANT_GROUPS: string[][] = [
  ["off_rating", "e_off_rating", "sp_work_off_rating"],
  ["def_rating", "e_def_rating", "sp_work_def_rating"],
  ["net_rating", "e_net_rating", "sp_work_net_rating"],
  ["pace", "e_pace", "sp_work_pace"],
  ["usg_pct", "e_usg_pct"],
  ["w_pct", "win_pct", "winpct"],
];

export function splitMetricVariants(columns: { name: string }[]): { canonical: Set<string>; variants: Set<string> } {
  const present = new Set(columns.map(column => column.name.toLowerCase()));
  const variants = new Set<string>();
  METRIC_VARIANT_GROUPS.forEach(group => {
    const found = group.filter(name => present.has(name));
    if (found.length > 1) found.slice(1).forEach(name => variants.add(name));
  });
  const canonical = new Set<string>();
  METRIC_VARIANT_GROUPS.forEach(group => {
    const found = group.filter(name => present.has(name));
    if (found.length) canonical.add(found[0]);
  });
  return { canonical, variants };
}

const ANALYTICAL_PRIORITY: string[] = [
  "net_rating", "e_net_rating", "netrtg",
  "off_rating", "e_off_rating", "ortg", "offrtg", "offensive_rating",
  "def_rating", "e_def_rating", "drtg", "defrtg", "defensive_rating",
  "gp", "g", "games", "games_played",
  "min", "mpg", "minutes", "minutes_per_game",
  "pie", "per", "ws", "bpm", "vorp",
  "ts_pct", "ts", "true_shooting_pct",
  "efg_pct", "efg",
  "usg_pct", "e_usg_pct", "usg",
  "pts", "points", "ppg",
  "reb", "rpg", "rebounds",
  "ast", "apg", "assists",
  "stl", "spg", "steals",
  "blk", "bpg", "blocks",
];
const PRIORITY_INDEX = new Map(ANALYTICAL_PRIORITY.map((name, index) => [name, index]));

export function analyticalRank(name: string): number {
  return PRIORITY_INDEX.get(name.toLowerCase()) ?? 1000;
}
const COUNTING_COLUMN_RE = /^(gp|g|games|games_played|w|l|wins|losses|min|mpg|minutes|minutes_per_game)$/i;

export function defaultSortColumn(columns: WarehouseColumn[]): string | null {
  const numeric = columns.filter(column => isNumericType(column.type));
  let best: string | null = null;
  let bestRank = 1000;
  numeric.forEach(column => {
    if (COUNTING_COLUMN_RE.test(column.name) || /rank$/i.test(column.name)) return;
    const rank = analyticalRank(column.name);
    if (rank < bestRank) {
      bestRank = rank;
      best = column.name;
    }
  });
  return best;
}

const ID_RE = /(^id$|_id$)/i;
const CAMEL_ID_RE = /[a-z]ID$/;

export function isIdColumn(name: string): boolean {
  return ID_RE.test(name) || CAMEL_ID_RE.test(name);
}

const UPPER_TOKENS = new Set(["w", "l", "g", "gp", "gs", "pts", "reb", "ast", "stl", "blk", "tov", "to", "pf", "fg", "fga", "fgm", "fg2", "fg2a", "fg2m", "fg3", "fg3a", "fg3m", "ft", "fta", "ftm", "oreb", "dreb", "min", "usg", "ts", "efg", "pie", "ortg", "drtg", "ws", "bpm", "vorp", "per", "id", "nba", "dd", "td"]);
const LABEL_ALIASES: Record<string, string> = {
  team_abbreviation: "Team",
  team_abbrev: "Team",
  team_abbr: "Team",
  team_tricode: "Team",
  player_name: "Player",
  full_name: "Player",
  w_pct: "Win %",
  winpct: "Win %",
  win_pct: "Win %",
  l_pct: "Loss %",
  losspct: "Loss %",
  loss_pct: "Loss %",
  e_off_rating: "Est. Offensive Rating",
  e_def_rating: "Est. Defensive Rating",
  e_net_rating: "Est. Net Rating",
};

export function isFractionUnit(unit: string | null | undefined): boolean {
  return (unit ?? "").trim().toLowerCase() === "fraction_0_1";
}

function isPercentUnit(unit: string | null | undefined): boolean {
  return /^(fraction_0_1|pct_0_100|percent|pct)$/i.test((unit ?? "").trim());
}

export function columnLabel(column: WarehouseColumn): string {
  const alias = LABEL_ALIASES[column.name.toLowerCase()];
  if (alias) return alias;
  const spaced = column.name.replace(/([a-z0-9])([A-Z])/g, "$1_$2");
  let tokens = spaced.split(/[_\s]+/).filter(Boolean);
  let ranked = false;
  if (tokens.length > 1 && /^rank$/i.test(tokens[tokens.length - 1])) {
    ranked = true;
    tokens = tokens.slice(0, -1);
  }
  const percentish = !ranked && (isPercentUnit(column.unit) || tokens.some(token => /^(pct|percent)$/i.test(token)));
  const words = tokens.filter(token => !/^(pct|percent)$/i.test(token)).map((token, index) => {
    const lower = token.toLowerCase();
    if (index === 0 && tokens.length > 1 && (lower === "e" || lower === "est" || lower === "estimated")) return "Est.";
    if (UPPER_TOKENS.has(lower) || /^\d/.test(lower)) return lower.toUpperCase();
    return lower[0].toUpperCase() + lower.slice(1);
  });
  const label = words.join(" ");
  const base = percentish ? (label ? `${label}%` : "%") : label || column.name;
  return ranked ? `${base} Rank` : base;
}

export function columnFullLabel(column: WarehouseColumn): string {
  const base = column.unit ? `${column.name} (${column.unit})` : column.name;
  return column.note ? `${base} — ${column.note}` : base;
}

const PER_GAME_UNITS = new Set(["minutes_per_game", "points_per_game", "rebounds_per_game", "assists_per_game", "steals_per_game", "blocks_per_game", "possessions_per_game"]);
const PER_100_UNITS = new Set(["per_100_possessions", "points_per_100_possessions"]);

function metricBaseName(name: string): string {
  return name.toLowerCase().replace(/^(e|sp_work)_/, "");
}

function isRatingName(base: string): boolean {
  return /^(off|def|net)_rating$/.test(base) || /^(off|def|net)?rtg$/.test(base);
}

export function columnScaleHint(column: WarehouseColumn): string | null {
  const unit = (column.unit ?? "").trim().toLowerCase();
  if (PER_GAME_UNITS.has(unit)) return "per game";
  if (PER_100_UNITS.has(unit)) return "per 100 poss";
  if (unit) return null;
  const base = metricBaseName(column.name);
  if (/_rank$/.test(base)) return null;
  if (isRatingName(base)) return "per 100 poss";
  if (base === "pie") return "0\u20131 share";
  return null;
}

export function columnGroupLabel(column: WarehouseColumn): string | null {
  const base = metricBaseName(column.name);
  if (/_rank$/.test(base)) return null;
  if (isRatingName(base)) return "Ratings";
  if (/^(ts|efg|fg|fg2|fg3|ft)_pct$/.test(base) || /^(ts|efg)$/.test(base)) return "Shooting";
  if (/^usg(_pct)?$/.test(base)) return "Usage";
  if (/^(pie|per|ws|ws48|obpm|dbpm|bpm|vorp)$/.test(base)) return "Impact";
  return null;
}

const SOURCE_TOKENS: Record<string, string> = {
  nba: "NBA",
  api: "API",
  bbref: "BBRef",
  espn: "ESPN",
  pbp: "PBP",
  hoopshype: "HoopsHype",
  spotrac: "Spotrac",
  bball: "Basketball",
};

export function sourceLabel(source: string): string {
  const tokens = source.split(/[_\s-]+/).filter(Boolean);
  if (!tokens.length) return source;
  return tokens.map(token => SOURCE_TOKENS[token.toLowerCase()] ?? `${token.charAt(0).toUpperCase()}${token.slice(1)}`).join(" ");
}
