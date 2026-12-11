"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Skeleton } from "@/components/ds/Skeleton";
import { initialTeamParam } from "@/lib/open-in-view";
import { DataState } from "@/components/ds/DataState";
import { StatusPill } from "@/components/ds/StatusPill";
import { Button } from "@/components/ds/Button";
import { MatchupDossierWorkspace } from "./MatchupDossierWorkspace";
import { MatchupGameEvidencePanel } from "./MatchupGameEvidencePanel";
import { QuietDetails } from "@/components/ds/QuietDetails";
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
  domain: readonly [number, number];
  signed?: boolean;
  neutral?: boolean;
  deltaSuffix?: string;
};

const f1 = (v: number) => v.toFixed(1);
const pct1 = (v: number) => `${v.toFixed(1)}%`;
const signed = (v: number) => formatSignedNumber(v, 1);

function statRows(away: TeamPayload, home: TeamPayload): StatRow[] {
  const rows: StatRow[] = [];
  const add = (label: string, a: number | null, h: number | null, fmt: (v: number) => string, lowerBetter = false, domain: readonly [number, number] = [0, 100], signedDomain = false, neutral = false) => {
    if (a !== null && h !== null && Number.isFinite(a) && Number.isFinite(h))
      rows.push({ label, away: a, home: h, fmt, lowerBetter, domain, signed: signedDomain, neutral, ...(fmt === pct1 ? { deltaSuffix: " pp" } : {}) });
  };
  add("Net rating", away.net_rating, home.net_rating, signed, false, [-15, 15], true);
  add("Offensive rating", away.off_rating, home.off_rating, f1, false, [100, 125]);
  add("Defensive rating", away.def_rating, home.def_rating, f1, true, [100, 125]);
  add("Pace", away.pace, home.pace, f1, false, [94, 106], false, true);
  add("3P%", away.fg3_pct, home.fg3_pct, pct1, false, [30, 42]);
  add("TS%", away.ts_pct, home.ts_pct, pct1, false, [50, 64]);
  return rows;
}

function TeamDot({ abbr, color: givenColor }: { abbr: string; color?: string | null }) {
  const color = givenColor ?? surfaceTeamColor(abbr);
  if (!color) return null;
  return <span aria-hidden className="inline-block size-[7px] shrink-0 rounded-full" style={{ backgroundColor: color }} />;
}

function scalePosition(value: number, domain: readonly [number, number]): number {
  const [min, max] = domain;
  if (!(max > min) || !Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));
}

function DumbbellRow({ r, aName, bName }: { r: StatRow; aName: string; bName: string }) {
  const awayLead = !r.neutral && (r.lowerBetter ? r.away < r.home : r.away > r.home);
  const homeLead = !r.neutral && (r.lowerBetter ? r.home < r.away : r.home > r.away);
  const awayPos = scalePosition(r.away, r.domain);
  const homePos = scalePosition(r.home, r.domain);
  const zeroPos = scalePosition(0, r.domain);
  const spanLeft = Math.min(awayPos, homePos);
  const spanWidth = Math.abs(awayPos - homePos);
  const leaderAbbr = awayLead ? aName : homeLead ? bName : null;
  const delta = Math.abs(r.away - r.home);
  const deltaValue = r.fmt(delta).replace(/^\+/, "").replace(/%$/, "");
  const pairColors = surfaceTeamColorPair(aName, bName);
  const awayColor = pairColors.away ?? "var(--ink)";
  const homeColor = pairColors.home ?? "var(--ink)";


  const marker = (pos: number, label: string, value: number, lane: "above" | "below", color: string) => {
    return (
      <span
        key={label}
        role="meter"
        aria-label={label}
        aria-valuemin={r.domain[0]}
        aria-valuemax={r.domain[1]}
        aria-valuenow={value}
        className={`absolute size-3 -translate-x-1/2 rounded-full ${lane === "above" ? "bottom-[calc(50%+1px)]" : "top-[calc(50%+1px)]"}`}
        style={{ left: `${pos}%`, backgroundColor: color, boxShadow: "0 0 0 2px var(--surface)" }}
      />
    );
  };
  const dotLabel = (pos: number, abbr: string, value: number, lane: "above" | "below", leader: boolean) => {
    return (
      <span
        aria-hidden
        className={`absolute flex items-baseline gap-1 whitespace-nowrap leading-none tabular-nums ${lane === "above" ? "bottom-[calc(50%+16px)]" : "top-[calc(50%+16px)]"}`}
        style={{ left: `clamp(36px, ${pos}%, calc(100% - 36px))`, transform: "translateX(-50%)" }}
      >
        <span className="text-meta font-bold leading-none text-ink">{abbr}</span>
        <span className={`text-ui leading-none ${leader ? "font-bold text-ink" : "font-medium text-ink-2"}`}>{r.fmt(value)}</span>
      </span>
    );
  };

  const deltaText = delta < 0.05
    ? "even"
    : r.neutral
      ? `${deltaValue}${r.deltaSuffix ?? ""} apart`
      : leaderAbbr
        ? `${leaderAbbr} by ${deltaValue}${r.deltaSuffix ?? ""}`
        : "even";

  return (
    <div className="min-w-0 border-t border-line py-2">
      <div className="flex min-w-0 items-baseline justify-between gap-2 whitespace-nowrap leading-tight">
        <span className="truncate text-ui text-ink-2">{r.label}</span>
        <span className={`text-meta font-bold tabular-nums leading-tight ${delta >= 0.05 ? "text-ink" : "text-ink-3"}`}>
          {deltaText}
        </span>
      </div>
      <div className="relative mt-1 h-[56px]">
        <span aria-hidden className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-line" />
        {r.signed && (
          <span aria-hidden className="absolute top-1/2 h-2.5 w-px -translate-x-1/2 -translate-y-1/2 bg-ink-3" style={{ left: `${zeroPos}%` }} />
        )}
        {spanWidth > 0.5 && (
          <span
            aria-hidden
            className="absolute top-1/2 h-[3px] -translate-y-1/2 rounded-full opacity-35"
            style={{ left: `${spanLeft}%`, width: `${spanWidth}%`, backgroundColor: "var(--ink-3)" }}
          />
        )}
        {marker(awayPos, `${aName} ${r.label}`, r.away, "above", awayColor)}
        {marker(homePos, `${bName} ${r.label}`, r.home, "below", homeColor)}
        {dotLabel(awayPos, aName, r.away, "above", awayLead)}
        {dotLabel(homePos, bName, r.home, "below", homeLead)}
      </div>
      <div aria-hidden className="relative mt-0.5 h-3 text-meta font-medium leading-none tabular-nums text-ink-3">
        <span className="absolute left-0 top-0">{r.fmt(r.domain[0]).replace(/^\+/, "")}</span>
        {r.signed && <span className="absolute top-0 -translate-x-1/2" style={{ left: `${zeroPos}%` }}>0</span>}
        <span className="absolute right-0 top-0">{r.fmt(r.domain[1]).replace(/^\+/, "")}</span>
      </div>
    </div>
  );
}

function MatchupBars({ rows, aName, bName }: { rows: StatRow[]; aName: string; bName: string }) {
  return (
    <div>
      <div className="grid gap-x-6 sm:grid-cols-2 xl:grid-cols-3">
        {rows.map((r) => <DumbbellRow key={r.label} r={r} aName={aName} bName={bName} />)}
      </div>
      <p className="mt-1.5 text-right text-meta leading-tight text-ink-3">Ratings per 100 possessions · pace per 48 minutes</p>
    </div>
  );
}

function FormSpark({ ordered, compact = false }: { ordered: ("W" | "L")[]; compact?: boolean }) {
  const step = compact ? 5 : 7;
  const pad = 4;
  const width = pad * 2 + Math.max(0, ordered.length - 1) * step;
  const x = (index: number) => pad + index * step;
  const y = (result: "W" | "L") => (result === "W" ? 4 : 13);
  return (
    <svg aria-hidden width={width} height={17} className="block shrink-0 overflow-visible">
      {ordered.slice(1).map((result, index) => (
        <path
          key={`s${index}`}
          d={`M ${x(index)} ${y(ordered[index])} H ${x(index + 1)} V ${y(result)}`}
          fill="none"
          stroke="var(--ink-3)"
          strokeOpacity={0.35}
          strokeWidth={1.5}
        />
      ))}
      {ordered.map((result, index) => {
        const latest = index === ordered.length - 1;
        const win = result === "W";
        return (
          <circle
            key={`p${index}`}
            cx={x(index)}
            cy={y(result)}
            r={latest ? 2.6 : 1.9}
            fill={win ? "var(--ink-2)" : "var(--surface)"}
            stroke={win ? latest ? "var(--surface)" : "none" : latest ? "var(--ink-2)" : "var(--ink-3)"}
            strokeWidth={win ? latest ? 1.4 : 0 : 1.2}
          />
        );
      })}
    </svg>
  );
}

function FormStrip({ form, align = "left", compact = false }: { form: ("W" | "L")[]; align?: "left" | "right"; compact?: boolean }) {
  const ordered = [...form].reverse();
  const sequence = ordered.join(" ");
  const caption = `Last ${form.length} games, oldest to newest: ${sequence}`;
  return (
    <span
      className="group relative inline-flex items-center gap-1.5 rounded-control px-0.5 py-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      role="img"
      aria-label={caption}
      title={caption}
      tabIndex={0}
    >
      {!compact && <span aria-hidden className="hidden whitespace-nowrap text-meta text-ink-3 sm:inline">last {form.length}</span>}
      <FormSpark ordered={ordered} compact={compact} />
      <span
        aria-hidden
        className={`pointer-events-none absolute bottom-full z-20 mb-1 hidden whitespace-nowrap rounded-control border border-line bg-surface px-2 py-1 text-meta font-medium text-ink shadow-overlay group-hover:block group-focus-visible:block ${align === "right" ? "right-0" : "left-0"}`}
      >
        <span className="block text-ink-3">oldest → newest</span>
        <span className="mt-0.5 block font-bold text-ink">{sequence}</span>
      </span>
    </span>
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
    ? "mt-3 border-t border-line pt-3 lg:mt-0 lg:border-t-0 lg:pt-0"
    : "mt-3 border-t border-line pt-3";
  const sides = [
    { team: game.away, entries: game.away.injuries },
    { team: game.home, entries: game.home.injuries },
  ];
  const listed = sides.filter((s) => s.entries && s.entries.length > 0);
  const unavailable = sides.filter((s) => s.entries === null);
  const heading = (
    <div className="flex items-baseline justify-between gap-3">
      <h3 className="text-ui font-bold leading-tight text-ink">Injury report</h3>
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
              <h4 className="flex items-center gap-1.5 text-meta font-bold text-ink-2">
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
                      <div className="flex items-start justify-between gap-2">
                        <span className={`min-w-0 leading-snug ${player ? "truncate text-ui font-bold text-ink" : "text-meta font-medium text-ink-2"}`}>{player ?? note}</span>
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
                : "bg-surface shadow-hairline hover:bg-hover"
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
    <article className="mt-3 min-w-0 rounded-control bg-surface shadow-hairline">
      <div className="sticky top-0 z-30 rounded-t-control border-b border-line bg-surface px-4 py-3 sm:px-5">
        <MatchupMasthead game={game} />
      </div>
      <div className="px-4 pb-4 sm:px-5 sm:pb-5">
        <MatchupEvidenceContext key={game.id} game={game} />
      </div>
      <div className="border-t border-line px-4 py-4 sm:px-5 sm:py-5">
        {children}
      </div>
    </article>
  );
}

function MastheadTeam({ team, align, color }: { team: TeamPayload; align: "left" | "right"; color: string | null }) {
  const right = align === "right";
  const name = <span className="hidden min-w-0 truncate text-meta font-normal text-ink-3 lg:inline">{team.name}</span>;
  return (
    <div className={`min-w-0 ${right ? "text-right" : ""}`}>
      <div className={`flex min-w-0 items-center gap-1.5 ${right ? "justify-end" : ""}`}>
        {!right && <TeamDot abbr={team.abbr} color={color} />}
        {right && name}
        <span className="shrink-0 font-head text-lg font-bold leading-tight tracking-tight text-ink">{team.abbr}</span>
        {!right && name}
        {right && <TeamDot abbr={team.abbr} color={color} />}
      </div>
      <div className={`mt-0.5 flex items-center gap-2 whitespace-nowrap ${right ? "justify-end" : ""}`}>
        <span className="text-meta tabular-nums text-ink-3">{team.record}</span>
        {team.form.length > 0 && <FormStrip form={team.form} align={align} compact />}
      </div>
    </div>
  );
}

function MatchupMasthead({ game }: { game: MatchupGame }) {
  const colors = surfaceTeamColorPair(game.away.abbr, game.home.abbr);
  const hasScore = game.away_score != null && game.home_score != null;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-2 sm:gap-x-4" role="group" aria-label={`${game.away.name} at ${game.home.name}`}>
      <MastheadTeam team={game.away} align="left" color={colors.away} />
      <div className="flex min-w-0 flex-col items-center px-1 text-center">
        {hasScore ? (
          <>
            <span className="font-head text-2xl tabular-nums leading-none tracking-tight sm:text-3xl">
              <span className={game.away_score! > game.home_score! ? "font-bold text-ink" : "font-normal text-ink-3"}>{game.away_score}</span>
              <span className="mx-1.5 text-lg font-normal text-ink-3">–</span>
              <span className={game.home_score! > game.away_score! ? "font-bold text-ink" : "font-normal text-ink-3"}>{game.home_score}</span>
            </span>
            <span className="mt-1 max-w-36 truncate text-meta tabular-nums text-ink-3">
              {game.time}{game.network ? <span className="hidden sm:inline"> · {game.network}</span> : null}
            </span>
          </>
        ) : (
          <>
            <span className="max-w-36 truncate font-head text-lg font-bold tabular-nums leading-tight text-ink">
              {game.time}
            </span>
            <span className="mt-0.5 max-w-36 truncate text-meta tabular-nums text-ink-3">
              {game.network ? <><span className="hidden sm:inline">{game.network}</span><span className="sm:hidden">at</span></> : "at"}
            </span>
          </>
        )}
      </div>
      <MastheadTeam team={game.home} align="right" color={colors.home} />
    </div>
  );
}

function MatchupEvidenceContext({ game }: { game: MatchupGame }) {
  const rows = statRows(game.away, game.home);
  const state = slateState(game);
  const [gameEvidenceState, setGameEvidenceState] = useState<"loading" | "present" | "absent" | "error">("loading");
  const inlinePregame = state === "final" && gameEvidenceState === "absent";
  return (
    <>
      {state === "final" && <MatchupGameEvidencePanel game={game} onEvidenceStateChange={setGameEvidenceState} />}

      {rows.length > 0 ? (
        state === "final" ? (
          inlinePregame ? (
            <section aria-labelledby="pregame-context-heading" className="mt-4">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h3 id="pregame-context-heading" className="text-ui font-bold leading-tight text-ink">Pregame context</h3>
                <span className="text-meta text-ink-3">season-long ratings</span>
              </div>
              <div className="mt-2">
                <MatchupBars rows={rows} aName={game.away.abbr} bName={game.home.abbr} />
              </div>
            </section>
          ) : gameEvidenceState === "loading" ? null : (
            <QuietDetails label="Pregame context · season-long ratings" className="mt-4">
              <MatchupBars rows={rows} aName={game.away.abbr} bName={game.home.abbr} />
            </QuietDetails>
          )
        ) : (
          <div className="mt-4 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-x-6">
            <div className="min-w-0">
              <MatchupBars rows={rows} aName={game.away.abbr} bName={game.home.abbr} />
            </div>
            <div className="mt-3 min-w-0 lg:mt-0 lg:self-start lg:border-l lg:border-line lg:pl-6">
              <InjuryNotes game={game} flush />
            </div>
          </div>
        )
      ) : (
        <>
          {state !== "final" && <DataState tone="absent" label="Team ratings are unavailable for this matchup." className="mt-3" />}
          {state !== "final" && <InjuryNotes game={game} />}
        </>
      )}
    </>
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

function SlateError({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div role="alert" className="mt-4 rounded-control border border-line bg-surface p-8 text-center shadow-hairline">
      <DataState tone="error" label={error} />
      <Button size="sm" variant="secondary" className="mt-3" onClick={onRetry}>Try again</Button>
    </div>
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
    <div className="mx-auto w-full max-w-[1120px] px-4 py-6 sm:px-8" style={{ minHeight: "max-content" }}>
      <SlateHeader data={data} loading={loading} gameCount={games.length} />

      {loading && <SlateLoading />}

      {!loading && error && <SlateError error={error} onRetry={() => setAttempt((current) => current + 1)} />}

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
        <div className="mt-4 rounded-control bg-surface p-4 shadow-hairline sm:p-5">
          {dossierWorkspace}
        </div>
      )}

    </div>
  );
}
