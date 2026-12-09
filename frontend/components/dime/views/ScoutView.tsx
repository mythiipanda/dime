"use client";

import { Button } from "@/components/ds/Button";
import { DataState } from "@/components/ds/DataState";
import { Skeleton } from "@/components/ds/Skeleton";
import { cn } from "@/lib/utils";
import type { ViewContext } from "@/lib/view-context";
import { readScoutModel, useScoutDossier } from "./scout-data";
import { DossierSections, EdgeSection, TeamSelect } from "./scout-panels";

export default function ScoutView({ onAsk }: { onAsk?: (text: string, context?: ViewContext) => void }) {
  const {
    team,
    opponent,
    data,
    shownTeam,
    shownOpponent,
    error,
    loading,
    changeTeam,
    changeOpponent,
    retry,
  } = useScoutDossier();
  const model = data ? readScoutModel(data) : null;
  const statusMessage = loading && data && team !== opponent
    ? <span role="status" className="text-ink-3">Updating to {team} vs {opponent}…</span>
    : !loading && error && data && team !== opponent
      ? <span role="alert" className="text-red">{error}. Showing the last completed dossier; no sample data is substituted. <button type="button" className="ml-2 font-bold underline" onClick={retry}>Try again</button></span>
      : null;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-3 sm:px-8 sm:py-4">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="font-head text-xl font-semibold tracking-tight text-ink">Opponent prep · {shownOpponent}</h1>
          {onAsk && model && (
            <button
              type="button"
              className="mt-0.5 text-meta font-bold text-ink-3 underline decoration-line-strong underline-offset-4 transition-colors duration-150 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink"
              onClick={() => onAsk(
                `Prep me for ${shownTeam} vs ${shownOpponent}: where is ${shownOpponent} dangerous, where are they vulnerable, and what should ${shownTeam}'s game plan attack?`,
                {
                  kind: "scout_dossier",
                  summary: `${shownTeam} vs ${shownOpponent} opponent prep`,
                  entities: {
                    team: shownTeam,
                    opponent: shownOpponent,
                    ...(model.form?.last10_record ? { opponent_last10: model.form.last10_record } : {}),
                    ...(model.h2h?.record ? { head_to_head: model.h2h.record } : {}),
                    injuries: model.injuries.slice(0, 8),
                    top_lineups: model.lineups,
                  },
                },
              )}
            >
              Ask about this matchup
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          <div className="grid grid-cols-2 gap-y-1 text-meta font-bold leading-none text-ink-3">
            <label htmlFor="scout-team">Our team</label>
            <label htmlFor="scout-opponent">Opponent</label>
            <div className="col-span-2 flex h-10 w-64 rounded-full border border-[color:var(--control-edge)] bg-surface transition-colors duration-150 hover:border-ink-3 sm:h-9">
              <TeamSelect id="scout-team" value={team} onChange={changeTeam} />
              <span className="w-px bg-line" aria-hidden="true" />
              <TeamSelect id="scout-opponent" value={opponent} onChange={changeOpponent} />
            </div>
          </div>
        </div>
      </header>

      {loading && !data && team !== opponent && (
        <div className="mt-8 space-y-8" role="status" aria-label="Assembling the dossier">
          <div className="space-y-3">
            <Skeleton className="h-8 w-52 rounded-lg" />
            <Skeleton className="h-5 w-72 rounded-lg" />
          </div>
          <Skeleton className="h-24 rounded-lg" />
          <div className="grid gap-8 xl:grid-cols-2">
            <Skeleton className="h-64 rounded-lg" />
            <Skeleton className="h-64 rounded-lg" />
          </div>
        </div>
      )}

      <div aria-live="polite" className={cn("text-meta", statusMessage ? "mt-3" : "sr-only")}>
        {statusMessage}
      </div>

      {!loading && error && !data && team !== opponent && (
        <div role="alert" className="mt-8 border-y border-line py-10 text-center">
          <DataState tone="error" label={error} />
          <Button size="sm" variant="secondary" className="mt-4" onClick={retry}>Try again</Button>
        </div>
      )}

      {model && team !== opponent && (
        <div key={`${shownTeam}-${shownOpponent}`}>
          <EdgeSection data={model.data} />
          <DossierSections model={model} shownTeam={shownTeam} shownOpponent={shownOpponent} />
        </div>
      )}
    </div>
  );
}
