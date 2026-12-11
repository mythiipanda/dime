"use client";

import { useState } from "react";
import { DataState } from "@/components/ds/DataState";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { humanizeSourceName } from "@/lib/provenance";
import { historyApiUrl, useHistoryResource } from "./history-data";
import { CATEGORIES, Headshot, SEASONS } from "./history-shared";
import type { LeadersResponse } from "./history-shared";
import { formatSignedNumber } from "@/lib/numeric-semantics";

export function EraLeaderboard() {
  const [leaderSeason, setLeaderSeason] = useState("1996-97");
  const [category, setCategory] = useState<string>("pts");
  const { data: leaders, error: leadersError, loading: leadersLoading } = useHistoryResource<LeadersResponse>(
    historyApiUrl(`/history/leaders?season=${encodeURIComponent(leaderSeason)}&category=${encodeURIComponent(category)}`),
    "Leaderboard unavailable",
  );
  return (
    <section className="mt-2 rounded-control bg-surface p-4 shadow-hairline sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-ui font-bold text-ink">Era leaderboard</h3>
        <div className="ml-auto flex items-center gap-1.5 text-meta">
          <select
            value={leaderSeason}
            onChange={(e) => setLeaderSeason(e.target.value)}
            aria-label="season"
            className="h-8 rounded-full border border-line bg-surface px-2.5 text-meta text-ink"
          >
            {SEASONS.map((season) => <option key={season} value={season}>{season}</option>)}
          </select>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            aria-label="category"
            className="h-8 rounded-full border border-line bg-surface px-2.5 text-meta text-ink"
          >
            {CATEGORIES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </div>
      </div>

      {leadersLoading && <p className="mt-2 text-ui text-ink-3">Ranking the pool…</p>}
      {leadersError && !leadersLoading && (
        <DataState tone="error" label={leadersError} detail="No substitute data is shown." className="mt-2" />
      )}
      {!leadersLoading && !leadersError && leaders?.rows && (
        <div className="mt-2 grid grid-cols-1 gap-x-10 border-t border-line/60 pt-1 sm:grid-cols-2 xl:grid-cols-3 xl:gap-x-12">
          {leaders.rows.map((row) => (
            <div key={row.rank} className="relative flex items-center gap-2 border-b border-line/40 py-1.5 text-ui">
              <span className="relative w-5 shrink-0 text-meta font-medium tabular-nums text-ink-2">{row.rank}</span>
              <Headshot id={row.player_id} size={22} />
              <span className="relative min-w-0 flex-1 truncate font-medium text-ink">{row.player}</span>
              <span className="relative w-10 shrink-0 text-right tabular-nums font-medium text-ink">{row.value}</span>
              <span className="relative w-14 shrink-0 text-right text-meta tabular-nums text-ink-3">{formatSignedNumber(row.z, 2)} z</span>
            </div>
          ))}
        </div>
      )}
      {leaders?.meta && (
        <div className="mt-2 text-meta leading-[1.6] text-ink-3">
          {humanizeSourceName(leaders.meta.source)} · {leaders.meta.pool} qualified rows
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
