"use client";

import { useState } from "react";
import { DataState } from "@/components/ds/DataState";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { Select } from "@/components/ds/Select";
import { Skeleton } from "@/components/ds/Skeleton";
import { humanizeSourceName } from "@/lib/provenance";
import { historyApiUrl, useHistoryResource } from "./history-data";
import { CATEGORIES, Headshot, SEASONS } from "./history-shared";
import type { LeadersResponse } from "./history-shared";
import { formatSignedNumber } from "@/lib/numeric-semantics";

const SEASON_OPTIONS = SEASONS.map((season) => ({ value: season, label: season }));
const CATEGORY_OPTIONS = CATEGORIES.map(([id, label]) => ({ value: id, label }));
const leaderboardSelectClass = "h-8 w-auto min-w-0 max-w-full gap-1.5 px-2.5 text-meta font-medium max-md:h-11";

function humanizeHistorySource(source: string): string {
  return humanizeSourceName(source.replace(/^warehouse:/, ""));
}

function leaderboardValue(category: string, value: number): string {
  if (category.endsWith("_pct")) return `${(value * 100).toFixed(1)}%`;
  return value.toFixed(1);
}

export function EraLeaderboard({ player, playerId, tieSeason }: {
  player: string;
  playerId?: number | null;
  tieSeason?: string | null;
}) {
  const [manualSeason, setManualSeason] = useState<string | null>(null);
  const [category, setCategory] = useState<string>("pts");
  const leaderSeason = manualSeason ?? tieSeason ?? SEASONS[0];
  const tied = manualSeason == null && tieSeason != null && leaderSeason === tieSeason;
  const { data: leaders, error: leadersError, loading: leadersLoading } = useHistoryResource<LeadersResponse>(
    historyApiUrl(`/history/leaders?season=${encodeURIComponent(leaderSeason)}&category=${encodeURIComponent(category)}`),
    "Leaderboard unavailable",
  );
  return (
    <section className="mt-5 rounded-control bg-surface p-4 shadow-hairline sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-ui font-bold text-ink">Era leaderboard</h3>
        <div className="ml-auto flex items-center gap-1.5">
          <Select
            value={leaderSeason}
            onValueChange={setManualSeason}
            options={SEASON_OPTIONS}
            aria-label="Leaderboard season"
            className={leaderboardSelectClass}
            contentClassName="w-32 min-w-0"
          />
          <Select
            value={category}
            onValueChange={setCategory}
            options={CATEGORY_OPTIONS}
            aria-label="Leaderboard category"
            className={leaderboardSelectClass}
            contentClassName="w-40 min-w-0"
          />
        </div>
      </div>

      {tied && (
        <p className="mt-1 text-meta text-ink-3">League-wide context for {player}&rsquo;s {leaderSeason} season</p>
      )}

      {leadersLoading && (
        <div role="status" aria-label="Loading leaderboard" className="mt-2 grid grid-cols-1 gap-x-10 gap-y-2 border-t border-line/60 pt-2 sm:grid-cols-2 xl:grid-cols-3 xl:gap-x-12">
          {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-5" />)}
        </div>
      )}
      {leadersError && !leadersLoading && (
        <DataState tone="error" label={leadersError} className="mt-2" />
      )}
      {!leadersLoading && !leadersError && leaders?.rows && leaders.rows.length === 0 && (
        <DataState tone="absent" label="No players for this season and category" className="mt-2" />
      )}
      {!leadersLoading && !leadersError && leaders?.rows && leaders.rows.length > 0 && (
        <div className="mt-2 grid grid-cols-1 gap-x-10 border-t border-line/60 pt-1 sm:grid-cols-2 xl:grid-cols-3 xl:gap-x-12">
          {leaders.rows.map((row) => {
            const isSubject = playerId != null && row.player_id === playerId;
            return (
              <div key={row.rank} className={`relative flex items-center gap-2 border-b border-line/40 py-1.5 text-ui ${isSubject ? "bg-accent-tint -mx-1.5 rounded px-1.5" : ""}`}>
                <span className="relative w-5 shrink-0 text-meta font-medium tabular-nums text-ink-2">{row.rank}</span>
                <Headshot id={row.player_id} name={row.player} size={22} />
                <span className={`relative min-w-0 flex-1 truncate text-ink ${isSubject ? "font-semibold" : "font-medium"}`}>{row.player}</span>
                <span className="relative w-12 shrink-0 text-right tabular-nums font-medium text-ink">{leaderboardValue(category, row.value)}</span>
                <span className="relative w-14 shrink-0 text-right text-meta tabular-nums text-ink-3">{formatSignedNumber(row.z, 2)} z</span>
              </div>
            );
          })}
        </div>
      )}
      {leaders?.meta?.source && (
        <div className="mt-2 text-meta leading-[1.6] text-ink-3">
          {humanizeHistorySource(leaders.meta.source)}{typeof leaders.meta.pool === "number" ? ` · ${leaders.meta.pool} players` : ""}
          <QuietDetails label={<>Exact leaderboard method</>}>
            <dl className="grid grid-cols-[104px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-meta leading-5">
              <dt className="text-ink-3">Exact source</dt><dd className="break-all text-ink-2">{leaders.meta.source}</dd>
              <dt className="text-ink-3">Normalization</dt><dd className="break-all text-ink-2">{leaders.meta.normalization}</dd>
            </dl>
          </QuietDetails>
        </div>
      )}
    </section>
  );
}
