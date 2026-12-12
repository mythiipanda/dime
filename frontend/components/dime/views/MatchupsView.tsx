"use client";

import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Skeleton } from "@/components/ds/Skeleton";
import { initialTeamParam } from "@/lib/open-in-view";
import { ErrorSurface } from "@/components/shell/ErrorSurface";
import { DataState } from "@/components/ds/DataState";
import { StatusPill } from "@/components/ds/StatusPill";
import { MatchupDossierWorkspace } from "./MatchupDossierWorkspace";
import { MatchupGameEvidencePanel } from "./MatchupGameEvidencePanel";
import { apiPath, rerunSql } from "@/lib/api";
import { surfaceTeamColor, surfaceTeamColorPair } from "@/lib/team-colors";
import { BACKEND } from "@/lib/chat";
import { formatSignedNumber } from "@/lib/numeric-semantics";

type TeamPayload = {
  abbr: string;
  name: string;
  record: string;
  net_rating: number | null;
  off_rating: number | null;
  def_rating: number | null;
  pace: number | null;
  ts_pct: number | null;
  fg3_pct: number | null;
  form: ("W" | "L")[];
  injuries: string[] | null;
};

type MatchupGame = {
  id: string;
  away: TeamPayload;
  home: TeamPayload;
  time: string;
  network: string;
  date: string;
  home_score?: number | null;
  away_score?: number | null;
};

type MatchupsResponse = {
  ok: boolean;
  date?: string;
  season?: string;
  games?: MatchupGame[];
  error?: string;
  live?: boolean;
  fetched_at?: string;
};

type StatRow = {
  label: string;
  away: number;
  home: number;
  fmt: (v: number) => string;
  lowerBetter?: boolean;
  neutral?: boolean;
  deltaSuffix?: string;
};

const f1 = (v: number) => v.toFixed(1);
const pct1 = (v: number) => `${v.toFixed(1)}%`;
const signed = (v: number) => formatSignedNumber(v, 1);

function statRows(away: TeamPayload, home: TeamPayload): StatRow[] {
  const rows: StatRow[] = [];
  const add = (label: string, a: number | null, h: number | null, fmt: (v: number) => string, lowerBetter = false, neutral = false) => {
    if (a !== null && h !== null && Number.isFinite(a) && Number.isFinite(h))
      rows.push({ label, away: a, home: h, fmt, lowerBetter, neutral, ...(fmt === pct1 ? { deltaSuffix: " pp" } : {}) });
  };
  add("Net rating", away.net_rating, home.net_rating, signed);
  add("Offensive rating", away.off_rating, home.off_rating, f1);
  add("Defensive rating", away.def_rating, home.def_rating, f1, true);
  add("Pace", away.pace, home.pace, f1, false, true);
  add("3P%", away.fg3_pct, home.fg3_pct, pct1);
  add("TS%", away.ts_pct, home.ts_pct, pct1);
  return rows;
}

function TeamDot({ abbr, color: givenColor }: { abbr: string; color?: string | null }) {
  const color = givenColor ?? surfaceTeamColor(abbr);
  if (!color) return null;
  return (
    <span
      aria-hidden
      className="inline-block size-[7px] shrink-0 rounded-full bg-[var(--team-dot)] dark:bg-[var(--team-dot-dark)]"
      style={{ "--team-dot": color, "--team-dot-dark": `color-mix(in srgb, ${color} 58%, white)` } as CSSProperties}
    />
  );
}

type StatEdge = {
  text: string;
  leaderAbbr: string | null;
  deltaValue: string;
  suffix: string;
};

function statEdgeText(r: StatRow, aName: string, bName: string): StatEdge {
  const awayLead = !r.neutral && (r.lowerBetter ? r.away < r.home : r.away > r.home);
  const homeLead = !r.neutral && (r.lowerBetter ? r.home < r.away : r.home > r.away);
  const leaderAbbr = awayLead ? aName : homeLead ? bName : null;
  const delta = Math.abs(r.away - r.home);
  const deltaValue = r.fmt(delta).replace(/^\+/, "").replace(/%$/, "");
  const suffix = r.deltaSuffix ?? "";
  if (delta < 0.05) return { text: "Even", leaderAbbr: null, deltaValue, suffix };
  if (r.neutral) return { text: `${deltaValue}${suffix} apart`, leaderAbbr: null, deltaValue, suffix };
  return { text: leaderAbbr ? `${leaderAbbr} +${deltaValue}${suffix}` : "Even", leaderAbbr, deltaValue, suffix };
}

function StatEdgeValue({ edge }: { edge: StatEdge }) {
  if (!edge.leaderAbbr) return <span className="text-ink-3">{edge.text}</span>;
  return (
    <span className="whitespace-nowrap">
      <span className="text-meta font-bold text-ink-3">{edge.leaderAbbr}</span> <span className="font-head font-bold text-ink">+{edge.deltaValue}{edge.suffix}</span>
    </span>
  );
}

function SeasonComparison({ rows, aName, bName }: { rows: StatRow[]; aName: string; bName: string }) {
  const colors = surfaceTeamColorPair(aName, bName);
  if (!rows.length) return null;
  return (
    <div className="w-full">
      <p className="pb-1 text-meta leading-tight text-ink-3">Ratings per 100 possessions · pace per 48 minutes</p>
      <div className="overflow-x-auto" role="region" aria-label={`Season statistical comparison for ${aName} and ${bName}`} tabIndex={0}>
        <table className="w-auto min-w-[296px] table-fixed sm:min-w-[600px] border-collapse">
          <caption className="sr-only">Season statistical comparison for {aName} and {bName}</caption>
          <colgroup>
            <col className="w-[96px] sm:w-[176px]" />
            <col className="w-[56px] sm:w-[100px]" />
            <col className="w-[88px] sm:w-[224px]" />
            <col className="w-[56px] sm:w-[100px]" />
          </colgroup>
          <thead>
            <tr className="border-b border-line text-body text-ink-2">
              <th scope="col" className="py-2 pr-3 text-left font-medium">Metric</th>
              <th scope="col" className="px-2 py-2 text-right font-medium">
                <span className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap"><TeamDot abbr={aName} color={colors.away} />{aName}</span>
              </th>
              <th scope="col" className="px-2 py-2 text-right font-medium">Edge</th>
              <th scope="col" className="py-2 pl-2 text-right font-medium">
                <span className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap"><TeamDot abbr={bName} color={colors.home} />{bName}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const edge = statEdgeText(r, aName, bName);
              return (
                <tr key={r.label} className="border-b border-line last:border-b-0">
                  <th scope="row" className="py-2.5 pr-3 text-left text-body font-medium leading-snug text-ink-2">{r.label}</th>
                  <td className="px-2 py-2.5 text-right text-body font-semibold tabular-nums leading-snug text-ink">{r.fmt(r.away)}</td>
                  <td className="px-2 py-2.5 text-right text-body tabular-nums leading-snug"><StatEdgeValue edge={edge} /></td>
                  <td className="py-2.5 pl-2 text-right text-body font-semibold tabular-nums leading-snug text-ink">{r.fmt(r.home)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function recentResults(form: ("W" | "L")[]): ("W" | "L")[] {
  return form.slice(0, 5).reverse();
}

function FormResults({ form, abbr, align = "left" }: { form: ("W" | "L")[]; abbr: string; align?: "left" | "right" }) {
  const results = recentResults(form);
  if (!results.length) return null;
  const wins = results.filter(result => result === "W").length;
  return (
    <>
      <span className="whitespace-nowrap text-meta tabular-nums text-ink-3 sm:hidden">{wins}-{results.length - wins} last {results.length}</span>
      <ol className={`hidden items-center gap-1 sm:flex ${align === "right" ? "justify-end" : ""}`} aria-label={`${abbr} results in the last ${results.length} games, oldest first`}>
        {results.map((result, index) => (
          <li
            key={`${result}-${index}`}
            className={`flex size-[18px] items-center justify-center rounded text-meta font-bold leading-none ${result === "W" ? "bg-green-tint text-green" : "bg-inset text-ink-3 shadow-hairline"}`}
          >
            {result}
          </li>
        ))}
      </ol>
    </>
  );
}

function injuryStatus(note: string): { label: string; tone: "red" | "orange" | "neutral" } | null {
  const text = note.toLowerCase();
  if (/\bout\b|won't play|inactive|sidelined|ruled out/.test(text)) return { label: "Out", tone: "red" };
  if (/doubtful/.test(text)) return { label: "Doubtful", tone: "red" };
  if (/questionable|game-time|gameday|day[- ]to[- ]day/.test(text)) return { label: "Day-to-day", tone: "orange" };
  if (/probable/.test(text)) return { label: "Probable", tone: "neutral" };
  return null;
}

function splitInjuryNote(note: string): { player: string | null; rest: string } {
  const paren = note.match(/^(.+?)\s*\(([^)]*)\)\s*(.*)$/);
  if (paren && paren[1].length <= 40) {
    return { player: `${paren[1].trim()} (${paren[2].trim()})`, rest: paren[3] };
  }
  const lead = note.match(/^([A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+)+)\s+(?=[a-z])/);
  if (lead && !/^The\s/.test(lead[1]) && lead[1].split(/\s+/).length <= 3 && lead[1].length <= 32) {
    return { player: lead[1], rest: note.slice(lead[1].length).trim() };
  }
  return { player: null, rest: note };
}

function InjuryNotes({ game, flush = false }: { game: MatchupGame; flush?: boolean }) {
  const wrap = flush
    ? "mt-3 border-t border-line pt-3 xl:mt-0 xl:border-t-0 xl:pt-0"
    : "mt-3 border-t border-line pt-3";
  const sides = [
    { team: game.away, entries: game.away.injuries },
    { team: game.home, entries: game.home.injuries },
  ];
  const listed = sides.filter((s) => s.entries && s.entries.length > 0);
  const unavailable = sides.filter((s) => s.entries === null);
  const heading = (
    <div className="flex items-baseline justify-between gap-3">
      <h3 className="text-body font-bold leading-tight text-ink">Injury report</h3>
      <span className="whitespace-nowrap text-meta text-ink-3">out & doubtful</span>
    </div>
  );
  if (listed.length === 0)
    return (
      <div className={wrap}>
        {heading}
        <div className="mt-2 text-ui leading-snug text-ink-3">
          {unavailable.length === sides.length
            ? "Injury report unavailable."
            : "No out or doubtful players listed for either team."}
          {unavailable.length > 0 && unavailable.length < sides.length &&
            ` Injury report unavailable for ${unavailable.map((s) => s.team.abbr).join(", ")}.`}
        </div>
      </div>
    );
  const populated = sides.filter((s) => s.entries && s.entries.length > 0);
  const quiet = sides.filter((s) => !s.entries || s.entries.length === 0);
  return (
    <div className={wrap}>
      {heading}
      {quiet.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-meta text-ink-3">
          {quiet.map((s) => (
            <span key={s.team.abbr} className="inline-flex items-center gap-1.5">
              <span className="font-bold text-ink-2">{s.team.abbr}</span>
              {s.entries === null ? "report unavailable" : "no listed absences"}
            </span>
          ))}
        </div>
      )}
      <div className="mt-3 grid gap-x-8 gap-y-4">
        {populated.map((s) => {
          return (
            <section key={s.team.abbr} className="min-w-0">
              <h4 className="flex items-center gap-1.5 text-ui font-bold text-ink">
                <TeamDot abbr={s.team.abbr} />
                {s.team.abbr}
              </h4>
              <ul className="mt-2">
                {(s.entries ?? []).map((note, i) => {
                  const status = injuryStatus(note);
                  const { player, rest } = splitInjuryNote(note);
                  const pill = status ? (
                    <StatusPill tone={status.tone} dot={false} className="h-[18px] shrink-0 whitespace-nowrap bg-surface px-1.5 text-meta leading-none shadow-hairline">
                      {status.label}
                    </StatusPill>
                  ) : null;
                  return (
                    <li key={i} className="min-w-0 border-t border-line py-2 first:border-t-0 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                        <span className={`min-w-0 leading-snug ${player ? "text-body font-semibold text-ink" : "text-ui font-medium text-ink-2"}`}>{player ?? note}</span>
                        {pill}
                      </div>
                      {player && rest && <p className="mt-0.5 text-meta leading-snug text-ink-3">{rest}</p>}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function slateDaysAgo(dateIso: string): number | null {
  if (!dateIso) return null;
  const slate = new Date(dateIso + "T12:00:00Z").getTime();
  if (Number.isNaN(slate)) return null;
  const days = Math.floor((Date.now() - slate) / 86400000);
  return days > 2 ? days : null;
}

function slateDateLabel(dateIso: string): string {
  const parsed = new Date(dateIso + "T12:00:00Z");
  if (Number.isNaN(parsed.getTime())) return dateIso;
  return parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function seasonForGameDate(date?: string): string {
  const parsed = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T12:00:00Z`) : new Date();
  const year = parsed.getUTCFullYear();
  const start = parsed.getUTCMonth() >= 9 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

function slateState(m: MatchupGame): "live" | "final" | "upcoming" {
  if (/final/i.test(m.time)) return "final";
  if (/^Q/.test(m.time) || /^Halftime/i.test(m.time)) return "live";
  return "upcoming";
}

function pointDeltaText(value: number): string {
  return Math.abs(value).toFixed(1).replace(/\.0$/, "");
}

function finalEdgeVerdict(game: MatchupGame): string | null {
  if (game.away_score == null || game.home_score == null || game.away.net_rating == null || game.home.net_rating == null) return null;
  const seasonDiff = game.away.net_rating - game.home.net_rating;
  if (Math.abs(seasonDiff) < 0.05) return null;
  const finalDiff = game.away_score - game.home_score;
  const seasonSide = seasonDiff > 0 ? 1 : -1;
  const finalSide = Math.abs(finalDiff) < 0.05 ? 0 : finalDiff > 0 ? 1 : -1;
  const edgeTeam = seasonSide > 0 ? game.away.abbr : game.home.abbr;
  const edge = `+${Math.abs(seasonDiff).toFixed(1)}`;
  if (!finalSide) return `${edgeTeam}'s ${edge} season edge was erased`;
  const winner = finalSide > 0 ? game.away.abbr : game.home.abbr;
  if (seasonSide !== finalSide) return `${winner} overturned ${edgeTeam}'s ${edge} season edge`;
  const delta = Math.abs(finalDiff) - Math.abs(seasonDiff);
  if (Math.abs(delta) < 0.05) return `${winner} matched its ${edge} season edge`;
  return delta > 0
    ? `${winner} beat its ${edge} season edge by ${pointDeltaText(delta)}`
    : `${winner} fell ${pointDeltaText(delta)} short of its ${edge} season edge`;
}

function GameSwitcher({ games, activeId, onSelect }: { games: MatchupGame[]; activeId: string; onSelect: (id: string) => void }) {
  if (games.length <= 1) return null;
  return (
    <div className="flex min-w-0 flex-wrap gap-1.5" role="group" aria-label="Switch game">
      {games.map((game) => {
        const isActive = game.id === activeId;
        const colors = surfaceTeamColorPair(game.away.abbr, game.home.abbr);
        return (
          <button
            key={game.id}
            type="button"
            aria-pressed={isActive}
            onClick={() => onSelect(game.id)}
            className={`flex min-h-11 select-none items-center gap-1.5 rounded-control px-2.5 py-1.5 text-ui sm:min-h-9 transition-[background-color,transform] duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-[0.98] ${
              isActive
                ? "bg-accent/10 outline outline-1 outline-accent"
                : "border border-material-line bg-material-panel hover:bg-material-raised"
            }`}
          >
            <TeamDot abbr={game.away.abbr} color={colors.away} />
            <span className={`font-bold ${isActive ? "text-ink" : "text-ink-2"}`}>{game.away.abbr}</span>
            <span className="text-meta text-ink-3">@</span>
            <span className={`font-bold ${isActive ? "text-ink" : "text-ink-2"}`}>{game.home.abbr}</span>
            <TeamDot abbr={game.home.abbr} color={colors.home} />
            {slateState(game) === "live" && (
              <><span aria-hidden className="ml-0.5 inline-block size-1.5 rounded-full bg-orange" /><span className="sr-only">Live</span></>
            )}
            <span className={`ml-0.5 whitespace-nowrap text-meta tabular-nums ${slateState(game) === "live" ? "font-bold text-orange" : "text-ink-3"}`}>
              {game.time}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function ContinuousMatchupDossier({ game, children }: { game: MatchupGame; children: ReactNode }) {
  return (
    <article className="mt-3 min-w-0 rounded-3xl bg-material-panel shadow-material-panel">
      <div className="border-b border-material-line px-4 py-3 sm:px-5">
        <MatchupMasthead game={game} />
      </div>
      <div className="px-4 py-3 sm:px-5">
        <MatchupEvidenceContext key={game.id} game={game} />
      </div>
      <div className="border-t border-material-line px-4 py-4 sm:px-5">
        {children}
      </div>
    </article>
  );
}

function MastheadTeam({ team, side, color }: { team: TeamPayload; side: "away" | "home"; color: string | null }) {
  const away = side === "away";
  return (
    <div className={`flex min-w-0 flex-col ${away ? "items-start" : "items-end text-right"}`}>
      <span
        className="shrink-0 border-b-[3px] border-transparent pb-0.5 font-head text-lg font-bold leading-tight tracking-tight text-ink [border-bottom-color:var(--team-accent,transparent)] dark:[border-bottom-color:var(--team-accent-dark,transparent)]"
        style={color ? { "--team-accent": color, "--team-accent-dark": `color-mix(in srgb, ${color} 58%, white)` } as CSSProperties : undefined}
      >
        {team.abbr}
      </span>
      <span className="mt-0.5 hidden max-w-44 truncate text-meta leading-snug text-ink-3 sm:block">{team.name}</span>
      <div className={`mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 ${away ? "" : "justify-end"}`}>
        <span className="whitespace-nowrap text-body font-medium tabular-nums leading-snug text-ink-2">{team.record}</span>
        {team.form.length ? <FormResults form={team.form} abbr={team.abbr} align={away ? "left" : "right"} /> : null}
      </div>
    </div>
  );
}

function MatchupMasthead({ game }: { game: MatchupGame }) {
  const colors = surfaceTeamColorPair(game.away.abbr, game.home.abbr);
  const hasScore = game.away_score != null && game.home_score != null;
  const edgeVerdict = slateState(game) === "final" ? finalEdgeVerdict(game) : null;
  return (
    <div className="w-full" role="group" aria-label={`${game.away.name} at ${game.home.name}`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-3 sm:gap-x-8">
        <MastheadTeam team={game.away} side="away" color={colors.away} />
        <div className="flex min-w-0 flex-col items-center px-1 text-center">
          {hasScore ? (
            <>
              <span className="whitespace-nowrap font-head text-title font-bold tabular-nums leading-none tracking-tight text-ink">
                <span className={game.away_score! > game.home_score! ? "text-ink" : "font-normal text-ink-3"}>{game.away_score}</span>
                <span className="mx-1 font-normal text-ink-3">–</span>
                <span className={game.home_score! > game.away_score! ? "text-ink" : "font-normal text-ink-3"}>{game.home_score}</span>
              </span>
              <span className="mt-1 whitespace-nowrap text-meta tabular-nums leading-snug text-ink-3">
                {game.time}{game.network ? <span className="hidden max-w-24 truncate align-bottom sm:inline-block"> · {game.network}</span> : null}
              </span>
              {edgeVerdict ? <span className="mt-1 max-w-44 text-balance text-meta leading-tight text-ink-2 sm:max-w-64">{edgeVerdict}</span> : null}
            </>
          ) : (
            <>
              <span className="whitespace-nowrap font-head text-title font-bold tabular-nums leading-none tracking-tight text-ink">
                {game.time}
              </span>
              {game.network ? <span className="mt-1 hidden max-w-28 truncate text-meta tabular-nums leading-snug text-ink-3 sm:inline">{game.network}</span> : null}
            </>
          )}
        </div>
        <MastheadTeam team={game.home} side="home" color={colors.home} />
      </div>
    </div>
  );
}

function MatchupEvidenceContext({ game }: { game: MatchupGame }) {
  const rows = statRows(game.away, game.home);
  const state = slateState(game);
  if (state === "final") return <MatchupGameEvidencePanel game={game} />;
  const seasonEvidence = rows.length ? <SeasonComparison rows={rows} aName={game.away.abbr} bName={game.home.abbr} /> : null;
  if (!rows.length) {
    return (
      <>
        <DataState tone="absent" label="Team ratings are unavailable for this matchup." className="mt-3" />
        <InjuryNotes game={game} />
      </>
    );
  }
  return (
    <div className="xl:grid xl:grid-cols-[600px_minmax(280px,300px)] xl:justify-start xl:gap-x-6">
      <div className="min-w-0">
        {seasonEvidence}
      </div>
      <div className="mt-3 min-w-0 xl:mt-0 xl:self-start xl:border-l xl:border-material-line-strong xl:pl-6">
        <InjuryNotes game={game} flush />
      </div>
    </div>
  );
}

function SlateHeader({ data, loading, gameCount }: { data: MatchupsResponse | null; loading: boolean; gameCount: number }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <p className="text-meta text-ink-3">
        {data?.season && <span>{data.season}</span>}
        {data?.date && <span>{data?.season ? " · " : ""}{slateDateLabel(data.date)} slate</span>}
        {data?.live && data.fetched_at
          ? ` · live as of ${new Date(data.fetched_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })} ET`
          : ""}
        {data?.date && !data?.live && slateDaysAgo(data.date) && (
          <span> · {slateDaysAgo(data.date)} days ago</span>
        )}
      </p>
      <span className="text-meta tabular-nums text-ink-3">
        {loading ? "" : `${gameCount} ${gameCount === 1 ? "game" : "games"}`}
      </span>
    </div>
  );
}

function SlateLoading() {
  return (
    <div className="mt-4" role="status" aria-label="Loading tonight's slate">
      <div className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[54px] rounded-control" />)}
      </div>
      <Skeleton className="mt-3 h-[420px] min-w-0 rounded-control" />
    </div>
  );
}

function SlateError({ onRetry }: { onRetry: () => void }) {
  return (
    <ErrorSurface
      compact
      level={2}
      title="The matchup slate couldn't be loaded"
      detail="Dime couldn't reach the live matchup data right now. Retrying reloads today's games and their season-long evidence."
      onRetry={onRetry}
    />
  );
}

export default function MatchupsView({ onAsk }: { onAsk?: (text: string, context?: import("@/lib/view-context").ViewContext) => void }) {
  const [data, setData] = useState<MatchupsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeId, setActiveId] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`${BACKEND}${apiPath("/matchups")}`)
      .then((response) => {
        if (!response.ok) throw new Error("Matchups are unavailable right now.");
        return response.json();
      })
      .then((value: MatchupsResponse) => {
        if (cancelled) return;
        if (value.ok === false) {
          setError(value.error || "matchups unavailable");
          setData(null);
        } else {
          setData(value);
          setError(null);
          setActiveId((current) => {
            if (current) return current;
            const seeded = initialTeamParam();
            if (seeded) {
              const hit = value.games?.find((g) =>
                g.home?.abbr === seeded || g.away?.abbr === seeded);
              if (hit) return hit.id;
            }
            return value.games?.[0]?.id || "";
          });
        }
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error && err.message.includes("unavailable") ? err.message : "Matchups are unavailable right now. Check your connection and try again.");
        setData(null);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  useEffect(() => {
    const missing = (data?.games ?? []).filter(
      (g) => slateState(g) !== "upcoming" && (g.away_score == null || g.home_score == null) && /^\d+$/.test(g.id),
    );
    if (missing.length === 0) return;
    let cancelled = false;
    const ids = missing.map((g) => `'${g.id}'`).join(",");
    rerunSql(`SELECT GAME_ID, HOME_TEAM_PTS, VISITOR_TEAM_PTS FROM silver_scoreboard WHERE GAME_ID IN (${ids})`)
      .then((out) => {
        if (cancelled) return;
        const scores = new Map<string, { home: number; away: number }>();
        for (const row of out.rows ?? []) {
          const id = String(row.GAME_ID ?? "").replace(/^0+/, "");
          const home = Number(row.HOME_TEAM_PTS);
          const away = Number(row.VISITOR_TEAM_PTS);
          if (id && Number.isFinite(home) && Number.isFinite(away)) scores.set(id, { home, away });
        }
        if (scores.size === 0) return;
        setData((current) => {
          if (!current?.games) return current;
          return {
            ...current,
            games: current.games.map((g) => {
              const hit = scores.get(g.id.replace(/^0+/, ""));
              if (!hit || (g.away_score != null && g.home_score != null)) return g;
              return { ...g, away_score: hit.away, home_score: hit.home };
            }),
          };
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [data]);

  const games = useMemo(() => {
    const list = [...(data?.games ?? [])];
    const rank = (m: MatchupGame) => (slateState(m) === "live" ? 0 : slateState(m) === "upcoming" ? 1 : 2);
    const minutes = (m: MatchupGame) => {
      const hit = m.time.match(/(\d+):(\d+)\s*(AM|PM)/i);
      if (!hit) return 0;
      let h = parseInt(hit[1], 10) % 12;
      if (/pm/i.test(hit[3])) h += 12;
      return h * 60 + parseInt(hit[2], 10);
    };
    list.sort((a, b) => rank(a) - rank(b) || minutes(a) - minutes(b));
    return list;
  }, [data]);
  const active = games.find((m) => m.id === activeId) ?? games[0];
  const workspaceTeamA = active?.away.abbr ?? "LAL";
  const workspaceTeamB = active?.home.abbr ?? "BOS";
  const dossierWorkspace = (
    <MatchupDossierWorkspace
      initialTeamA={workspaceTeamA}
      initialTeamB={workspaceTeamB}
      initialSeason={seasonForGameDate(active?.date)}
      initialMode={active && slateState(active) === "final" ? "postgame" : active && slateState(active) === "live" ? "live" : "prep"}
      selectedGame={active ? { date: active.date, awayAbbr: active.away.abbr, homeAbbr: active.home.abbr, awayScore: active.away_score ?? null, homeScore: active.home_score ?? null } : undefined}
      onAsk={onAsk}
    />
  );

  return (
    <div className="min-h-full w-full bg-material-canvas px-4 py-6 sm:px-8">
      <div className="mx-auto w-full max-w-[1120px]" style={{ minHeight: "max-content" }}>
      <SlateHeader data={data} loading={loading} gameCount={games.length} />

      {loading && <SlateLoading />}

      {!loading && error && <SlateError onRetry={() => setAttempt((current) => current + 1)} />}

      {!loading && !error && games.length === 0 && (
        <p className="mt-4 text-meta text-ink-3">No games on the current slate.</p>
      )}

      {!loading && !error && active && (
        <div className="mt-4">
          <GameSwitcher games={games} activeId={active.id} onSelect={setActiveId} />
          <ContinuousMatchupDossier game={active}>
            {dossierWorkspace}
          </ContinuousMatchupDossier>
        </div>
      )}

      {!loading && !error && !active && (
        <div className="mt-4 rounded-3xl bg-material-panel p-4 shadow-material-panel sm:p-5">
          {dossierWorkspace}
        </div>
      )}

      </div>
    </div>
  );
}
