"use client";

import { useEffect, useState, type ReactNode, useMemo } from "react";
import { ChevronDown } from "lucide-react";
import { initialTeamParam } from "@/lib/open-in-view";
import { NBA_TEAM_ABBRS } from "@/lib/teams";
import { apiPath } from "@/lib/api";
import { DataState } from "@/components/ds/DataState";
import { Skeleton } from "@/components/ds/Skeleton";
import { Button } from "@/components/ds/Button";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { DataBar, DataBarScale, type DataBarDomain } from "@/components/ds/DataBar";
import { BACKEND } from "@/lib/chat";
import { cn } from "@/lib/utils";
import { humanizeSourceName } from "@/lib/provenance";
import { playerHeadshotUrl, teamColor } from "@/lib/team-colors";
import { playerInitials } from "@/lib/player-initials";

const TEAMS = NBA_TEAM_ABBRS;

const tableHeadCell = "border-b border-line-strong py-2 pr-3 text-left text-meta font-bold text-ink-3 last:pr-0";
const tableHeadNumeric = cn(tableHeadCell, "text-right tabular-nums");
const tableCell = "border-b border-line py-2 pr-3 text-left align-middle text-ui text-ink-2 last:pr-0";
const tableNumeric = cn(tableCell, "text-right tabular-nums text-ink");
const matchupSelectClass = "h-full w-full cursor-pointer appearance-none rounded-full bg-transparent pl-8 pr-7 text-ui font-bold text-ink outline-none transition-colors duration-150 hover:bg-field focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink";

type Section = { source?: string; ok?: boolean; error?: string | null; rows?: unknown; note?: string; as_of?: string };
type PackTeam = {
  abbrev?: string;
  record?: string;
  net_rating?: number | null;
  net_rank?: number | null;
  off_rating?: number | null;
  def_rating?: number | null;
  top_lineups?: { PLUS_MINUS?: number | null; SAMPLE_TIER?: string | null }[];
};
type Dossier = {
  ok: boolean;
  season?: string;
  edge?: string | null;
  pack?: { team?: PackTeam; opponent?: PackTeam };
  team?: { abbrev?: string };
  opponent?: { abbrev?: string; team_id?: number };
  sections?: Record<string, Section>;
  provenance?: {
    origin?: string;
    warehouse_id?: string;
    season?: string;
    sources?: { section?: string; table?: string; as_of?: string; note?: string }[];
  };
  error?: string;
};

type FormGame = { date: string; matchup: string; wl: string; pts: number | null; opp_pts: number | null };
type ShotZone = { zone: string; fga: number; share: number; fg_pct: number };
type LineupRow = { group: string; min: number; plus_minus: number; w: number; l: number; sample: string | null };
type H2HGame = { date: string; matchup: string; wl: string; pts: number | null; opp_pts: number | null };
type RotationPlayer = Record<string, unknown>;

function compactDate(value?: string) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function sourceLabel(name?: string) {
  if (!name) return "source unavailable";
  return humanizeSourceName(name);
}

function compactMatchup(matchup: string, team: string) {
  const prefix = `${team} `;
  return matchup.startsWith(prefix) ? matchup.slice(prefix.length) : matchup;
}

function pct1(v: number) {
  return `${(v * 100).toFixed(1)}%`;
}

function formatSigned(value: number) {
  return `${value >= 0 ? "+" : ""}${value.toFixed(1)}`;
}

function Source({ name, asOf, omitLabel }: { name?: string; asOf?: string; omitLabel?: boolean }) {
  if (!name) return null;
  const datePart = asOf ? `updated ${compactDate(asOf)}` : null;
  const labelPart = omitLabel ? null : sourceLabel(name);
  if (!labelPart && !datePart) return null;
  return (
    <span className="max-w-full text-meta font-bold leading-5 tabular-nums text-ink-2">
      {[labelPart, datePart].filter(Boolean).join(" · ")}
    </span>
  );
}

function SectionShell({ title, source, asOf, error, children, className }: { title: string; source?: string; asOf?: string; error?: string | null; children: ReactNode; className?: string }) {
  const strippedTitle = title.replace(/^[A-Z]{3} /, "").toLowerCase();
  const dupesTitle = source != null && [title.toLowerCase(), strippedTitle].includes(sourceLabel(source).toLowerCase());
  return (
    <section className={cn("min-w-0", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line pb-2">
        <div className="min-w-0">
          <h2 className="font-head text-body font-bold text-ink">{title}</h2>
        </div>
        <Source name={source} asOf={asOf} omitLabel={dupesTitle} />
      </div>
      {error ? (
        <DataState tone="error" label={error} className="mt-4" />
      ) : (
        <div className="mt-4">{children}</div>
      )}
    </section>
  );
}

function DataTable({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className="min-w-0 overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent-ink" role="region" aria-label={label} tabIndex={0}>
      <table className={cn("w-full border-collapse", className)}>{children}</table>
    </div>
  );
}

function sectionError(section: Section | undefined, missing: boolean): string | null {
  if (!missing) return null;
  if (section?.error) return section.error;
  if (section != null && section.rows == null && typeof section.note === "string") return section.note;
  return "not available";
}

const FACTOR_LABELS: Record<string, string> = {
  efg_pct: "eFG%",
  tov_pct: "TOV%",
  oreb_pct: "OREB%",
  ftr: "FTr",
};

function factorValue(key: string, value: number | undefined) {
  if (value == null) return "-";
  return key === "ftr" ? value.toFixed(3) : key in FACTOR_LABELS ? pct1(value) : String(value);
}

function gameRows(games: (FormGame | H2HGame)[], team: string) {
  return games.map((game, index) => (
    <tr key={`${game.date}-${game.matchup}-${index}`}>
      <td className={cn(tableCell, "w-12 whitespace-nowrap text-meta tabular-nums text-ink-3")}>{compactDate(game.date) ?? "-"}</td>
      <td className={cn(tableCell, "min-w-0 text-ink")}>{compactMatchup(game.matchup, team)}</td>
      <td className={cn(tableNumeric, "whitespace-nowrap")}>
        <span className={game.wl === "W" ? "font-bold text-ink" : "text-ink-3"}>{game.wl}</span> {game.pts ?? "-"}-{game.opp_pts ?? "-"}
      </td>
    </tr>
  ));
}

function gamesTable({ games, team, label }: { games: (FormGame | H2HGame)[]; team: string; label: string }) {
  return (
    <DataTable label={label}>
      <thead>
        <tr>
          <th scope="col" className={tableHeadCell}>Date</th>
          <th scope="col" className={tableHeadCell}>Game</th>
          <th scope="col" className={tableHeadNumeric}>Result</th>
        </tr>
      </thead>
      <tbody>{gameRows(games, team)}</tbody>
    </DataTable>
  );
}

function factorsTable(factors: { offense?: Record<string, number>; defense?: Record<string, number> }, team: string, opponent: string) {
  if (!factors.offense || !factors.defense) return null;
  const keys = Array.from(new Set([
    ...Object.keys(FACTOR_LABELS),
    ...Object.keys(factors.offense),
    ...Object.keys(factors.defense),
  ]));
  return (
    <DataTable label="Four factors comparison">
      <thead>
        <tr>
          <th scope="col" className={tableHeadCell}>Factor</th>
          <th scope="col" className={tableHeadNumeric}>
            <span className="inline-flex items-center gap-1.5"><TeamColorDot abbrev={opponent} />{opponent}</span>
          </th>
          <th scope="col" className={tableHeadNumeric}>
            <span className="inline-flex items-center gap-1.5"><TeamColorDot abbrev={team} />{team}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {keys.map((key) => (
          <tr key={key}>
            <th scope="row" className={cn(tableCell, "font-normal text-ink")}>{FACTOR_LABELS[key] ?? key.replaceAll("_", " ")}</th>
            <td className={tableNumeric}>{factorValue(key, factors.offense?.[key])}</td>
            <td className={tableNumeric}>{factorValue(key, factors.defense?.[key])}</td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}

function rotationValue(player: RotationPlayer, keys: string[]) {
  for (const key of keys) {
    const value = player[key];
    if (typeof value === "number") return value;
  }
  return null;
}

type EdgeSide = PackTeam;

function TeamColorDot({ abbrev, className }: { abbrev?: string; className?: string }) {
  const color = teamColor(abbrev);
  if (!color) return null;
  return <span className={cn("pointer-events-none inline-block size-2.5 shrink-0 rounded-full", className)} style={{ backgroundColor: color }} aria-hidden="true" />;
}

function EdgeTeamContext({ a, b }: { a: EdgeSide; b: EdgeSide }) {
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-1">
      {[a, b].map((side) => {
        const off = typeof side.off_rating === "number" ? side.off_rating : null;
        const def = typeof side.def_rating === "number" ? side.def_rating : null;
        return (
          <span key={side.abbrev} className="flex min-w-0 items-baseline gap-2 whitespace-nowrap text-meta tabular-nums text-ink-3">
            <span className="flex items-center gap-1.5 text-ui font-bold text-ink">
              <TeamColorDot abbrev={side.abbrev} />
              {side.abbrev}
            </span>
            <span>
              {side.record}{side.net_rank != null ? ` · net #${side.net_rank}` : ""}{off != null ? ` · ${off.toFixed(1)} off` : ""}{def != null ? ` · ${def.toFixed(1)} def` : ""}
            </span>
          </span>
        );
      })}
    </div>
  );
}

function EdgeGapTrack({ a, b, domain }: { a: EdgeSide; b: EdgeSide; domain: DataBarDomain }) {
  const aNet = Number(a.net_rating);
  const bNet = Number(b.net_rating);
  const [min, max] = domain;
  const span = max - min;
  if (!Number.isFinite(aNet) || !Number.isFinite(bNet) || !(span > 0)) return null;
  const position = (value: number) => Math.min(100, Math.max(0, ((value - min) / span) * 100));
  const entries = [
    { side: a, pos: position(aNet) },
    { side: b, pos: position(bNet) },
  ];
  const lo = Math.min(...entries.map((entry) => entry.pos));
  const hi = Math.max(...entries.map((entry) => entry.pos));
  const leader = aNet >= bNet ? a : b;
  const leaderColor = teamColor(leader.abbrev);
  const leftmost = entries[0].pos <= entries[1].pos ? entries[0] : entries[1];
  return (
    <span className="relative block h-9">
      <span className="absolute inset-x-0 top-1 h-2" aria-hidden="true">
        <span className="absolute inset-0 bg-inset" />
        {hi > lo ? (
          <span
            className="absolute inset-y-0 opacity-60"
            style={{ left: `${lo}%`, width: `${hi - lo}%`, backgroundColor: leaderColor ?? undefined }}
            aria-hidden="true"
          />
        ) : null}
      </span>
      {min < 0 && max > 0 ? (
        <span
          className="absolute top-0 h-4 w-px -translate-x-1/2 bg-line-strong"
          style={{ left: `${position(0)}%` }}
          aria-hidden="true"
        />
      ) : null}
      {entries.map((entry) => {
        const { side, pos } = entry;
        const color = teamColor(side.abbrev);
        const label = (
          <span className="flex items-baseline gap-1.5">
            <TeamColorDot abbrev={side.abbrev} className="self-center" />
            <span className="text-meta font-bold text-ink-3">{side.abbrev} net rating</span>
            <span className="text-ui font-bold text-ink">{formatSigned(Number(side.net_rating))}</span>
          </span>
        );
        return (
          <span key={`${side.abbrev}-marker`}>
            <span
              className="absolute top-2 h-4 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full"
              style={{ left: `${pos}%`, backgroundColor: color ?? undefined }}
              aria-hidden="true"
            />
            <span
              className="absolute top-4 whitespace-nowrap leading-4 tabular-nums"
              style={entry === leftmost ? { right: `calc(${100 - pos}% + 0.375rem)` } : { left: `calc(${pos}% + 0.375rem)` }}
            >
              {label}
            </span>
          </span>
        );
      })}
    </span>
  );
}

const ROTATION_CORE_ROWS = 9;

function RotationTable({ players, teamAbbrev }: { players: RotationPlayer[]; teamAbbrev?: string }) {
  const [expanded, setExpanded] = useState(false);
  const collapsible = players.length > ROTATION_CORE_ROWS + 1;
  const shown = collapsible && !expanded ? players.slice(0, ROTATION_CORE_ROWS) : players;
  const hiddenCount = players.length - shown.length;
  const tint = teamColor(teamAbbrev);
  const maxPts = Math.max(...players.map((player) => rotationValue(player, ["ppg", "PPG"]) ?? 0), 0.01);
  const ppgDomain: DataBarDomain = [0, Math.max(40, Math.ceil(maxPts))];
  return (
    <div className="min-w-0">
      <div className="mb-2 flex items-baseline justify-end gap-2">
        <span className="text-meta tabular-nums text-ink-3">{players.length} players</span>
      </div>
      <DataTable label={`${players.length} player rotation rows`}>
        <thead>
          <tr>
            <th scope="col" className={tableHeadCell}>Player</th>
            <th scope="col" className={tableHeadNumeric}>MPG</th>
            <th scope="col" className={cn(tableHeadNumeric, "w-40 align-top")}>
              PPG
              <DataBarScale domain={ppgDomain} format={(value) => value.toFixed(0)} className="mt-1 w-full" />
            </th>
            <th scope="col" className={tableHeadNumeric}>On/off</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((player, index) => {
            const name = String(player.player ?? player.player_name ?? player.PLAYER ?? "?");
            const mpg = rotationValue(player, ["mpg", "MPG"]);
            const pts = rotationValue(player, ["ppg", "PPG"]);
            const diff = rotationValue(player, ["diff", "DIFF"]);
            const headshot = playerHeadshotUrl(player.PLAYER_ID ?? player.player_id ?? player.playerId);
            return (
              <tr key={`${name}-${index}`}>
                <th scope="row" className={cn(tableCell, "whitespace-nowrap font-normal text-ink")}>
                  <span className="flex items-center gap-2.5">
                    <span
                      className="ds-player-avatar relative overflow-hidden"
                      aria-hidden="true"
                      style={tint ? { backgroundColor: `color-mix(in srgb, ${tint} 22%, transparent)` } : undefined}
                    >
                      <span className="flex size-full items-center justify-center text-[9px] font-bold leading-none tracking-wide text-ink">
                        {playerInitials(name)}
                      </span>
                      {headshot ? <img src={headshot} alt="" loading="lazy" className="absolute inset-0 size-full rounded-full object-cover object-top" onError={(event) => { event.currentTarget.style.display = "none"; }} /> : null}
                    </span>
                    <span>{name}</span>
                  </span>
                </th>
                <td className={tableNumeric}>{mpg == null ? "-" : mpg.toFixed(1)}</td>
                <td className={tableNumeric}>
                  <span className="grid grid-cols-[minmax(3rem,1fr)_3.5ch] items-center gap-2">
                    <DataBar
                      value={pts}
                      domain={ppgDomain}
                      anchor="right"
                      tone="team"
                      team={teamAbbrev}
                      trackClassName="h-2"
                      barClassName="opacity-75"
                      labelPosition="hidden"
                      format={(value) => value.toFixed(0)}
                      className="w-full"
                      ariaLabel={`${name} points per game`}
                    />
                    <span className="text-right font-bold text-ink">{pts == null ? "-" : pts.toFixed(1)}</span>
                  </span>
                </td>
                <td className={cn(tableCell, "text-right tabular-nums", diff != null && diff > 0 ? "text-green" : diff != null && diff < 0 ? "text-red" : "text-ink")}>{diff == null ? "-" : formatSigned(diff)}</td>
              </tr>
            );
          })}
        </tbody>
      </DataTable>
      {collapsible ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-control py-1.5 text-meta font-bold text-ink-3 transition-colors duration-150 hover:bg-field hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink"
        >
          <ChevronDown className={cn("size-3.5 transition-transform duration-150", expanded && "rotate-180")} aria-hidden="true" />
          {expanded ? "Show fewer" : `${hiddenCount} more`}
        </button>
      ) : null}
    </div>
  );
}

function lineupTable(lineups: LineupRow[]) {
  const showSample = lineups.some((lineup) => lineup.sample != null);
  return (
    <>
      <DataTable label="Top lineup combinations">
        <thead>
          <tr>
            <th scope="col" className={tableHeadCell}>Lineup</th>
            <th scope="col" className={tableHeadNumeric}>Min</th>
            <th scope="col" className={tableHeadNumeric}>+/-</th>
            <th scope="col" className={cn(tableHeadNumeric, "hidden sm:table-cell")}>W-L</th>
            {showSample && <th scope="col" className={cn(tableHeadCell, "hidden text-right md:table-cell")}>Sample</th>}
          </tr>
        </thead>
        <tbody>
          {lineups.slice(0, 5).map((lineup, index) => (
            <tr key={`${lineup.group}-${index}`}>
              <th scope="row" className={cn(tableCell, "max-w-0 font-normal leading-5 text-ink")}>{lineup.group}</th>
              <td className={cn(tableNumeric, "whitespace-nowrap")}>{Math.round(lineup.min)}</td>
              <td className={cn(tableCell, "whitespace-nowrap text-right tabular-nums", lineup.plus_minus > 0 ? "text-green" : lineup.plus_minus < 0 ? "text-red" : "text-ink")}>{lineup.plus_minus >= 0 ? "+" : ""}{lineup.plus_minus}</td>
              <td className={cn(tableNumeric, "hidden whitespace-nowrap sm:table-cell")}>{lineup.w}-{lineup.l}</td>
              {showSample && <td className={cn(tableCell, "hidden whitespace-nowrap text-right text-meta text-ink-3 md:table-cell")}>{lineup.sample ?? "-"}</td>}
            </tr>
          ))}
        </tbody>
      </DataTable>
    </>
  );
}

function shotProfile(zones: ShotZone[], opponent?: string) {
  const shareColumns = "grid-cols-[minmax(5rem,8rem)_minmax(0,1fr)_3.25rem] sm:grid-cols-[9rem_minmax(0,1fr)_3.25rem_auto] xl:grid-cols-[9rem_minmax(0,1fr)_3.25rem]";
  return (
    <div className="grid gap-y-3">
      <div className={cn("grid items-end gap-x-3", shareColumns)}>
        <span aria-hidden="true" />
        <DataBarScale
          domain={[0, 1]}
          format={(value) => `${(value * 100).toFixed(0)}%`}
          className="w-full"
        />
        <span className="text-right text-meta font-bold leading-none text-ink-3">Share</span>
        <span className="hidden text-right text-meta font-bold leading-none text-ink-3 sm:block xl:hidden">Volume</span>
      </div>
      {zones.map((zone) => (
        <div key={zone.zone} className={cn("grid items-center gap-x-3", shareColumns)}>
          <span className="min-w-0 truncate text-ui text-ink">{zone.zone}</span>
          <DataBar
            value={zone.share}
            domain={[0, 1]}
            tone="team"
            team={opponent}
            trackClassName="h-2"
            barClassName="opacity-80"
            labelPosition="hidden"
            format={(value) => `${(value * 100).toFixed(0)}%`}
            className="w-full"
            ariaLabel={`${zone.zone} shot-frequency share`}
          />
          <span className="text-right text-ui font-bold tabular-nums text-ink">{pct1(zone.share)}</span>
          <span className="hidden whitespace-nowrap text-right text-meta tabular-nums text-ink-3 sm:block xl:hidden">{zone.fga.toLocaleString()} FGA · {pct1(zone.fg_pct)} FG</span>
        </div>
      ))}
    </div>
  );
}

function injuryList(injuries: Array<Record<string, unknown>>) {
  if (injuries.length === 0) {
    return <p className="text-ui leading-6 text-ink-3">No injuries are listed in the available data.</p>;
  }
  return (
    <div className="divide-y divide-line">
      {injuries.slice(0, 6).map((injury, index) => (
        <div key={`${String(injury.player ?? injury.name ?? index)}-${index}`} className="py-3 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="text-ui font-bold text-ink">{String(injury.player ?? injury.name ?? "Unknown player")}</span>
            <span className="text-meta font-bold tabular-nums text-ink-2">{[typeof injury.status === "string" ? injury.status : null, injury.date ? compactDate(String(injury.date)) : null].filter(Boolean).join(" · ")}</span>
          </div>
          {(typeof injury.injury === "string" || typeof injury.detail === "string") && <p className="mt-1 break-words text-ui leading-6 text-ink-2">{typeof injury.injury === "string" ? injury.injury : String(injury.detail)}</p>}
        </div>
      ))}
    </div>
  );
}

export default function ScoutView({ onAsk }: { onAsk?: (text: string, context?: import("@/lib/view-context").ViewContext) => void }) {
  const [team, setTeam] = useState(() => initialTeamParam() ?? "BOS");
  const [opponent, setOpponent] = useState(() => {
    const seeded = initialTeamParam();
    return seeded === "NYK" ? "BOS" : "NYK";
  });
  const [data, setData] = useState<Dossier | null>(null);
  const [dataTarget, setDataTarget] = useState<{ team: string; opponent: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("team", team);
    window.history.replaceState(null, "", url);
  }, [team]);

  useEffect(() => {
    if (!team || !opponent || team === opponent) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`${BACKEND}${apiPath(`/scout-dossier?team=${encodeURIComponent(team)}&opponent=${encodeURIComponent(opponent)}`)}`)
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.error || "the opponent report could not be loaded");
        return body as Dossier;
      })
      .then((value) => {
        if (cancelled) return;
        if (!value || value.ok === false) {
          setError(value?.error || "the opponent report is unavailable");
        } else {
          setData(value);
          setDataTarget({ team, opponent });
        }
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof TypeError ? "the opponent report could not be loaded" : err instanceof Error ? err.message : "the opponent report is unavailable");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [team, opponent, attempt]);

  function changeTeam(nextTeam: string) {
    setTeam(nextTeam);
    if (nextTeam === opponent) setOpponent(team);
  }

  function changeOpponent(nextOpponent: string) {
    setOpponent(nextOpponent);
    if (nextOpponent === team) setTeam(opponent);
  }

  const sections = data?.sections ?? {};
  const form = sections.recent_form?.rows as { last10_record?: string; games?: FormGame[]; avg_pts?: number; avg_opp_pts?: number } | undefined;
  const factors = sections.four_factors?.rows as { offense?: Record<string, number>; defense?: Record<string, number>; note?: string } | undefined;
  const zones = (sections.shot_profile?.rows as ShotZone[] | undefined) ?? [];
  const lineups = (sections.top_lineups?.rows as LineupRow[] | undefined) ?? [];
  const rotation = sections.rotation?.rows as
    | { players?: RotationPlayer[]; tiers?: { core?: RotationPlayer[]; bench?: RotationPlayer[]; fringe?: RotationPlayer[] } }
    | RotationPlayer[]
    | undefined;
  const injuries = (sections.injuries?.rows as Array<Record<string, unknown>> | undefined) ?? [];
  const h2h = sections.head_to_head?.rows as { record?: string; games?: H2HGame[]; note?: string } | undefined;

  const rotationPlayers: RotationPlayer[] = Array.isArray(rotation)
    ? rotation
    : rotation?.tiers
      ? [...(rotation.tiers.core ?? []), ...(rotation.tiers.bench ?? []), ...(rotation.tiers.fringe ?? [])]
      : (rotation?.players ?? []);


  const edgeTeams = useMemo(() => {
    const a = data?.pack?.team;
    const b = data?.pack?.opponent;
    if (!a?.abbrev || !b?.abbrev || a.net_rating == null || b.net_rating == null) return null;
    const thin = [a, b]
      .filter((side) => (side.top_lineups ?? [])[0]?.SAMPLE_TIER === "medium")
      .map((side) => side.abbrev ?? "");
    return {
      a: { ...a },
      b: { ...b },
      thin,
    };
  }, [data]);
  let edgeDomain: DataBarDomain = [-10, 10];
  if (edgeTeams) {
    const lo = Math.min(Number(edgeTeams.a.net_rating), Number(edgeTeams.b.net_rating));
    const hi = Math.max(Number(edgeTeams.a.net_rating), Number(edgeTeams.b.net_rating));
    const pad = Math.max(1, (hi - lo) * 0.5);
    let min = Math.floor(lo - pad);
    let max = Math.ceil(hi + pad);
    if (max - min < 4) {
      const mid = (min + max) / 2;
      min = Math.floor(mid - 2);
      max = min + 4;
    }
    if ((max - min) % 2 !== 0) max += 1;
    if (min >= 0) min = -Math.max(1, Math.ceil(max / 4));
    else if (max <= 0) max = Math.max(1, Math.ceil(-min / 4));
    edgeDomain = [min, max];
  }
  const shownTeam = dataTarget?.team ?? team;
  const shownOpponent = dataTarget?.opponent ?? opponent;
  const statusMessage = loading && data && team !== opponent
    ? <span role="status" className="text-ink-3">Updating to {team} vs {opponent}…</span>
    : !loading && error && data && team !== opponent
      ? <span role="alert" className="text-red">{error}. Showing the last completed dossier; no sample data is substituted. <button type="button" className="ml-2 font-bold underline" onClick={() => setAttempt((current) => current + 1)}>Try again</button></span>
      : null;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <h1 className="font-head text-[19px] font-semibold tracking-[-0.015em] text-ink">Opponent prep · {shownOpponent}</h1>
          {onAsk && data && (
            <button
              type="button"
              className="mt-1 text-meta font-bold text-ink-3 underline decoration-line-strong underline-offset-4 transition-colors duration-150 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink"
              onClick={() => onAsk(
                `Prep me for ${shownTeam} vs ${shownOpponent}: where is ${shownOpponent} dangerous, where are they vulnerable, and what should ${shownTeam}'s game plan attack?`,
                {
                  kind: "scout_dossier",
                  summary: `${shownTeam} vs ${shownOpponent} opponent prep`,
                  entities: {
                    team: shownTeam,
                    opponent: shownOpponent,
                    ...(form?.last10_record ? { opponent_last10: form.last10_record } : {}),
                    ...(h2h?.record ? { head_to_head: h2h.record } : {}),
                    injuries: injuries.slice(0, 8),
                    top_lineups: lineups.slice(0, 3),
                  },
                },
              )}
            >
              Ask about this matchup
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          <div className="grid grid-cols-2 gap-y-1 text-meta font-bold text-ink-3">
            <label htmlFor="scout-team">Our team</label>
            <label htmlFor="scout-opponent">Opponent</label>
            <div className="col-span-2 flex h-12 w-64 rounded-full border border-[color:var(--control-edge)] bg-surface transition-colors duration-150 hover:border-ink-3 sm:h-10">
              <span className="relative flex-1">
                <TeamColorDot abbrev={team} className="absolute left-3.5 top-1/2 -translate-y-1/2" />
                <select id="scout-team" value={team} onChange={(event) => changeTeam(event.target.value)} className={matchupSelectClass}>
                  {TEAMS.map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden="true" />
              </span>
              <span className="w-px bg-line" aria-hidden="true" />
              <span className="relative flex-1">
                <TeamColorDot abbrev={opponent} className="absolute left-3.5 top-1/2 -translate-y-1/2" />
                <select id="scout-opponent" value={opponent} onChange={(event) => changeOpponent(event.target.value)} className={matchupSelectClass}>
                  {TEAMS.map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden="true" />
              </span>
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
          <Button size="sm" variant="secondary" className="mt-4" onClick={() => setAttempt((current) => current + 1)}>Try again</Button>
        </div>
      )}

      {data && team !== opponent && (
        <div key={`${shownTeam}-${shownOpponent}`}>
          {data.edge && (
            <section className="mt-4">
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <h2 className="font-head text-body font-bold text-ink">Edge</h2>
                {edgeTeams ? (
                  <span className="flex items-baseline gap-2 tabular-nums">
                    {Number(edgeTeams.a.net_rating) === Number(edgeTeams.b.net_rating) ? null : <TeamColorDot abbrev={Number(edgeTeams.a.net_rating) >= Number(edgeTeams.b.net_rating) ? edgeTeams.a.abbrev : edgeTeams.b.abbrev} className="self-center" />}
                    <span className="text-meta font-bold text-ink-3">{Number(edgeTeams.a.net_rating) === Number(edgeTeams.b.net_rating) ? "Net-rating edge" : `${Number(edgeTeams.a.net_rating) >= Number(edgeTeams.b.net_rating) ? edgeTeams.a.abbrev : edgeTeams.b.abbrev} net-rating edge`}</span>
                    <span className="font-head text-title font-bold leading-none tracking-tight text-ink">{formatSigned(Math.abs(Number(edgeTeams.a.net_rating) - Number(edgeTeams.b.net_rating)))}</span>
                  </span>
                ) : null}
              {data.provenance ? (
                <QuietDetails className="text-meta font-bold text-ink-2 underline decoration-line-strong underline-offset-4" label={<>Inspect exact sources</>}>
                  <dl className="grid grid-cols-[140px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-meta leading-5">
                    {data.provenance.warehouse_id ? <><dt className="text-ink-3">Warehouse reference</dt><dd className="break-all text-ink-2">{data.provenance.warehouse_id}</dd></> : null}
                    {(data.provenance.sources ?? []).map((source, index) => <div key={`${source.section}-${source.table}-${index}`} className="contents">
                      <dt className="text-ink-3">{source.section || `Source ${index + 1}`}</dt>
                      <dd className="break-all text-ink-2">{source.table || "Not recorded"}{source.as_of ? ` · ${source.as_of}` : ""}{source.note ? ` · ${source.note}` : ""}</dd>
                    </div>)}
                  </dl>
                </QuietDetails>
              ) : null}
              </div>
              {edgeTeams ? (
                <div className="mt-3 border-y border-line py-3">
                  <div className="grid gap-2">
                    <div className="min-w-0">
                      <EdgeGapTrack a={edgeTeams.a} b={edgeTeams.b} domain={edgeDomain} />
                      <DataBarScale
                        domain={edgeDomain}
                        signed
                        unit="per 100"
                        format={(value) => value === 0 ? "0 · league avg" : `${value > 0 ? "+" : ""}${Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1)}`}
                        className="w-full"
                      />
                    </div>
                    <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
                      <EdgeTeamContext a={edgeTeams.a} b={edgeTeams.b} />
                      {edgeTeams.thin.length > 0 ? (
                        <span className="text-meta tabular-nums text-ink-3">Lineup sample: {edgeTeams.thin.join(" and ")} 50–100 min</span>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : (
                <p className="mt-4 max-w-4xl font-head text-xl leading-7 font-bold tracking-tight text-ink">{data.edge}</p>
              )}
            </section>
          )}

          <div className="mt-8 grid items-start gap-x-8 gap-y-8 xl:grid-cols-12">
            <SectionShell className="xl:col-span-7 xl:border-r xl:border-line xl:pr-8" title={`${shownOpponent} rotation shape`} source={sections.rotation?.source} error={sectionError(sections.rotation, rotationPlayers.length === 0)}>
              <RotationTable key={shownOpponent} players={rotationPlayers} teamAbbrev={shownOpponent} />
            </SectionShell>

            <div className="grid items-start gap-y-8 xl:col-span-5">
              <SectionShell title="Injury report" source={sections.injuries?.source} asOf={sections.injuries?.as_of} error={sectionError(sections.injuries, sections.injuries?.rows == null)}>
                {injuryList(injuries)}
              </SectionShell>

              <SectionShell title="Four factors" source={sections.four_factors?.source} asOf={sections.four_factors?.as_of} error={sectionError(sections.four_factors, !factors)}>
                {factors ? factorsTable(factors, shownTeam, shownOpponent) : null}
              </SectionShell>

              <SectionShell title={`${shownOpponent} shot profile`} source={sections.shot_profile?.source} asOf={sections.shot_profile?.as_of} error={sectionError(sections.shot_profile, zones.length === 0)}>
                {shotProfile(zones, shownOpponent)}
              </SectionShell>
            </div>

            <SectionShell className="xl:col-span-12" title="Top lineups" source={sections.top_lineups?.source} asOf={sections.top_lineups?.as_of} error={sectionError(sections.top_lineups, lineups.length === 0)}>
              {lineupTable(lineups)}
            </SectionShell>

            <SectionShell className="xl:col-span-6" title={`${shownOpponent} recent form`} source={sections.recent_form?.source} asOf={sections.recent_form?.as_of} error={sectionError(sections.recent_form, !form)}>
              {form && (
                <>
                  <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="text-body font-bold text-ink">Last 10: {form.last10_record ?? "-"}</span>
                    {form.avg_pts != null && <span className="text-ui tabular-nums text-ink-3">{form.avg_pts} for / {form.avg_opp_pts} against</span>}
                  </div>
                  {gamesTable({ games: form.games ?? [], team: shownOpponent, label: `${shownOpponent} recent games` })}
                </>
              )}
            </SectionShell>

            <SectionShell className="xl:col-span-6" title="Season series" source={sections.head_to_head?.source} asOf={sections.head_to_head?.as_of} error={sectionError(sections.head_to_head, !h2h)}>
              {h2h && (
                <>
                  <div className="mb-3 text-body font-bold text-ink">{shownOpponent} {h2h.record ?? "-"} against {shownTeam}</div>
                  {gamesTable({ games: h2h.games ?? [], team: shownOpponent, label: `${shownOpponent} season series against ${shownTeam}` })}
                </>
              )}
            </SectionShell>
          </div>
        </div>
      )}
    </div>
  );
}
