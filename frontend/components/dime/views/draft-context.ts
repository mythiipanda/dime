import type { DraftBoardRow } from "@/lib/draft-board";

export type FitCap = {
  cap_season?: string | null;
  committed: number | null;
  option_salary: number | null;
  fa_holds: number | null;
  roster_charges?: number | null;
  projected_cap?: number | null;
  projected_room: number | null;
};

export type Provenance = { table?: string; as_of?: string | null };
type Block<T> = { ok?: boolean; error?: string; provenance?: Provenance } & T;

type AgentRow = { name: string; team: string; fa_type: string; prior_salary: number | null; cap_hold: number | null };
type RoomRow = { team: string; cap_season?: string | null; committed: number | null; option_salary: number | null; fa_holds: number | null; roster_charges: number | null; projected_room: number | null };
export type Gap = { factor: string; label: string; value: number; rank: number; of: number; season?: string | null };
export type Target = { name: string; team: string; fa_type: string; prior_salary: number | null; cap_hold: number | null; ppg: number | null; rpg: number | null; apg: number | null; spg: number | null; bpg: number | null; fg3_pct: number | null; gp: number | null; scenario_dependency?: string | null; active_in_baseline?: boolean | null };

export type Draft = {
  ok: boolean;
  team: string;
  season: string;
  error?: string;
  blocks: {
    board: Block<{ season?: string; board?: "big_board" | "mock_draft"; order_semantics?: "rank" | "pick"; rows: DraftBoardRow[]; available_seasons?: string[]; coverage?: { rows?: number; stats_matched?: number; stats_missing?: number } }>;
    free_agents: Block<{ rows: AgentRow[] }>;
    cap_room: Block<{ rows: RoomRow[]; cap_season?: string | null }>;
    fit: Block<{ team: string; cap_season?: string | null; gaps: Gap[]; cap: FitCap | null; targets: Target[]; errors: string[] }>;
  };
};

export function boardOrder(row: DraftBoardRow) {
  return row.board_order ?? row.pick;
}

export function draftProspects(rows: DraftBoardRow[]) {
  return rows.slice(0, 5).map(row => ({
    name: row.name.slice(0, 100), order: boardOrder(row), school: row.school,
    stats: row.stats_available === false ? undefined : { gp: row.gp, ppg: row.pts, rpg: row.reb, apg: row.ast, ts_pct: row.ts_pct },
  }));
}
