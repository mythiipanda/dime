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

export function Headshot({ id, size = 30 }: { id: number | null | undefined; size?: number }) {
  const url = playerHeadshotUrl(id);
  if (!url) return null;
  return (
    <img
      src={url}
      alt=""
      loading="lazy"
      width={size}
      height={Math.round(size * 0.73)}
      className="relative shrink-0 rounded bg-inset object-cover object-top"
      style={{ width: size, height: Math.round(size * 0.73) }}
      onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }}
    />
  );
}

export const CHART_LEGIBILITY = [
  "[&_figure]:grid [&_figure]:grid-cols-[minmax(0,1fr)_auto] [&_figure]:items-start [&_figure]:gap-y-1",
  "[&_figure>div:first-child]:col-start-2 [&_figure>div:first-child]:row-start-1 [&_figure>div:first-child]:justify-self-end [&_figure>div:first-child_button]:[margin-top:0]",
  "[&_figure>*:nth-child(n+3)]:col-span-2",
  "[&_figcaption]:col-start-1 [&_figcaption]:row-start-1 [&_figcaption]:min-h-6 [&_figcaption]:items-center [&_figcaption]:[margin-bottom:0] [&_figcaption>span:first-child]:hidden",
  "[&_.recharts-cartesian-axis-tick-value]:fill-ink-2 [&_.recharts-cartesian-axis-tick-value]:text-ui [&_.recharts-cartesian-axis-tick-value]:[font-weight:600]",
  "[&_figcaption]:text-ui [&_figcaption]:font-medium [&_figcaption]:text-ink",
  "[&_figcaption_.text-ink-3]:text-ink-2",
  "[&_.recharts-cartesian-grid_line]:[stroke:var(--grid-line)]",
  "[&_.recharts-label-list_text]:[stroke:var(--surface)] [&_.recharts-label-list_text]:[stroke-width:3px] [&_.recharts-label-list_text]:[paint-order:stroke]",
  "[&_.recharts-label-list_text:first-child]:[text-anchor:start]",
].join(" ");
