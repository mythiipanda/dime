export type DraftBoardRow = {
  board_order?: number;
  pick: number;
  name: string;
  position: string | null;
  school: string | null;
  team_abbr?: string | null;
  height?: string | null;
  weight_lbs?: number | null;
  class_year?: string | null;
  age?: number | null;
  gp: number | null;
  pts: number | null;
  reb: number | null;
  ast: number | null;
  ts_pct: number | null;
  usg: number | null;
  stats_available?: boolean;
  coverage?: string | null;
};

export type DraftSortKey = "board_order" | "name" | "position" | "school" | "age" | "gp" | "pts" | "reb" | "ast" | "ts_pct" | "usg";
export type DraftSortDirection = "asc" | "desc";
export type DraftSort = { key: DraftSortKey; direction: DraftSortDirection };

export const draftSortColumns: { key: DraftSortKey; label: string; numeric?: boolean; hideBelow?: "sm" | "md" }[] = [
  { key: "board_order", label: "Rank", numeric: true },
  { key: "name", label: "Player" },
  { key: "position", label: "Pos" },
  { key: "school", label: "School", hideBelow: "md" },
  { key: "age", label: "Age", numeric: true, hideBelow: "md" },
  { key: "gp", label: "GP", numeric: true, hideBelow: "sm" },
  { key: "pts", label: "PTS", numeric: true },
  { key: "reb", label: "REB", numeric: true, hideBelow: "sm" },
  { key: "ast", label: "AST", numeric: true, hideBelow: "sm" },
  { key: "ts_pct", label: "TS%", numeric: true },
  { key: "usg", label: "USG", numeric: true },
];

export function draftBoardOrder(row: DraftBoardRow): number {
  return row.board_order ?? row.pick;
}

export function draftValue(row: DraftBoardRow, key: DraftSortKey): string | number | null {
  if (key === "board_order") return draftBoardOrder(row);
  return row[key] ?? null;
}

export function sortDraftRows(rows: DraftBoardRow[], sort: DraftSort): DraftBoardRow[] {
  const direction = sort.direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const av = draftValue(a, sort.key);
    const bv = draftValue(b, sort.key);
    if (av == null && bv == null) return a.name.localeCompare(b.name);
    if (av == null) return 1;
    if (bv == null) return -1;
    const result = typeof av === "number" && typeof bv === "number"
      ? av - bv
      : String(av).localeCompare(String(bv));
    if (result !== 0) return result * direction;
    return draftBoardOrder(a) - draftBoardOrder(b);
  });
}

export function formatDraftValue(row: DraftBoardRow, key: DraftSortKey): string {
  const value = draftValue(row, key);
  if (value == null || value === "") return "-";
  if (key === "ts_pct" && typeof value === "number") return `${(value * 100).toFixed(1)}%`;
  if (key === "usg" && typeof value === "number") return `${value.toFixed(1)}%`;
  if ((key === "pts" || key === "reb" || key === "ast" || key === "age") && typeof value === "number") return value.toFixed(1);
  if ((key === "gp" || key === "board_order") && typeof value === "number") return String(Math.round(value));
  return String(value);
}

export function formatHeightInches(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "-";
  const inches = Math.round(value);
  return `${Math.floor(inches / 12)}'${inches % 12}"`;
}

export function rankedBoardEntries(rows: DraftBoardRow[]) {
  return rows.slice(0, 30).map((row, index) => ({
    name: row.name,
    tier: index < 10 ? 1 : index < 20 ? 2 : 3,
    note: [row.position, row.school, row.stats_available ? null : "college stats missing"].filter(Boolean).join(" · "),
  }));
}
