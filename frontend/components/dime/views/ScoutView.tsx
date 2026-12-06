"use client";

import { useEffect, useState, type ReactNode, useMemo } from "react";
import { initialTeamParam } from "@/lib/open-in-view";
import { apiPath } from "@/lib/api";
import { DataState } from "@/components/ds/DataState";
import { Skeleton } from "@/components/ds/Skeleton";
import { Button } from "@/components/ds/Button";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { BACKEND } from "@/lib/chat";
import { cn } from "@/lib/utils";
import { humanizeSourceName } from "@/lib/provenance";

const TEAMS = [
  "ATL", "BOS", "BKN", "CHA", "CHI", "CLE", "DAL", "DEN", "DET", "GSW",
  "HOU", "IND", "LAC", "LAL", "MEM", "MIA", "MIL", "MIN", "NOP", "NYK",
  "OKC", "ORL", "PHI", "PHX", "POR", "SAC", "SAS", "TOR", "UTA", "WAS",
];

const tableHeadCell = "border-b border-line-strong py-2 pr-3 text-left text-meta font-bold text-ink-3 last:pr-0";
const tableHeadNumeric = cn(tableHeadCell, "text-right tabular-nums");
const tableCell = "border-b border-line py-2 pr-3 text-left align-middle text-ui text-ink-2 last:pr-0";
const tableNumeric = cn(tableCell, "text-right tabular-nums text-ink");
const selectClass = "h-12 w-24 rounded-lg border border-[color:var(--control-edge)] bg-surface px-3 text-ui text-ink outline-none transition-colors duration-150 hover:border-ink-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink sm:h-10";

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

function Source({ name, asOf }: { name?: string; asOf?: string }) {
  if (!name) return null;
  return (
    <span className="max-w-full text-meta leading-5 text-ink-3">
      {sourceLabel(name)}{asOf ? ` · updated ${compactDate(asOf)}` : ""}
    </span>
  );
}

function SectionShell({ title, source, asOf, error, note, children, className }: { title: string; source?: string; asOf?: string; error?: string | null; note?: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn("min-w-0", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h2 className="font-head text-body font-bold text-ink">{title}</h2>
          {note && <p className="mt-1 max-w-[58ch] text-meta leading-5 text-ink-3">{note}</p>}
        </div>
        <Source name={source} asOf={asOf} />
      </div>
      {error ? (
        <DataState tone="error" label={error} detail="This section is unavailable; no substitute data is shown." className="mt-4" />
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

function factorsTable(factors: { offense?: Record<string, number>; defense?: Record<string, number> }) {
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
          <th scope="col" className={tableHeadNumeric}>They have it</th>
          <th scope="col" className={tableHeadNumeric}>You have it</th>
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

function rotationTable(players: RotationPlayer[]) {
  return (
    <DataTable label={`${players.length} player rotation rows`}>
      <thead>
        <tr>
          <th scope="col" className={tableHeadCell}>Player</th>
          <th scope="col" className={tableHeadNumeric}>MPG</th>
          <th scope="col" className={tableHeadNumeric}>PPG</th>
          <th scope="col" className={tableHeadNumeric}>On/off</th>
        </tr>
      </thead>
      <tbody>
        {players.slice(0, 10).map((player, index) => {
          const name = String(player.player ?? player.player_name ?? player.PLAYER ?? "?");
          const mpg = rotationValue(player, ["mpg", "MPG"]);
          const pts = rotationValue(player, ["ppg", "PPG"]);
          const diff = rotationValue(player, ["diff", "DIFF"]);
          return (
            <tr key={`${name}-${index}`}>
              <th scope="row" className={cn(tableCell, "whitespace-nowrap font-normal text-ink")}>{name}</th>
              <td className={tableNumeric}>{mpg == null ? "-" : mpg.toFixed(1)}</td>
              <td className={tableNumeric}>{pts == null ? "-" : pts.toFixed(1)}</td>
              <td className={tableNumeric}>{diff == null ? "-" : formatSigned(diff)}</td>
            </tr>
          );
        })}
      </tbody>
    </DataTable>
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
              <td className={cn(tableNumeric, "whitespace-nowrap")}>{lineup.plus_minus >= 0 ? "+" : ""}{lineup.plus_minus}</td>
              <td className={cn(tableNumeric, "hidden whitespace-nowrap sm:table-cell")}>{lineup.w}-{lineup.l}</td>
              {showSample && <td className={cn(tableCell, "hidden whitespace-nowrap text-right text-meta text-ink-3 md:table-cell")}>{lineup.sample ?? "-"}</td>}
            </tr>
          ))}
        </tbody>
      </DataTable>
      <p className="mt-3 text-meta leading-5 text-ink-3">Minutes are the season base. Treat units under 50 minutes as volatile.</p>
    </>
  );
}

function shotProfile(zones: ShotZone[]) {
  const maxShare = Math.max(...zones.map((zone) => zone.share), 0.01);
  return (
    <>
      <div className="space-y-3">
        {zones.map((zone) => (
          <div key={zone.zone}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="min-w-0 text-ui font-bold text-ink">{zone.zone}</span>
              <span className="text-meta tabular-nums text-ink-3">{zone.fga.toLocaleString()} FGA · {pct1(zone.fg_pct)} FG</span>
            </div>
            <div className="mt-1.5 grid grid-cols-[3rem_minmax(0,1fr)] items-center gap-2">
              <span className="text-meta tabular-nums text-ink">{pct1(zone.share)}</span>
              <div className="h-1 overflow-hidden rounded-sm bg-field" aria-hidden>
                <div className="h-full rounded-sm bg-ink" style={{ width: `${Math.max(3, (zone.share / maxShare) * 100)}%` }} />
              </div>
            </div>
          </div>
        ))}
      </div>
      <p className="mt-3 text-meta leading-5 text-ink-3">Share is shot-volume share. FG% is makes divided by attempts inside that zone.</p>
    </>
  );
}

function injuryList(injuries: Array<Record<string, unknown>>) {
  if (injuries.length === 0) {
    return <p className="text-ui leading-6 text-ink-3">No injuries are listed in this warehouse slice. That is not confirmation of full availability.</p>;
  }
  return (
    <div className="divide-y divide-line">
      {injuries.slice(0, 6).map((injury, index) => (
        <div key={`${String(injury.player ?? injury.name ?? index)}-${index}`} className="py-3 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="text-ui font-bold text-ink">{String(injury.player ?? injury.name ?? "Unknown player")}</span>
            <span className="text-meta tabular-nums text-ink-3">{[typeof injury.status === "string" ? injury.status : null, injury.date ? compactDate(String(injury.date)) : null].filter(Boolean).join(" · ")}</span>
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
        if (!response.ok) throw new Error(body?.error || `dossier request failed (${response.status})`);
        return body as Dossier;
      })
      .then((value) => {
        if (cancelled) return;
        if (!value || value.ok === false) {
          setError(value?.error || "dossier unavailable");
        } else {
          setData(value);
          setDataTarget({ team, opponent });
        }
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "dossier unavailable");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [team, opponent, attempt]);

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

  const freshness = data?.provenance?.sources?.map((source) => source.as_of).filter((value): value is string => Boolean(value)).sort().at(-1);

  const edgeTeams = useMemo(() => {
    const a = data?.pack?.team;
    const b = data?.pack?.opponent;
    if (!a?.abbrev || !b?.abbrev || a.net_rating == null || b.net_rating == null) return null;
    const topPm = (side: NonNullable<typeof a>) => {
      const value = (side.top_lineups ?? [])[0]?.PLUS_MINUS;
      return typeof value === "number" ? value : null;
    };
    const thin = [a, b]
      .filter((side) => (side.top_lineups ?? [])[0]?.SAMPLE_TIER === "medium")
      .map((side) => side.abbrev ?? "");
    return {
      a: { ...a, top_pm: topPm(a) },
      b: { ...b, top_pm: topPm(b) },
      thin,
    };
  }, [data]);
  const edgeGap = edgeTeams ? Number(edgeTeams.a.net_rating) - Number(edgeTeams.b.net_rating) : null;
  const injuryNote = sections.injuries?.note;
  const shownTeam = dataTarget?.team ?? team;
  const shownOpponent = dataTarget?.opponent ?? opponent;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <h1 className="font-head text-[19px] font-semibold tracking-[-0.015em] text-ink">{shownOpponent} opponent prep</h1>
          <p className="mt-2 max-w-2xl text-ui leading-6 text-ink-2">For {shownTeam}{data?.season ? ` · ${data.season}` : ""}{freshness ? ` · sources updated ${compactDate(freshness)}` : ""}</p>
        </div>
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          {onAsk && data && (
            <Button
              size="sm"
              variant="secondary"
              className="h-12 sm:h-10"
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
            </Button>
          )}
          <div className="flex items-end gap-2">
            <label className="grid gap-1 text-meta font-bold text-ink-3" htmlFor="scout-team">
              Our team
              <select id="scout-team" value={team} onChange={(event) => setTeam(event.target.value)} className={selectClass}>
                {TEAMS.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <span className="pb-2.5 text-ui text-ink-3">vs</span>
            <label className="grid gap-1 text-meta font-bold text-ink-3" htmlFor="scout-opponent">
              Opponent
              <select id="scout-opponent" value={opponent} onChange={(event) => setOpponent(event.target.value)} className={selectClass}>
                {TEAMS.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
          </div>
        </div>
      </header>

      {team === opponent && (
        <div className="mt-8 border-y border-line py-10 text-center text-ui text-ink-3">
          Pick two different teams to build the dossier.
        </div>
      )}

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

      <div aria-live="polite" className="mt-3 min-h-5 text-meta">
        {loading && data && team !== opponent && <span role="status" className="text-ink-3">Updating to {team} vs {opponent}…</span>}
        {!loading && error && data && team !== opponent && <span role="alert" className="text-red">{error}. Showing the last completed dossier; no sample data is substituted. <button type="button" className="ml-2 font-bold underline" onClick={() => setAttempt((current) => current + 1)}>Try again</button></span>}
      </div>

      {!loading && error && !data && team !== opponent && (
        <div role="alert" className="mt-8 border-y border-line py-10 text-center">
          <DataState tone="error" label={error} detail="No substitute data is shown." />
          <Button size="sm" variant="secondary" className="mt-4" onClick={() => setAttempt((current) => current + 1)}>Try again</Button>
        </div>
      )}

      {data && team !== opponent && (
        <div key={`${shownTeam}-${shownOpponent}`}>
          {data.edge && (
            <section className="mt-8 border-y border-line py-6 sm:py-8">
              <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                <h2 className="font-head text-body font-bold text-ink">Edge</h2>
                <p className="text-meta leading-5 text-ink-3">
                  {data.season ? `Season ${data.season}` : "Season unavailable"}{data.provenance?.warehouse_id ? ` · ${humanizeSourceName(data.provenance.warehouse_id)}` : ""}{freshness ? ` · sources updated ${compactDate(freshness)}` : ""}
                </p>
              </div>
              {data.provenance ? (
                <QuietDetails className="mt-2 text-meta text-ink-3" label={<>Inspect exact sources</>}>
                  <dl className="grid grid-cols-[140px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-meta leading-5">
                    {data.provenance.warehouse_id ? <><dt className="text-ink-3">Warehouse reference</dt><dd className="break-all text-ink-2">{data.provenance.warehouse_id}</dd></> : null}
                    {(data.provenance.sources ?? []).map((source, index) => <div key={`${source.section}-${source.table}-${index}`} className="contents">
                      <dt className="text-ink-3">{source.section || `Source ${index + 1}`}</dt>
                      <dd className="break-all text-ink-2">{source.table || "Not recorded"}{source.as_of ? ` · ${source.as_of}` : ""}{source.note ? ` · ${source.note}` : ""}</dd>
                    </div>)}
                  </dl>
                </QuietDetails>
              ) : null}
              {edgeTeams ? (
                <div className="mt-5">
                  <div className="grid gap-y-6 sm:grid-cols-[1fr_auto_1fr] sm:gap-x-8">
                    {[
                      { side: edgeTeams.a, align: "sm:text-left" },
                      { side: edgeTeams.b, align: "sm:text-right" },
                    ].map(({ side, align }, index) => (
                      <div key={side.abbrev ?? index} className={`${align} ${index === 1 ? "sm:col-start-3 sm:row-start-1" : ""}`}>
                        <p className="text-ui font-bold text-ink">{side.abbrev} <span className="ml-1 tabular-nums font-normal text-ink-3">{side.record}</span></p>
                        <p className="mt-2 font-head text-2xl font-bold tracking-tight tabular-nums text-ink">
                          {side.net_rating != null ? `${side.net_rating >= 0 ? "+" : ""}${Number(side.net_rating).toFixed(1)}` : "—"}
                          <span className="ml-2 text-ui font-normal text-ink-3">net rating{side.net_rank != null ? ` · #${side.net_rank}` : ""}</span>
                        </p>
                      </div>
                    ))}
                    <div className="hidden flex-col items-center justify-center self-start pt-1 sm:flex sm:col-start-2 sm:row-start-1">
                      <span className="text-meta font-bold text-ink-3">vs</span>
                      {edgeGap != null && edgeGap !== 0 ? (
                        <span className="mt-1 whitespace-nowrap text-center">
                          <span className="block font-head text-xl font-bold tracking-tight tabular-nums text-ink">{edgeGap >= 0 ? "+" : ""}{edgeGap.toFixed(1)}</span>
                          <span className="block text-meta text-ink-3">{edgeGap > 0 ? edgeTeams.a.abbrev : edgeTeams.b.abbrev} edge</span>
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="mt-5 flex flex-wrap gap-x-8 gap-y-2 border-t border-line/70 pt-4">
                    {edgeGap != null && edgeGap !== 0 && (
                      <p className="text-ui text-ink sm:hidden">
                        <span className="font-bold tabular-nums">{edgeGap >= 0 ? "+" : ""}{edgeGap.toFixed(1)}</span>
                        <span className="ml-1.5 text-meta text-ink-3">net-rating gap, {edgeGap > 0 ? edgeTeams.a.abbrev : edgeTeams.b.abbrev}</span>
                      </p>
                    )}
                    {edgeTeams.a.top_pm != null && edgeTeams.b.top_pm != null && (
                      <p className="text-ui text-ink">
                        <span className="font-bold tabular-nums">{edgeTeams.a.top_pm >= 0 ? "+" : ""}{edgeTeams.a.top_pm} vs {edgeTeams.b.top_pm >= 0 ? "+" : ""}{edgeTeams.b.top_pm}</span>
                        <span className="ml-1.5 text-meta text-ink-3">top-unit season plus-minus</span>
                      </p>
                    )}
                    {edgeTeams.thin.length > 0 && (
                      <p className="text-meta text-ink-3">{edgeTeams.thin.join(" and ")} top unit has only 50–100 minutes together.</p>
                    )}
                  </div>
                </div>
              ) : (
                <p className="mt-4 max-w-4xl font-head text-xl leading-7 font-bold tracking-tight text-ink">{data.edge}</p>
              )}
            </section>
          )}

          <div className="mt-10 grid items-start gap-x-8 gap-y-10 xl:grid-cols-12">
            <SectionShell className="xl:col-span-7" title={`${shownOpponent} rotation shape`} source={sections.rotation?.source} error={sectionError(sections.rotation, rotationPlayers.length === 0)}>
              {rotationTable(rotationPlayers)}
            </SectionShell>

            <SectionShell className="xl:col-span-5" title="Injury report" source={sections.injuries?.source} asOf={sections.injuries?.as_of} error={sectionError(sections.injuries, sections.injuries?.rows == null)} note={injuryNote}>
              {injuryList(injuries)}
            </SectionShell>

            <SectionShell className="xl:col-span-12" title="Top lineups" source={sections.top_lineups?.source} asOf={sections.top_lineups?.as_of} error={sectionError(sections.top_lineups, lineups.length === 0)}>
              {lineupTable(lineups)}
            </SectionShell>

            <SectionShell className="xl:col-span-5" title="Four factors" source={sections.four_factors?.source} asOf={sections.four_factors?.as_of} error={sectionError(sections.four_factors, !factors)} note={factors?.note}>
              {factors ? factorsTable(factors) : null}
            </SectionShell>

            <SectionShell className="xl:col-span-7" title={`${shownOpponent} shot profile`} source={sections.shot_profile?.source} asOf={sections.shot_profile?.as_of} error={sectionError(sections.shot_profile, zones.length === 0)}>
              {shotProfile(zones)}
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

            <SectionShell className="xl:col-span-6" title="Season series" source={sections.head_to_head?.source} asOf={sections.head_to_head?.as_of} error={sectionError(sections.head_to_head, !h2h)} note={h2h?.note}>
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
