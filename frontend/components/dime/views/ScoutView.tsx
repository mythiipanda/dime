"use client";

import { useEffect, useState } from "react";
import { initialTeamParam } from "@/lib/open-in-view";
import { apiPath } from "@/lib/api";
import { DataState } from "@/components/ds/DataState";
import { Skeleton } from "@/components/ds/Skeleton";
import { Button } from "@/components/ds/Button";
import { BACKEND } from "@/lib/chat";

const TEAMS = [
  "ATL", "BOS", "BKN", "CHA", "CHI", "CLE", "DAL", "DEN", "DET", "GSW",
  "HOU", "IND", "LAC", "LAL", "MEM", "MIA", "MIL", "MIN", "NOP", "NYK",
  "OKC", "ORL", "PHI", "PHX", "POR", "SAC", "SAS", "TOR", "UTA", "WAS",
];

const SOURCE_LABELS: Record<string, string> = {
  silver_team_games: "team game logs",
  silver_shots: "shot events",
  silver_lineups: "lineup data",
  silver_player_season: "season player stats",
  silver_injury_entries: "structured injury entries",
  silver_injuries: "ESPN injury report",
};

type Section = { source?: string; ok?: boolean; error?: string | null; rows?: unknown; note?: string; as_of?: string };
type Dossier = {
  ok: boolean;
  season?: string;
  edge?: string | null;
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
  return SOURCE_LABELS[name] ?? name.replaceAll("_", " ");
}

function Source({ name, asOf }: { name?: string; asOf?: string }) {
  if (!name) return null;
  return (
    <span className="text-right text-[11px] leading-4 text-ink-3">
      {sourceLabel(name)}
      {asOf && <span className="block">fetched {compactDate(asOf)}</span>}
    </span>
  );
}

function SectionShell({ title, source, asOf, error, note, children }: { title: string; source?: string; asOf?: string; error?: string | null; note?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-[10px] bg-surface p-4 shadow-hairline sm:p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-[13px] font-medium text-ink">{title}</h3>
          {note && <p className="mt-1 max-w-[56ch] text-[11.5px] leading-relaxed text-ink-3">{note}</p>}
        </div>
        <Source name={source} asOf={asOf} />
      </div>
      {error ? (
        <DataState tone="error" label={error} detail="This section is unavailable; no substitute data is shown." className="mt-3" />
      ) : (
        <div className="mt-4">{children}</div>
      )}
    </section>
  );
}

function sectionError(section: Section | undefined, missing: boolean): string | null {
  if (!missing) return null;
  if (section?.error) return section.error;
  if (section != null && section.rows == null && typeof section.note === "string") return section.note;
  return "not available";
}

function pct1(v: number) {
  return `${(v * 100).toFixed(1)}%`;
}

const FACTOR_LABELS: Record<string, string> = {
  efg_pct: "eFG%",
  tov_pct: "TOV%",
  oreb_pct: "OREB%",
  ftr: "FTr",
};

function gameLine(game: FormGame | H2HGame, index: number) {
  return (
    <div key={`${game.date}-${game.matchup}-${index}`} className="grid grid-cols-[52px_minmax(0,1fr)_auto] items-baseline gap-3 py-1.5 text-[12.5px]">
      <span className="font-mono text-[11px] tabular-nums text-ink-3">{compactDate(game.date) ?? "-"}</span>
      <span className="min-w-0 truncate text-ink-2">{game.matchup}</span>
      <span className="font-mono tabular-nums text-ink-3">
        <span className={game.wl === "W" ? "text-ink" : ""}>{game.wl}</span> {game.pts ?? "-"}-{game.opp_pts ?? "-"}
      </span>
    </div>
  );
}

function factorRows(rows: Record<string, number>, side: "offense" | "defense") {
  return (
    <div>
      <div className="text-[11.5px] font-medium text-ink-2">{side === "offense" ? "When they have it" : "When you have it"}</div>
      <div className="mt-2 space-y-2">
        {Object.entries(rows).map(([key, value]) => (
          <div key={key} className="flex items-baseline justify-between gap-3 text-[12.5px]">
            <span className="text-ink-2">{FACTOR_LABELS[key] ?? key.replaceAll("_", " ")}</span>
            <span className="font-mono tabular-nums text-ink">{key === "ftr" ? value.toFixed(3) : key in FACTOR_LABELS ? pct1(value) : value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function rotationValue(player: RotationPlayer, keys: string[]) {
  for (const key of keys) {
    const value = player[key];
    if (typeof value === "number") return value;
  }
  return null;
}

function rotationRows(players: RotationPlayer[]) {
  return (
    <div className="divide-y divide-line">
      {players.slice(0, 10).map((player, index) => {
        const name = String(player.player ?? player.player_name ?? player.PLAYER ?? "?");
        const mpg = rotationValue(player, ["mpg", "MPG"]);
        const pts = rotationValue(player, ["ppg", "PPG"]);
        const diff = rotationValue(player, ["diff", "DIFF"]);
        return (
          <div key={`${name}-${index}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 py-1.5 text-[12.5px]">
            <span className="min-w-0 truncate text-ink-2">{name}</span>
            <span className="font-mono tabular-nums text-ink-3">
              {mpg != null ? `${mpg.toFixed(1)} mpg` : ""}{pts != null ? ` · ${pts.toFixed(1)} ppg` : ""}{diff != null ? ` · ${diff >= 0 ? "+" : ""}${diff.toFixed(1)} on/off` : ""}
            </span>
          </div>
        );
      })}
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
  const injuryNote = sections.injuries?.note;
  const shownTeam = dataTarget?.team ?? team;
  const shownOpponent = dataTarget?.opponent ?? opponent;

  return (
    <div className="mx-auto w-full max-w-[1120px] px-4 py-6 sm:px-8">
      <div className="flex flex-wrap items-center gap-2">
        <div>
          <h1 className="text-[15px] font-medium text-ink">{shownOpponent} opponent prep</h1>
          <p className="mt-0.5 text-[12px] text-ink-3">Scouted for {shownTeam}{data?.season ? ` · ${data.season}` : ""}{freshness ? ` · latest source fetch ${compactDate(freshness)}` : ""}</p>
        </div>
        {onAsk && data && (
          <Button
            size="sm"
            variant="secondary"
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
            Ask Dime about this prep
          </Button>
        )}
        <div className="ml-auto flex items-center gap-1.5 text-[12.5px]">
          <label className="text-ink-3" htmlFor="scout-team">Our team</label>
          <select
            id="scout-team"
            value={team}
            onChange={(e) => setTeam(e.target.value)}
            className="h-7 rounded-[7px] border border-line bg-surface px-1.5 text-[12.5px] text-ink"
          >
            {TEAMS.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <span className="text-ink-3">vs</span>
          <label className="sr-only" htmlFor="scout-opponent">Opponent</label>
          <select
            id="scout-opponent"
            value={opponent}
            onChange={(e) => setOpponent(e.target.value)}
            className="h-7 rounded-[7px] border border-line bg-surface px-1.5 text-[12.5px] text-ink"
          >
            {TEAMS.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
      </div>

      {team === opponent && (
        <div className="mt-4 rounded-[10px] bg-surface p-8 text-center text-[13px] text-ink-3 shadow-hairline">
          Pick two different teams to build the dossier.
        </div>
      )}

      {loading && !data && team !== opponent && (
        <div className="mt-4 grid items-start gap-3 xl:grid-cols-2" aria-label="assembling the dossier">
          <Skeleton className="h-[86px] rounded-[10px] xl:col-span-2" />
          <Skeleton className="h-[300px] rounded-[10px]" />
          <Skeleton className="h-[180px] rounded-[10px]" />
          <Skeleton className="h-[240px] rounded-[10px]" />
          <Skeleton className="h-[200px] rounded-[10px]" />
        </div>
      )}

      <div aria-live="polite" className="mt-2 min-h-[18px] text-[12px]">
        {loading && data && team !== opponent && <span role="status" className="text-ink-3">Updating to {team} vs {opponent}…</span>}
        {!loading && error && data && team !== opponent && <span role="alert" className="text-red">{error}. Showing the last completed dossier; no sample data is substituted. <button type="button" className="ml-2 font-medium underline" onClick={() => setAttempt(current => current + 1)}>Try again</button></span>}
      </div>

      {!loading && error && !data && team !== opponent && (
        <div role="alert" className="mt-4 rounded-[10px] border border-line bg-surface p-8 text-center shadow-hairline">
          <DataState tone="error" label={error} detail="No substitute data is shown." />
          <Button size="sm" variant="secondary" className="mt-3" onClick={() => setAttempt(current => current + 1)}>Try again</Button>
        </div>
      )}

      {data && team !== opponent && (
        <div key={`${shownTeam}-${shownOpponent}`} className="mt-4" style={{ animation: "fade-up 180ms var(--ease-out-strong) both" }}>
          {data.edge && (
            <div className="rounded-[10px] bg-surface p-5 shadow-hairline sm:p-6">
              <span className="text-[14px] font-medium text-ink">Edge</span>
              <p className="mt-1.5 max-w-[68ch] text-[14px] leading-[1.65] text-ink">{data.edge}</p>
              <p className="mt-2 text-[11px] text-ink-3">
                {data.season ? `season ${data.season}` : "season unavailable"}{data.provenance?.warehouse_id ? ` · ${data.provenance.warehouse_id.replaceAll("-", " ")}` : ""}{freshness ? ` · latest section fetch ${compactDate(freshness)}` : ""}
              </p>
            </div>
          )}

          <div className="mt-3 grid items-start gap-3 xl:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-3">
              <SectionShell title={`${shownOpponent} recent form`} source={sections.recent_form?.source} asOf={sections.recent_form?.as_of} error={sectionError(sections.recent_form, !form)}>
                {form && (
                  <div>
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[13px]">
                      <span className="font-medium text-ink">Last 10: {form.last10_record ?? "-"}</span>
                      {form.avg_pts != null && <span className="text-ink-3">{form.avg_pts} for / {form.avg_opp_pts} against</span>}
                    </div>
                    <div className="mt-2 divide-y divide-line">
                      {(form.games ?? []).map(gameLine)}
                    </div>
                  </div>
                )}
              </SectionShell>

              <SectionShell title={`${shownOpponent} shot profile`} source={sections.shot_profile?.source} asOf={sections.shot_profile?.as_of} error={sectionError(sections.shot_profile, zones.length === 0)}>
                <div className="space-y-2.5">
                  {(() => {
                    const maxShare = Math.max(...zones.map((zone) => zone.share), 0.01);
                    return zones.map((zone) => (
                      <div key={zone.zone}>
                        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 text-[12.5px]">
                          <span className="min-w-0 truncate text-ink-2">
                            {zone.zone}
                            <span className="ml-2 font-mono tabular-nums text-ink">{(zone.share * 100).toFixed(1)}%</span>
                          </span>
                          <span className="font-mono tabular-nums text-ink-3">{zone.fga.toLocaleString()} FGA · {(zone.fg_pct * 100).toFixed(1)}% FG</span>
                        </div>
                        <div className="mt-1 h-1 overflow-hidden rounded-full bg-field" aria-hidden>
                          <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(3, (zone.share / maxShare) * 100)}%` }} />
                        </div>
                      </div>
                    ));
                  })()}
                </div>
                <p className="mt-3 text-[11px] leading-relaxed text-ink-3">Share is shot-volume share. FG% is makes divided by attempts inside that zone.</p>
              </SectionShell>

              <SectionShell title={`${shownOpponent} rotation shape`} source={sections.rotation?.source} error={sectionError(sections.rotation, rotationPlayers.length === 0)}>
                {rotationRows(rotationPlayers)}
              </SectionShell>

              <SectionShell title="Season series" source={sections.head_to_head?.source} asOf={sections.head_to_head?.as_of} error={sectionError(sections.head_to_head, !h2h)} note={h2h?.note}>
                {h2h && (
                  <div>
                    <div className="text-[13px] font-medium text-ink">{shownOpponent} {h2h.record ?? "-"} against {shownTeam}</div>
                    <div className="mt-2 divide-y divide-line">
                      {(h2h.games ?? []).map(gameLine)}
                    </div>
                  </div>
                )}
              </SectionShell>
            </div>

            <div className="flex min-w-0 flex-col gap-3">
              <SectionShell title="Four factors" source={sections.four_factors?.source} asOf={sections.four_factors?.as_of} error={sectionError(sections.four_factors, !factors)} note={factors?.note}>
                {factors?.offense && factors?.defense && (
                  <div className="grid grid-cols-2 gap-4">
                    {factorRows(factors.offense, "offense")}
                    {factorRows(factors.defense, "defense")}
                  </div>
                )}
              </SectionShell>

              <SectionShell title="Top lineups" source={sections.top_lineups?.source} asOf={sections.top_lineups?.as_of} error={sectionError(sections.top_lineups, lineups.length === 0)}>
                <div className="divide-y divide-line">
                  {lineups.slice(0, 5).map((lineup, index) => (
                    <div key={`${lineup.group}-${index}`} className="py-2">
                      <div className="text-[12.5px] leading-[1.5] text-ink-2">{lineup.group}</div>
                      <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums text-ink-3">
                        <span>{Math.round(lineup.min)} min</span>
                        <span className={lineup.plus_minus >= 0 ? "text-ink" : ""}>{lineup.plus_minus >= 0 ? "+" : ""}{lineup.plus_minus} +/-</span>
                        <span>{lineup.w}-{lineup.l}</span>
                        {lineup.sample && <span>{lineup.sample} sample</span>}
                      </div>
                    </div>
                  ))}
                </div>
                <p className="mt-3 text-[11px] leading-relaxed text-ink-3">Minutes are the season base. Treat units under 50 minutes as volatile.</p>
              </SectionShell>

              <SectionShell title="Injury report" source={sections.injuries?.source} asOf={sections.injuries?.as_of} error={sectionError(sections.injuries, sections.injuries?.rows == null)} note={injuryNote}>
                {injuries.length === 0 ? (
                  <p className="text-[12.5px] text-ink-3">No injuries are listed in this warehouse slice. That is not confirmation of full availability.</p>
                ) : (
                  <div className="divide-y divide-line">
                    {injuries.slice(0, 6).map((injury, index) => (
                      <div key={`${String(injury.player ?? injury.name ?? index)}-${index}`} className="py-2 text-[12.5px]">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                          <span className="font-medium text-ink">{String(injury.player ?? injury.name ?? "Unknown player")}</span>
                          <span className="font-mono text-[11px] text-ink-3">{[typeof injury.status === "string" ? injury.status : null, injury.date ? compactDate(String(injury.date)) : null].filter(Boolean).join(" · ")}</span>
                        </div>
                        {(typeof injury.injury === "string" || typeof injury.detail === "string") && <p className="mt-1 leading-relaxed text-ink-2">{typeof injury.injury === "string" ? injury.injury : String(injury.detail)}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </SectionShell>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
