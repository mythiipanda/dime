"use client";

import { ErrorSurface } from "@/components/shell/ErrorSurface";
import { Skeleton } from "@/components/ds/Skeleton";
import { cn } from "@/lib/utils";
import type { ViewContext } from "@/lib/view-context";
import { readScoutModel, useScoutDossier } from "./scout-data";
import { DossierSections, EdgeSection, TeamColorDot, TeamSelect } from "./scout-panels";
import { AskAction } from "../AskAction";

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
      <header className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <h1 className="sr-only">Opponent prep · {shownTeam} vs {shownOpponent}</h1>
        <div className="flex h-9 items-center rounded-full border border-[color:var(--control-edge)] bg-surface transition-colors duration-150 hover:border-ink-3">
          <TeamSelect id="scout-team" label="Our team" value={team} onChange={changeTeam} />
          <span className="px-0.5 text-meta font-bold text-ink-3" aria-hidden="true">vs</span>
          <TeamSelect id="scout-opponent" label="Opponent" value={opponent} onChange={changeOpponent} />
        </div>
        {team !== opponent && (
          <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink-3">
            <span className="flex min-w-0 items-center gap-2">
              <TeamColorDot abbrev={shownOpponent} />
              <span>Scouting {shownOpponent}: rotation, lineups and tendencies</span>
            </span>
            {onAsk && model && (
              <AskAction
                onAsk={onAsk}
                size="xs"
                variant="quiet"
                className="-my-1 px-1.5 text-ink-2"
                label="Create game plan"
                text={`Create a game plan for ${shownTeam} against ${shownOpponent}. Cover where ${shownOpponent} is dangerous, where they are vulnerable, and what ${shownTeam} should attack.`}
                context={{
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
                }}
              />
            )}
          </div>
        )}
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
        <ErrorSurface
          compact
          level={2}
          title="The scouting report couldn't be assembled"
          detail={`Dime couldn't build the dossier for ${team} against ${opponent} right now. Your selection is unchanged — retrying reloads the same matchup.`}
          onRetry={retry}
        />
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
