"use client";

import { playerHeadshotUrl } from "@/lib/team-colors";
import type { ViewContext } from "@/lib/view-context";

export type ArcSeason = {
  season: string;
  end_year: number;
  team_abbreviation?: string;
  pts: number | null;
  reb: number | null;
  ast: number | null;
  fg_pct: number | null;
  fg3_pct: number | null;
  min: number | null;
  gp: number | null;
  raptor: number | null;
  source?: string;
};

export type CareerResponse = {
  ok: boolean;
  rows?: ArcSeason[];
  error?: string;
  meta?: { player_id?: number; player?: string };
};

type CompDriver = { stat: string; target: number | null; comp: number | null };

export type CompRow = {
  z?: Record<string, number>;
  PLAYER: string;
  PLAYER_ID: number;
  TEAM: string;
  season: string;
  age?: number | null;
  similarity: number;
  drivers?: CompDriver[];
  archetype?: string;
  shared_archetype?: boolean;
};

type CompsQualification = {
  gp: number;
  min_pg: number;
  total_min: number | null;
  rule: string;
};

export type CompsResponse = {
  ok: boolean;
  qualified?: boolean;
  rows?: CompRow[];
  player?: { name?: string; z?: Record<string, number> };
  qualification?: CompsQualification;
  qualifying_seasons?: string[];
  meta?: { features?: string[]; feature_labels?: Record<string, string> };
  error?: string;
};

type LeaderRow = { rank: number; player_id: number; player: string; value: number; z: number };
export type LeadersResponse = {
  ok: boolean;
  rows?: LeaderRow[];
  season?: string;
  error?: string;
  meta?: { source?: string; pool?: number; normalization?: string };
};

export type AskFn = (text: string, context?: ViewContext) => void;

function currentSeasonEndYear(now = new Date()): number {
  return now.getMonth() >= 9 ? now.getFullYear() + 1 : now.getFullYear();
}

export const SEASONS: string[] = [];
for (let end = currentSeasonEndYear(); end >= 1997; end -= 1) {
  SEASONS.push(`${end - 1}-${String(end).slice(2)}`);
}

export const CATEGORIES = [
  ["pts", "points"], ["reb", "rebounds"], ["ast", "assists"], ["stl", "steals"],
  ["blk", "blocks"], ["min", "minutes"], ["ts_pct", "true shooting"], ["fg3_pct", "three-point %"],
] as const;

export function fmt(value: number | null | undefined, digits = 1): string {
  if (value == null) return "-";
  return value.toFixed(digits);
}

export function Headshot({ id, size = 30, crop = "landscape" }: { id: number | null | undefined; size?: number; crop?: "landscape" | "square" }) {
  const url = playerHeadshotUrl(id);
  if (!url) return null;
  const height = crop === "square" ? size : Math.round(size * 0.73);
  return (
    <img
      src={url}
      alt=""
      loading="lazy"
      width={size}
      height={height}
      className={`relative shrink-0 bg-inset object-cover object-top ${crop === "square" ? "rounded-lg shadow-hairline" : "rounded"}`}
      style={{ width: size, height }}
      onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }}
    />
  );
}

export const CHART_LEGIBILITY = [
  "[&>figure]:px-2.5 [&>figure]:py-2",
  "[&_figcaption]:mb-2 [&_figcaption]:gap-x-3 [&_figcaption]:gap-y-1 [&_figcaption]:text-meta [&_figcaption]:font-normal [&_figcaption]:text-ink-3",
  "[&_details]:mt-1.5",
  "[&_details>summary]:gap-1 [&_details>summary]:px-1 [&_details>summary]:py-0.5 [&_details>summary]:font-medium [&_details>summary]:text-ink-3",
  "[&_.recharts-cartesian-axis-tick-value]:fill-ink-2 [&_.recharts-cartesian-axis-tick-value]:text-ui [&_.recharts-cartesian-axis-tick-value]:[font-weight:600]",
  "[&_.recharts-cartesian-grid_line]:[stroke:var(--grid-line)]",
  "[&_.recharts-reference-line-line]:[stroke-dasharray:3px_3px]",
  "[&_.recharts-label-list_text]:[stroke:var(--surface)] [&_.recharts-label-list_text]:[stroke-width:3px] [&_.recharts-label-list_text]:[paint-order:stroke]",
  "[&_.recharts-label-list_text:first-child]:[text-anchor:start]",
].join(" ");
