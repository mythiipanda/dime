import type { Zone } from "./compare-zones";
import { toolDraftScope } from "@/lib/tool-draft-scope";

export function comparePicksKey(projectId?: string | null) {
  const scope = toolDraftScope(projectId);
  return scope === null ? null : "dime_compare_v1" + scope;
}
export const DEFAULT_SEASON = "2025-26";

export type Cite = { table?: string; as_of?: string | null };
type Block<T> = { ok?: boolean; error?: string; provenance?: Cite; coverage?: { status?: string; note?: string; latest_season?: string } } & T;

export type SeasonLine = { season: number; age: number; team: string; gp: number; mpg: number; ppg: number; rpg: number; apg: number; spg: number; bpg: number; fg_pct: number; fg3_pct: number; ft_pct: number; ts_pct: number; usg_pct: number; off_rating: number; def_rating: number; net_rating: number; floorprint?: number; floorprint_offense?: number; floorprint_defense?: number; floorprint_box?: number; floorprint_lineup?: number; lineup_reliability?: number; lineup_component_source?: string; minutes?: number; possessions?: number };
type ArcRow = { season: number; age: number | null; gp: number; pts: number | null; ts_pct: number | null; usg_pct: number | null };

export type ComparePlayer = {
  player_id: number;
  name: string;
  season: string;
  season_line: Block<{ row?: SeasonLine }>;
  impact: Block<{ metric?: string; rapm?: number; possessions?: number; raptor_total?: number; war_total?: number; mp?: number; rank?: number; of?: number }>;
  zones: Block<{ zones?: Zone[] }>;
  contract: Block<{ row?: { team: string; salary: number; contract_type: string; guaranteed: boolean; player_option: boolean; team_option: boolean }; season?: string }>;
  arc: Block<{ rows?: ArcRow[] }>;
};
export type CompareData = { ok: boolean; season: string; players: ComparePlayer[]; error?: string };

type ExamplePlayer = { id: number; name: string; team: string };
export type ExampleMatchup = { key: string; players: ExamplePlayer[] };

export type Pick = { id: number; name: string; season: string };
export type ResolvePlayer = { id: number; full_name: string; is_active?: boolean };

export function comparisonPicks(value: string | null): Pick[] {
  const entries = value?.split(",") ?? [];
  if (entries.length < 2 || entries.length > 4) return [];
  const picks: Pick[] = [];
  for (const entry of entries) {
    const match = /^([1-9]\d{0,8}):(\d{4}-\d{2})$/.exec(entry);
    if (!match || (Number(match[2].slice(0, 4)) + 1) % 100 !== Number(match[2].slice(-2))) return [];
    if (picks.some(pick => pick.id === Number(match[1]))) return [];
    picks.push({ id: Number(match[1]), name: `Player ${match[1]}`, season: match[2] });
  }
  return picks;
}
