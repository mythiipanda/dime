"use client";

import { useEffect, useState } from "react";
import { playerHeadshotUrl, teamColor } from "@/lib/team-colors";
import { playerInitials } from "@/lib/player-initials";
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
  ts_pct?: number | null;
  min: number | null;
  gp: number | null;
  raptor: number | null;
  source?: string;
};

export type CareerResponse = {
  ok: boolean;
  player_name?: string;
  player_id?: number;
  rows?: ArcSeason[];
  error?: string;
  meta?: { player_id?: number; player?: string };
};

export function careerSeasonDetails(row: ArcSeason | undefined) {
  if (!row) return {};
  let source = row.source;
  if (source === "hist") source = "silver_hist_player_seasons";
  if (source === "current") source = row.ts_pct == null ? "silver_leaders_pts" : "silver_leaders_pts+silver_advanced";
  return {
    team: row.team_abbreviation, source,
    stats: {
      gp: row.gp, ppg: row.pts, rpg: row.reb, apg: row.ast,
      ts_pct: row.ts_pct, fg_pct: row.fg_pct, fg3_pct: row.fg3_pct,
    },
  };
}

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
  ["pts", "Points"], ["reb", "Rebounds"], ["ast", "Assists"], ["stl", "Steals"],
  ["blk", "Blocks"], ["min", "Minutes"], ["ts_pct", "True shooting"], ["fg3_pct", "Three-point %"],
] as const;

export function fmt(value: number | null | undefined, digits = 1): string {
  if (value == null) return "-";
  return value.toFixed(digits);
}

type CareerPeakMetric = "raptor" | "pts";

function displayedTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

export function metricPeak(rows: ArcSeason[], key: CareerPeakMetric): { index: number; indexes: number[]; value: number | null } {
  let exactBest = -Infinity;
  rows.forEach((row) => {
    const value = row[key];
    if (value != null) exactBest = Math.max(exactBest, value);
  });
  if (!Number.isFinite(exactBest)) return { index: -1, indexes: [], value: null };
  const displayedBest = displayedTenth(exactBest);
  const index = rows.findIndex((row) => row[key] === exactBest);
  const indexes = rows.flatMap((row, rowIndex) => (
    row[key] != null && displayedTenth(row[key] as number) === displayedBest ? [rowIndex] : []
  ));
  return { index, indexes, value: displayedBest };
}

export function careerPeak(rows: ArcSeason[]): { season: string; metric: CareerPeakMetric; tiedSeasons: string[] } | null {
  for (const metric of ["raptor", "pts"] as const) {
    const peak = metricPeak(rows, metric);
    const season = peak.index >= 0 ? rows[peak.index]?.season : null;
    if (season) {
      const tiedSeasons = peak.indexes.map((index) => rows[index]?.season ?? "").filter(Boolean);
      return { season, metric, tiedSeasons };
    }
  }
  return null;
}

export function Headshot({ id, name, size = 30, crop = "landscape", team, eager = false }: {
  id: number | null | undefined;
  name?: string;
  size?: number;
  crop?: "landscape" | "square";
  team?: string;
  eager?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const url = playerHeadshotUrl(id);
  useEffect(() => {
    setFailed(false);
  }, [url]);
  const height = crop === "square" ? size : Math.round(size * 0.73);
  const color = teamColor(team);
  const rounded = "rounded-control";
  const box = { width: size, height };
  const frameStyle = {
    ...box,
    boxSizing: "border-box",
    border: color ? `1px solid color-mix(in srgb, ${color} 42%, var(--line))` : "1px solid var(--line)",
  } as const;
  if (!url || failed) {
    const initials = name ? playerInitials(name) : "";
    return (
      <span
        aria-hidden="true"
        className={`flex shrink-0 items-center justify-center font-head font-extrabold leading-none tracking-[0.03em] text-ink ${rounded}`}
        style={{
          ...frameStyle,
          fontSize: Math.max(8, Math.round(size * 0.36)),
          backgroundColor: color ? `color-mix(in srgb, ${color} 16%, var(--inset))` : "var(--inset)",
        }}
      >
        {initials}
      </span>
    );
  }
  return (
    <img
      src={url}
      alt=""
      loading={eager ? "eager" : "lazy"}
      width={size}
      height={height}
      className={`relative shrink-0 bg-inset object-cover object-top ${rounded}`}
      style={frameStyle}
      onError={() => setFailed(true)}
    />
  );
}

export const CHART_LEGIBILITY = [
  "[&>figure]:px-2 [&>figure]:py-2",
  "[&_figcaption]:mb-2 [&_figcaption]:gap-x-3 [&_figcaption]:gap-y-1 [&_figcaption]:text-meta [&_figcaption]:font-normal [&_figcaption]:text-ink-3",
  "[&_details]:mt-2",
  "[&_details>summary]:gap-1 [&_details>summary]:px-1 [&_details>summary]:py-0 [&_details>summary]:font-medium [&_details>summary]:text-ink-3",
  "[&_.recharts-cartesian-axis-tick-value]:fill-ink-3 [&_.recharts-cartesian-axis-tick-value]:text-meta [&_.recharts-cartesian-axis-tick-value]:font-normal",
  "[&_.recharts-cartesian-grid_line]:[stroke:var(--grid-line)]",
  "[&_.recharts-reference-line-line]:[stroke-dasharray:3px_3px]",
  "[&_.recharts-label-list_text]:[stroke:var(--surface)] [&_.recharts-label-list_text]:[stroke-width:3px] [&_.recharts-label-list_text]:[paint-order:stroke]",
  "[&_.recharts-label-list_text:first-child]:[text-anchor:start]",
].join(" ");
