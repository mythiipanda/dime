"use client";

import { useEffect, useMemo, useState } from "react";
import { Skeleton } from "@/components/ds/Skeleton";
import { initialTeamParam } from "@/lib/open-in-view";
import { DataState } from "@/components/ds/DataState";
import { StatusPill } from "@/components/ds/StatusPill";
import { Button } from "@/components/ds/Button";
import { MatchupDossierWorkspace } from "./MatchupDossierWorkspace";
import { MatchupGameEvidencePanel } from "./MatchupGameEvidencePanel";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { apiPath, rerunSql } from "@/lib/api";
import { teamColor } from "@/lib/team-colors";
import { BACKEND } from "@/lib/chat";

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
const signed = (v: number) => (v > 0 ? "+" : "") + v.toFixed(1);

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

function hexToHsl(hex: string): [number, number, number] | null {
  const raw = hex.replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(raw)) return null;
  const r = parseInt(raw.slice(0, 2), 16) / 255;
  const g = parseInt(raw.slice(2, 4), 16) / 255;
  const b = parseInt(raw.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (max === r) h = 60 * (((g - b) / d) % 6);
  else if (max === g) h = 60 * ((b - r) / d + 2);
  else h = 60 * ((r - g) / d + 4);
  if (h < 0) h += 360;
  return [h, s, l];
}

function surfaceTeamColor(abbr: string): string | null {
  const color = teamColor(abbr);
  if (!color) return null;
  const hsl = hexToHsl(color);
  if (!hsl) return color;
  const [h, s0, l0] = hsl;
  const l = Math.min(0.62, Math.max(0.45, l0));
  const s = s0 > 0.05 ? Math.min(0.62, Math.max(0.3, s0)) : s0;
  return `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`;
}

function TeamDot({ abbr }: { abbr: string }) {
  const color = surfaceTeamColor(abbr);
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
  const awayColor = surfaceTeamColor(aName) ?? "var(--ink)";
  const homeColor = surfaceTeamColor(bName) ?? "var(--ink)";
  const connectorColor = r.neutral ? "var(--ink-3)" : awayLead ? awayColor : homeLead ? homeColor : "var(--ink-3)";

  const marker = (pos: number, label: string, value: number, lane: "above" | "below", color: string) => {
    return (
      <span
        key={label}
        role="meter"
        aria-label={label}
        aria-valuemin={r.domain[0]}
        aria-valuemax={r.domain[1]}
        aria-valuenow={value}
        className={`absolute size-3 -translate-x-1/2 rounded-full ${lane === "above" ? "top-[3px]" : "bottom-[3px]"}`}
        style={{ left: `${pos}%`, backgroundColor: color, boxShadow: "0 0 0 2px var(--surface)" }}
      />
    );
  };
  const valueTag = (abbr: string, value: string, leader: boolean, side: "left" | "right", color: string) => {
    return (
      <span className={`flex shrink-0 items-baseline gap-1 whitespace-nowrap leading-none tabular-nums ${side === "left" ? "flex-row-reverse" : ""}`}>
        <span className={`text-ui leading-none ${leader ? "font-bold text-ink" : "font-medium text-ink-2"}`}>{value}</span>
        <span className="text-meta font-bold leading-none" style={{ color }}>{abbr}</span>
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
  const awayIsLeft = r.away <= r.home;
  const leftTag = awayIsLeft
    ? valueTag(aName, r.fmt(r.away), awayLead, "left", awayColor)
    : valueTag(bName, r.fmt(r.home), homeLead, "left", homeColor);
  const rightTag = awayIsLeft
    ? valueTag(bName, r.fmt(r.home), homeLead, "right", homeColor)
    : valueTag(aName, r.fmt(r.away), awayLead, "right", awayColor);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-x-3 gap-y-1 border-t border-line py-1.5 sm:grid-cols-[150px_minmax(0,1fr)]">
      <div className="col-start-1 row-start-1 flex min-w-0 items-baseline justify-between gap-2 self-center whitespace-nowrap leading-tight sm:block">
        <span className="truncate text-ui text-ink-2">{r.label}</span>
        <span className={`text-meta font-bold tabular-nums leading-tight sm:mt-0.5 sm:block ${delta >= 0.05 ? "text-ink" : "text-ink-3"}`}>
          {deltaText}
        </span>
      </div>
      <div className="col-start-1 row-start-2 min-w-0 self-center sm:col-start-2 sm:row-start-1">
        <div className="flex items-center gap-2">
          {leftTag}
          <div className="min-w-0 flex-1">
            <div className="relative h-6">
              <span aria-hidden className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-line" />
              {r.signed && (
                <span aria-hidden className="absolute top-1/2 h-2.5 w-px -translate-x-1/2 -translate-y-1/2 bg-ink-3" style={{ left: `${zeroPos}%` }} />
              )}
              {spanWidth > 0.5 && (
                <span
                  aria-hidden
                  className="absolute top-1/2 h-[3px] -translate-y-1/2 rounded-full opacity-35"
                  style={{ left: `${spanLeft}%`, width: `${spanWidth}%`, backgroundColor: connectorColor }}
                />
              )}
              {marker(awayPos, `${aName} ${r.label}`, r.away, "above", awayColor)}
              {marker(homePos, `${bName} ${r.label}`, r.home, "below", homeColor)}
            </div>
            <div aria-hidden className="relative mt-0.5 h-3 text-meta font-medium leading-none tabular-nums text-ink-3">
              <span className="absolute left-0 top-0">{r.fmt(r.domain[0]).replace(/^\+/, "")}</span>
              {r.signed && <span className="absolute top-0 -translate-x-1/2" style={{ left: `${zeroPos}%` }}>0</span>}
              <span className="absolute right-0 top-0">{r.fmt(r.domain[1]).replace(/^\+/, "")}</span>
            </div>
          </div>
          {rightTag}
        </div>
      </div>
    </div>
  );
}

function MatchupBars({ rows, aName, bName }: { rows: StatRow[]; aName: string; bName: string }) {
  const awayColor = surfaceTeamColor(aName) ?? "var(--ink)";
  const homeColor = surfaceTeamColor(bName) ?? "var(--ink)";
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pb-2 text-meta text-ink-3">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-2 rounded-full" style={{ backgroundColor: awayColor }} />
          <span className="font-bold text-ink-2">{aName}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-2 rounded-full" style={{ backgroundColor: homeColor }} />
          <span className="font-bold text-ink-2">{bName}</span>
        </span>
        <span>Higher is better except defensive rating; pace is neutral. Ratings are per 100 possessions; pace is per 48 minutes.</span>
      </div>
      {rows.map((r) => <DumbbellRow key={r.label} r={r} aName={aName} bName={bName} />)}
    </div>
  );
}

function FormStrip({ form, align = "left" }: { form: ("W" | "L")[]; align?: "left" | "right" }) {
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
      <span aria-hidden className="whitespace-nowrap text-meta text-ink-3">last {form.length}</span>
      <span aria-hidden className="flex h-3.5 items-center gap-[3px]">
        {ordered.map((result, index) => (
          <span
            key={index}
            className={`h-2.5 w-[3px] rounded-full ${result === "W" ? "bg-green" : "bg-red/65"}`}
          />
        ))}
      </span>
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

function slateStaleness(dateIso: string): string | null {
  if (!dateIso) return null;
  const slate = new Date(dateIso + "T12:00:00Z").getTime();
  if (Number.isNaN(slate)) return null;
  const days = Math.floor((Date.now() - slate) / 86400000);
  if (days <= 2) return null;
  return `slate data is ${days} days behind today`;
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

function matchupAskPayload(game: MatchupGame, state: "live" | "final" | "upcoming"): { text: string; label: string; context: import("@/lib/view-context").ViewContext } {
  const pair = `${game.away.abbr} @ ${game.home.abbr}`;
  const text = state === "final"
    ? `What decided ${pair}? Break down how the game was won: the decisive statistical story, the turning points, and what the result confirms or challenges about each team.`
    : state === "live"
      ? `What is the live picture in ${pair}? Break down how the game is unfolding: who is controlling the matchup, the statistical story so far, and what to watch down the stretch.`
      : `Who has the edge in ${pair}? Break down the matchup: ratings, form, pace and the injury picture.`;
  const label = state === "final"
    ? "Ask Dime what decided this game"
    : state === "live"
      ? "Ask Dime about the live game"
      : "Ask Dime about this matchup";
  const context: import("@/lib/view-context").ViewContext = {
    kind: "matchup",
    summary: `${pair} · ${game.date}`,
    entities: {
      teams: [game.away.abbr, game.home.abbr],
      away: { abbr: game.away.abbr, name: game.away.name, record: game.away.record, net_rating: game.away.net_rating, off_rating: game.away.off_rating, def_rating: game.away.def_rating, pace: game.away.pace, form: game.away.form, injuries: game.away.injuries },
      home: { abbr: game.home.abbr, name: game.home.name, record: game.home.record, net_rating: game.home.net_rating, off_rating: game.home.off_rating, def_rating: game.home.def_rating, pace: game.home.pace, form: game.home.form, injuries: game.home.injuries },
      date: game.date,
      time: game.time,
      ...(game.away_score != null && game.home_score != null ? { score: { away: game.away_score, home: game.home_score } } : {}),
    },
  };
  return { text, label, context };
}

function MatchupDetail({ game, onAsk }: { game: MatchupGame; onAsk?: (text: string, context?: import("@/lib/view-context").ViewContext) => void }) {
  const rows = statRows(game.away, game.home);
  const state = slateState(game);
  const ask = matchupAskPayload(game, state);
  return (
    <div
      className="rounded-control bg-surface p-4 shadow-hairline sm:p-5"
    >
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-x-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:gap-x-5">
        <div className="order-1 min-w-0">
          <div className="flex items-center gap-2">
            <TeamDot abbr={game.away.abbr} />
            <span className="truncate font-head text-xl font-bold leading-tight tracking-tight text-ink">{game.away.abbr}</span>
          </div>
          <div className="mt-0.5 truncate text-meta text-ink-2">{game.away.name}</div>
          <div className="text-meta tabular-nums text-ink-3">{game.away.record}</div>
          {game.away.form.length > 0 && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <FormStrip form={game.away.form} />
            </div>
          )}
        </div>
        <div className="order-3 col-span-2 mt-2 flex min-w-0 flex-col items-center px-1 text-center sm:order-2 sm:col-span-1 sm:mt-0">
          {game.away_score != null && game.home_score != null ? (
            <>
              <span className="font-head text-3xl tabular-nums leading-none tracking-tight">
                <span className={game.away_score > game.home_score ? "font-bold text-ink" : "font-normal text-ink-3"}>{game.away_score}</span>
                <span className="mx-1.5 text-xl font-normal text-ink-3">–</span>
                <span className={game.home_score > game.away_score ? "font-bold text-ink" : "font-normal text-ink-3"}>{game.home_score}</span>
              </span>
              <span className="mt-1 max-w-40 truncate text-meta tabular-nums text-ink-3">
                {game.time}{game.network ? ` · ${game.network}` : ""}
              </span>
            </>
          ) : (
            <>
              <span className="text-meta text-ink-3">at</span>
              <span className="mt-0.5 max-w-40 truncate text-ui font-bold tabular-nums leading-tight text-ink">
                {game.time}{game.network ? ` · ${game.network}` : ""}
              </span>
            </>
          )}
        </div>
        <div className="order-2 min-w-0 text-right sm:order-3">
          <div className="flex items-center justify-end gap-2">
            <span className="truncate font-head text-xl font-bold leading-tight tracking-tight text-ink">{game.home.abbr}</span>
            <TeamDot abbr={game.home.abbr} />
          </div>
          <div className="mt-0.5 truncate text-meta text-ink-2">{game.home.name}</div>
          <div className="text-meta tabular-nums text-ink-3">{game.home.record}</div>
          {game.home.form.length > 0 && (
            <div className="mt-1.5 flex flex-wrap items-center justify-end gap-1.5">
              <FormStrip form={game.home.form} align="right" />
            </div>
          )}
        </div>
      </div>

      {state === "final" && <MatchupGameEvidencePanel game={game} />}

      {rows.length > 0 ? (
        state === "final" ? (
          <QuietDetails label="Pregame context · season-long ratings" className="mt-4">
            <p className="pb-2 text-meta leading-snug text-ink-3">
              These ratings are not statistics from this game.
            </p>
            <MatchupBars rows={rows} aName={game.away.abbr} bName={game.home.abbr} />
          </QuietDetails>
        ) : (
          <div className="mt-4 border-t border-line pt-3 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-x-6">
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

      {onAsk && (
        <div className="mt-4 flex justify-end border-t border-line pt-3">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => onAsk(ask.text, ask.context)}
          >
            {ask.label}
          </Button>
        </div>
      )}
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

  return (
    <div className="mx-auto w-full max-w-[1120px] px-4 py-6 sm:px-8" style={{ minHeight: "max-content" }}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-meta text-ink-3">
          {data?.season && <span>{data.season}</span>}
          {data?.date && <span>{data?.season ? " · " : ""}Slate date {data.date}</span>}
          {data?.live && data.fetched_at
            ? ` · live as of ${new Date(data.fetched_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })} ET`
            : ""}
          {data?.date && !data?.live && slateStaleness(data.date) && (
            <span className="text-orange"> · {slateStaleness(data.date)}</span>
          )}
        </p>
        <span className="text-meta tabular-nums text-ink-3">
          {loading ? "" : `${games.length} ${games.length === 1 ? "game" : "games"}`}
        </span>
      </div>

      {loading && (
        <div className="mt-4" role="status" aria-label="Loading tonight's slate">
          <div className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[54px] rounded-control" />)}
          </div>
          <Skeleton className="mt-3 h-[420px] min-w-0 rounded-control" />
        </div>
      )}

      {!loading && error && (
        <div role="alert" className="mt-4 rounded-control border border-line bg-surface p-8 text-center shadow-hairline">
          <DataState tone="error" label={error} />
          <Button size="sm" variant="secondary" className="mt-3" onClick={() => setAttempt((current) => current + 1)}>Try again</Button>
        </div>
      )}

      {!loading && !error && games.length === 0 && (
        <div className="mt-4 rounded-control bg-surface p-8 text-center text-ui text-ink-3 shadow-hairline">
          No games on the current slate.
        </div>
      )}

      {!loading && !error && active && (
        <>
          <div className="mt-4">
            {games.length > 1 && (
            <div className="flex min-w-0 flex-wrap gap-1.5" role="group" aria-label="Switch game">
              {games.map((m) => {
                const isActive = m.id === active.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setActiveId(m.id)}
                    className={`flex select-none items-center gap-1.5 rounded-control px-2.5 py-1.5 text-ui transition-[background-color,transform] duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-[0.98] ${
                      isActive
                        ? "bg-accent/10 outline outline-1 outline-accent"
                        : "bg-surface shadow-hairline hover:bg-hover"
                    }`}
                  >
                    <TeamDot abbr={m.away.abbr} />
                    <span className={`font-bold ${isActive ? "text-ink" : "text-ink-2"}`}>{m.away.abbr}</span>
                    <span className="text-meta text-ink-3">@</span>
                    <span className={`font-bold ${isActive ? "text-ink" : "text-ink-2"}`}>{m.home.abbr}</span>
                    <TeamDot abbr={m.home.abbr} />
                    {slateState(m) === "live" && (
                      <span className="ml-0.5 inline-block size-1.5 rounded-full bg-orange" aria-label="live" />
                    )}
                    <span className={`ml-0.5 whitespace-nowrap text-meta tabular-nums ${slateState(m) === "live" ? "font-bold text-orange" : "text-ink-3"}`}>
                      {m.time}
                    </span>
                  </button>
                );
              })}
            </div>
            )}
            <div className="mt-3 min-w-0">
              <MatchupDetail key={active.id} game={active} onAsk={onAsk} />
            </div>
          </div>
        </>
      )}

      {!loading && !error && (
        <div className="mt-6 rounded-control bg-surface p-4 shadow-hairline sm:p-5">
          <MatchupDossierWorkspace
            initialTeamA={workspaceTeamA}
            initialTeamB={workspaceTeamB}
            initialSeason={seasonForGameDate(active?.date)}
            initialMode={active && slateState(active) === "final" ? "postgame" : active && slateState(active) === "live" ? "live" : "prep"}
            selectedGame={active ? { date: active.date, awayAbbr: active.away.abbr, homeAbbr: active.home.abbr, awayScore: active.away_score ?? null, homeScore: active.home_score ?? null } : undefined}
            onAsk={onAsk}
          />
        </div>
      )}

    </div>
  );
}
