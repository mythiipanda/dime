"use client";

import { Skeleton } from "@/components/ds/Skeleton";
import { Button } from "@/components/ds/Button";
import { useToolSelection } from "@/components/shell/ToolAgent";
import { cn } from "@/lib/utils";
import type { ViewContext } from "@/lib/view-context";
import { readScoutModel, useScoutDossier, type ScoutFailure } from "./scout-data";
import { DossierSections, EdgeSection, FreshnessNote, TeamSelect, dossierFreshness, prepareInjuries, userFacingServiceMessage } from "./scout-panels";
import { AskAction } from "../AskAction";

function failureTime(at: number) {
  return new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

function capitalizeSentence(text: string) {
  const trimmed = text.trim();
  if (!trimmed) return trimmed;
  const sentence = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

function failureSummary(error: ScoutFailure) {
  if (error.network) return "the report service could not be reached";
  return userFacingServiceMessage(error.message) ?? "the report service failed";
}

function failureCause(error: ScoutFailure) {
  if (error.network) {
    return "The request never reached the report service. Check the connection, then try again.";
  }
  const cleaned = userFacingServiceMessage(error.message);
  if (cleaned) return capitalizeSentence(cleaned);
  return "The report service failed without details. If retrying fails again, the data for this matchup is likely missing.";
}

function focusOpponentSelect() {
  const select = document.getElementById("scout-opponent");
  if (select instanceof HTMLSelectElement) select.focus();
}

function DossierFailure({ team, opponent, error, onRetry }: { team: string; opponent: string; error: ScoutFailure; onRetry: () => void }) {
  return (
    <section role="alert" aria-label={`The ${team} vs ${opponent} report is unavailable`} className="mt-6 max-w-2xl rounded-card border border-red bg-red-tint px-4 py-4 sm:px-4">
      <h2 className="text-ui font-bold text-ink">The {team} vs {opponent} report isn't available</h2>
      <p className="mt-2 text-ui leading-6 text-ink-2">{failureCause(error)}</p>
      <p className="mt-1 text-meta tabular-nums text-ink-3">Failed at {failureTime(error.at)}</p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" onClick={onRetry} className="any-pointer-coarse:min-h-11 any-pointer-coarse:min-w-11">Try again</Button>
        <Button variant="secondary" size="sm" onClick={focusOpponentSelect} className="any-pointer-coarse:min-h-11 any-pointer-coarse:min-w-11">Choose another matchup</Button>
      </div>
    </section>
  );
}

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
  const canonicalAsOf = model ? dossierFreshness(model.data.sections).canonicalAsOf : null;
  const context = model && team !== opponent ? {
    kind: "scout_dossier",
    summary: `${shownTeam} vs ${shownOpponent} opponent prep`,
    entities: {
      team: shownTeam, opponent: shownOpponent, season: model.data.season, as_of: canonicalAsOf,
      team_record: model.data.pack?.team?.record, opponent_record: model.data.pack?.opponent?.record,
      form_source: model.sections.recent_form?.source, form_as_of: model.sections.recent_form?.as_of,
      series_source: model.sections.head_to_head?.source, series_as_of: model.sections.head_to_head?.as_of,
      team_net_rating: model.data.pack?.team?.net_rating, opponent_net_rating: model.data.pack?.opponent?.net_rating,
      opponent_last10: model.form?.last10_record, head_to_head: model.h2h?.record,
      injuries: prepareInjuries(model.injuries).active.slice(0, 6).map(({ player, status }) => ({
        player: String(player ?? "").slice(0, 80), status: String(status ?? "").slice(0, 40),
      })),
      top_lineups: model.lineups.slice(0, 3).map(({ group, min, plus_minus }) => ({ group: group.slice(0, 160), min, plus_minus })),
    },
  } : undefined;
  useToolSelection(context);
  const fatal = !loading && error != null && !data && team !== opponent;
  const statusMessage = loading && data && team !== opponent
    ? <span role="status" className="text-ink-3">Updating to {team} vs {opponent}…</span>
    : !loading && error && data && team !== opponent
      ? <span role="alert" className="text-red">{capitalizeSentence(failureSummary(error))} Showing the last completed dossier. <button type="button" className="ml-2 rounded-control font-bold underline transition-colors duration-150 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink" onClick={retry}>Try again</button></span>
      : null;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-4 sm:px-8 sm:py-8">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="min-w-0 flex-1 basis-72">
          <h1 className="font-head text-title leading-tight font-medium tracking-tight text-ink">{shownTeam} vs {shownOpponent}</h1>
          {team !== opponent && (model || loading) && (
            <p className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-ui text-ink-3">
              <span>Rotation, lineups and tendencies for {shownOpponent}</span>
              {canonicalAsOf ? (
                <span className="whitespace-nowrap">
                  <FreshnessNote asOf={canonicalAsOf} />
                </span>
              ) : null}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex min-h-11 items-center gap-0">
            <TeamSelect id="scout-team" label="Our team" value={team} onChange={changeTeam} />
            <span className="px-0 text-meta text-ink-3" aria-hidden="true">vs</span>
            <TeamSelect id="scout-opponent" label="Opponent" value={opponent} onChange={changeOpponent} />
          </div>
          {team !== opponent && onAsk && model && (
            <AskAction
              onAsk={onAsk}
              size="sm"
              variant="secondary"
              className="min-h-11 any-pointer-coarse:min-h-11 sm:min-h-8"
              label="Create game plan"
              text={`Create a game plan for ${shownTeam} against ${shownOpponent}. Cover where ${shownOpponent} is dangerous, where they are vulnerable, and what ${shownTeam} should attack.`}
              context={context}
            />
          )}
        </div>
      </header>

      {loading && !data && team !== opponent && (
        <div className="mt-8 space-y-8" role="status" aria-label="Assembling the dossier">
          <div className="space-y-3">
            <Skeleton className="h-8 w-52" />
            <Skeleton className="h-5 w-72" />
          </div>
          <Skeleton className="h-24 rounded-card" />
          <div className="grid gap-8 xl:grid-cols-2">
            <Skeleton className="h-64 rounded-card" />
            <Skeleton className="h-64 rounded-card" />
          </div>
        </div>
      )}

      <div aria-live="polite" className={cn("text-meta", statusMessage ? "mt-3" : "sr-only")}>
        {statusMessage}
      </div>

      {fatal && error ? (
        <DossierFailure team={team} opponent={opponent} error={error} onRetry={retry} />
      ) : null}

      {model && team !== opponent && (
        <div className="@container" key={`${shownTeam}-${shownOpponent}`}>
          <EdgeSection data={model.data} />
          <DossierSections model={model} shownTeam={shownTeam} shownOpponent={shownOpponent} />
        </div>
      )}
    </div>
  );
}
