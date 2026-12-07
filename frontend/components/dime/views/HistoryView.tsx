"use client";

import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { Skeleton } from "@/components/ds/Skeleton";
import { apiPath, resolvePlayers } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import { DataState } from "@/components/ds/DataState";
import { Button } from "@/components/ds/Button";
import { EvidenceTd, EvidenceTh } from "@/components/ds/EvidenceTable";
import { QuietDetails } from "@/components/ds/QuietDetails";
import ArtifactChart from "../ArtifactChart";
import { navigateToWarehouseShotChart } from "@/lib/warehouse-handoff";
import { humanizeSourceName } from "@/lib/provenance";
import { playerHeadshotUrl } from "@/lib/team-colors";
import { DataBar as SharedDataBar } from "@/components/ds/DataBar";
import { ScrollRegion } from "@/components/ds/ScrollRegion";
import { TeamDot } from "../TeamDot";

type ArcSeason = {
  season: string;
  end_year: number;
  team_abbreviation?: string;
  pts: number | null;
  reb: number | null;
  ast: number | null;
  fg_pct: number | null;
  fg3_pct: number | null;
  min: number | null;
  gp: number | null;
  raptor: number | null;
  source?: string;
};

type CareerResponse = {
  ok: boolean;
  rows?: ArcSeason[];
  error?: string;
  meta?: { player_id?: number; player?: string };
};

type CompDriver = { stat: string; target: number | null; comp: number | null };

type CompRow = {
  z?: Record<string, number>;
  PLAYER: string;
  PLAYER_ID: number;
  TEAM: string;
  season: string;
  age?: number | null;
  similarity: number;
  drivers?: CompDriver[];
  archetype?: string;
  shared_archetype?: boolean;
};

type CompsQualification = {
  gp: number;
  min_pg: number;
  total_min: number | null;
  rule: string;
};

type CompsResponse = {
  ok: boolean;
  qualified?: boolean;
  rows?: CompRow[];
  player?: { name?: string; z?: Record<string, number> };
  qualification?: CompsQualification;
  qualifying_seasons?: string[];
  meta?: { features?: string[]; feature_labels?: Record<string, string> };
  error?: string;
};

type LeaderRow = { rank: number; player_id: number; player: string; value: number; z: number };
type LeadersResponse = {
  ok: boolean;
  rows?: LeaderRow[];
  season?: string;
  error?: string;
  meta?: { source?: string; pool?: number; normalization?: string };
};

function currentSeasonEndYear(now = new Date()): number {
  return now.getMonth() >= 9 ? now.getFullYear() + 1 : now.getFullYear();
}

const SEASONS: string[] = [];
for (let end = currentSeasonEndYear(); end >= 1997; end -= 1) {
  SEASONS.push(`${end - 1}-${String(end).slice(2)}`);
}

const CATEGORIES = [
  ["pts", "points"], ["reb", "rebounds"], ["ast", "assists"], ["stl", "steals"],
  ["blk", "blocks"], ["min", "minutes"], ["ts_pct", "true shooting"], ["fg3_pct", "three-point %"],
] as const;

function fmt(value: number | null | undefined, digits = 1): string {
  if (value == null) return "-";
  return value.toFixed(digits);
}

function Headshot({ id, size = 30 }: { id: number | null | undefined; size?: number }) {
  const url = playerHeadshotUrl(id);
  if (!url) return null;
  return (
    <img
      src={url}
      alt=""
      loading="lazy"
      width={size}
      height={Math.round(size * 0.73)}
      className="shrink-0 rounded-[4px] bg-inset object-cover object-top"
      style={{ width: size, height: Math.round(size * 0.73) }}
      onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }}
    />
  );
}


function TinyRatioBar({ ratio, tone = "ink" }: { ratio: number; tone?: "ink" | "accent" }) {
  return <SharedDataBar value={Math.max(0, Math.min(1, ratio))} domain={[0, 1]} anchor="right" tone={tone} labelPosition="hidden" className="w-full" trackClassName="h-[8px] bg-transparent" barClassName={tone === "accent" ? "bg-ink/30" : "bg-ink/15"} />;
}


function FadeScrollRegion({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return <ScrollRegion label={label} className={className}>{children}</ScrollRegion>;
}

const FRACTION_STAT = /efficiency|rate|true shooting/i;

const CHART_LEGIBILITY = [
  "[&_figure]:grid [&_figure]:grid-cols-[minmax(0,1fr)_auto] [&_figure]:items-start [&_figure]:gap-y-1",
  "[&_figure>div:first-child]:col-start-2 [&_figure>div:first-child]:row-start-1 [&_figure>div:first-child]:justify-self-end [&_figure>div:first-child_button]:[margin-top:0]",
  "[&_figure>*:nth-child(n+3)]:col-span-2",
  "[&_figcaption]:col-start-1 [&_figcaption]:row-start-1 [&_figcaption]:min-h-8 [&_figcaption]:items-center [&_figcaption]:[margin-bottom:0]",
  "[&_figcaption>span:first-of-type]:text-ui [&_figcaption>span:first-of-type]:font-medium [&_figcaption>span:first-of-type]:text-ink",
  "[&_figcaption_span]:text-meta [&_figcaption_span]:text-ink-2",
  "[&_.recharts-cartesian-axis-tick_text]:fill-ink-2 [&_.recharts-cartesian-axis-tick_text]:text-meta [&_.recharts-cartesian-axis-tick_text]:[font-weight:500]",
  "[&_.recharts-cartesian-grid_line]:[stroke:var(--grid-line)]",
  "[&_.recharts-label-list_text]:[stroke:var(--surface)] [&_.recharts-label-list_text]:[stroke-width:3px] [&_.recharts-label-list_text]:[paint-order:stroke]",
].join(" ");

function fmtDriver(stat: string, value: number | null): string {
  if (value == null) return "-";
  if (FRACTION_STAT.test(stat)) return `${(value * 100).toFixed(1)}%`;
  return String(value);
}


function ShapeChart({ target, comp, features, labels, compName, mode }: {
  target: Record<string, number>;
  comp: Record<string, number>;
  features: string[];
  labels: Record<string, string>;
  compName: string;
  mode?: string;
}) {
  const CLAMP = 3;
  const width = (z: number) => `${Math.min(Math.abs(z), CLAMP) / CLAMP * 50}%`;
  return (
    <div data-testid="shape-chart" data-mode={mode ?? "comp"} className="rounded-[8px] bg-field p-3">
      <p className="text-meta font-medium text-ink-2">{`shape vs ${compName}`}</p>
      <div className="mt-2 space-y-1">
        {features.map((feat) => {
          const tz = target[feat] ?? 0;
          const cz = comp[feat] ?? 0;
          return (
            <div key={feat} className="grid grid-cols-[170px_minmax(0,1fr)] items-center gap-2">
              <span className="truncate text-right text-meta text-ink-3">{labels[feat] ?? feat}</span>
              <div className="relative h-[10px]">
                <div className="absolute left-1/2 top-0 h-full w-px bg-line" />
                <div
                  data-z={tz.toFixed(1)}
                  data-side="target"
                  className="absolute top-[1px] h-[8px] bg-ink-3/50"
                  style={{ width: width(tz), ...(tz >= 0 ? { left: "50%" } : { right: "50%" }) }}
                  title={`target z ${tz.toFixed(1)}`}
                />
                <div
                  data-z={cz.toFixed(1)}
                  data-side="comp"
                  className="absolute top-[1px] h-[8px] bg-ink"
                  style={{ width: width(cz), ...(cz >= 0 ? { left: "50%" } : { right: "50%" }), opacity: 0.75 }}
                  title={`comp z ${cz.toFixed(1)}`}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function HistoryView({ onAsk }: { onAsk?: (text: string, context?: import("@/lib/view-context").ViewContext) => void }) {
  const initialParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const initialPlayer = initialParams?.get("player") || "Jayson Tatum";
  const [query, setQuery] = useState("");
  const [player, setPlayer] = useState(initialPlayer);
  const [career, setCareer] = useState<CareerResponse | null>(null);
  const [careerError, setCareerError] = useState<string | null>(null);
  const [careerLoading, setCareerLoading] = useState(false);
  const [resolvedPlayerId, setResolvedPlayerId] = useState<number | null>(null);
  const [selectedSeason, setSelectedSeason] = useState<string | null>(null);
  const [pendingSeason, setPendingSeason] = useState<{ player: string; season: string } | null>(() => {
    const season = initialParams?.get("season");
    return season ? { player: initialPlayer, season } : null;
  });
  const [comps, setComps] = useState<CompsResponse | null>(null);
  const [compsError, setCompsError] = useState<string | null>(null);
  const [compsLoading, setCompsLoading] = useState(false);
  const [selectedComp, setSelectedComp] = useState(0);
  const [pin, setPin] = useState<{ player: string; season: string } | null>(() => {
    const pp = initialParams?.get("pin_player");
    const ps = initialParams?.get("pin_season");
    return pp && ps ? { player: pp, season: ps } : null;
  });
  const [pinZ, setPinZ] = useState<Record<string, number> | null>(null);
  const [pinId, setPinId] = useState<number | null>(null);
  const [winStart, setWinStart] = useState<string>(() => initialParams?.get("window")?.split("..")[0] ?? "");
  const [winEnd, setWinEnd] = useState<string>(() => initialParams?.get("window")?.split("..")[1] ?? "");
  const [leaderSeason, setLeaderSeason] = useState("1996-97");
  const [category, setCategory] = useState<string>("pts");
  const [leaders, setLeaders] = useState<LeadersResponse | null>(null);
  const [leadersError, setLeadersError] = useState<string | null>(null);
  const [leadersLoading, setLeadersLoading] = useState(false);

  useEffect(() => {
    if (!player) return;
    let cancelled = false;
    setCareerLoading(true);
    setCareerError(null);
    fetch(`${BACKEND}${apiPath(`/history/career?player=${encodeURIComponent(player)}`)}`)
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.error || `career request failed (${response.status})`);
        return body as CareerResponse;
      })
      .then((value) => {
        if (cancelled) return;
        if (!value || value.ok === false) {
          setCareerError(value?.error || "career arc unavailable");
          setCareer(null);
        } else {
          setCareer(value);
          setSelectedSeason(pendingSeason?.player === player ? pendingSeason.season : null);
          setPendingSeason(null);
          setComps(null);
        }
        setCareerLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setCareerError(err instanceof Error ? err.message : "career arc unavailable");
        setCareer(null);
        setCareerLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [player]);

  useEffect(() => {
    if (!player) return;
    let cancelled = false;
    resolvePlayers(player, 1).then((hits) => {
      if (!cancelled) setResolvedPlayerId(hits[0]?.id ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [player]);

  useEffect(() => {
    if (!selectedSeason || !player) return;
    let cancelled = false;
    setCompsLoading(true);
    setCompsError(null);
    const windowParams = `${winStart ? `&start=${encodeURIComponent(winStart)}` : ""}${winEnd ? `&end=${encodeURIComponent(winEnd)}` : ""}`;
    fetch(`${BACKEND}${apiPath(`/history/era-comps?player=${encodeURIComponent(player)}&season=${encodeURIComponent(selectedSeason)}&k=12${windowParams}`)}`)
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.error || `era comps request failed (${response.status})`);
        return body as CompsResponse;
      })
      .then((value) => {
        if (cancelled) return;
        if (!value || value.ok === false) {
          setCompsError(value?.error || "era comps unavailable");
          setComps(null);
        } else {
          setComps(value);
          setSelectedComp(0);
        }
        setCompsLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setCompsError(err instanceof Error ? err.message : "era comps unavailable");
        setComps(null);
        setCompsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedSeason, player, winStart, winEnd]);

  useEffect(() => {
    let cancelled = false;
    setLeadersLoading(true);
    setLeadersError(null);
    fetch(`${BACKEND}${apiPath(`/history/leaders?season=${encodeURIComponent(leaderSeason)}&category=${encodeURIComponent(category)}`)}`)
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.error || `leaderboard request failed (${response.status})`);
        return body as LeadersResponse;
      })
      .then((value) => {
        if (cancelled) return;
        if (!value || value.ok === false) {
          setLeadersError(value?.error || "leaderboard unavailable");
          setLeaders(null);
        } else {
          setLeaders(value);
        }
        setLeadersLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setLeadersError(err instanceof Error ? err.message : "leaderboard unavailable");
        setLeaders(null);
        setLeadersLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [leaderSeason, category]);


  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    params.set("player", player);
    if (selectedSeason) params.set("season", selectedSeason);
    else params.delete("season");
    if (pin) {
      params.set("pin_player", pin.player);
      params.set("pin_season", pin.season);
    } else {
      params.delete("pin_player");
      params.delete("pin_season");
    }
    if (winStart || winEnd) params.set("window", `${winStart}..${winEnd}`);
    else params.delete("window");
    const url = `${window.location.pathname}?${params.toString()}`;
    window.history.replaceState(null, "", url);
  }, [player, selectedSeason, pin, winStart, winEnd]);

  const walkTo = (name: string, season: string) => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      params.set("player", name);
      params.set("season", season);
      window.history.pushState(null, "", `${window.location.pathname}?${params.toString()}`);
    }
    setQuery("");
    setPendingSeason({ player: name, season });
    setPlayer(name);
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPop = () => {
      const params = new URLSearchParams(window.location.search);
      const urlPlayer = params.get("player");
      const urlSeason = params.get("season");
      const pp = params.get("pin_player");
      const ps = params.get("pin_season");
      setPin(pp && ps ? { player: pp, season: ps } : null);
      const w = params.get("window")?.split("..") ?? [];
      setWinStart(w[0] ?? "");
      setWinEnd(w[1] ?? "");
      if (urlPlayer && urlPlayer !== player) {
        setQuery("");
        setPendingSeason(urlSeason ? { player: urlPlayer, season: urlSeason } : null);
        setPlayer(urlPlayer);
      } else if (urlSeason && urlSeason !== selectedSeason) {
        setSelectedSeason(urlSeason);
        setComps(null);
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [player, selectedSeason]);

  const pinDiffers = pin != null && (pin.player !== player || pin.season !== selectedSeason);

  useEffect(() => {
    if (!pin || !pinDiffers) {
      setPinZ(null);
      return;
    }
    let cancelled = false;
    fetch(`${BACKEND}${apiPath(`/history/era-comps?player=${encodeURIComponent(pin.player)}&season=${encodeURIComponent(pin.season)}&k=1`)}`)
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok) return null;
        return body as CompsResponse;
      })
      .then((value) => {
        if (cancelled) return;
        setPinZ(value?.player?.z ?? null);
        const pid = (value?.player as { id?: number } | undefined)?.id;
        setPinId(typeof pid === "number" ? pid : null);
      })
      .catch(() => {
        if (!cancelled) setPinZ(null);
      });
    return () => {
      cancelled = true;
    };
  }, [pin, pinDiffers]);

  const arc = career?.rows ?? [];
  const maxPts = arc.reduce((max, row) => Math.max(max, row.pts ?? 0), 0);
  const ptsRows = arc.filter((row) => row.pts != null);
  const raptorRows = arc.filter((row) => row.raptor != null);
  const careerAvg = (rows: ArcSeason[], key: "pts" | "raptor"): number | null => {
    const values = rows.map((row) => row[key]).filter((v): v is number => v != null);
    return values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
  };
  const avgPts = careerAvg(arc, "pts");
  const avgRaptor = careerAvg(arc, "raptor");

  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-6 sm:px-8">
      <div className="xl:grid xl:grid-cols-[minmax(0,1fr)_340px] xl:items-start xl:gap-4">
      <div>
      <section className="rounded-[10px] bg-surface p-4 shadow-hairline sm:p-5">
        {arc.length === 0 && (
          <form
            className="flex flex-wrap items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (query.trim()) setPlayer(query.trim());
            }}
          >
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="search players"
              aria-label="search players"
              className="h-8 w-0 min-w-[140px] flex-1 rounded-full border border-line bg-field px-3.5 text-ui text-ink placeholder:text-ink-3"
            />
            <Button type="submit" variant="secondary" size="sm">
              career arc
            </Button>
          </form>
        )}

        {careerLoading && (
          <div className="mt-3" role="status" aria-label="Loading the arc">
            <Skeleton className="h-[200px] rounded-[8px]" />
            <div className="mt-3 space-y-2">
              {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-[18px]" />)}
            </div>
          </div>
        )}
        {careerError && !careerLoading && (
          <DataState tone="error" label={careerError} detail="No substitute data is shown." className="mt-3" />
        )}

        {!careerLoading && !careerError && arc.length > 0 && (
          <div className="mt-3">
            {(() => {
              const peakPts = arc.reduce<ArcSeason | null>((best, row) => (row.pts != null && (best == null || (best.pts ?? -1) < row.pts) ? row : best), null);
              const peakRaptor = arc.reduce<ArcSeason | null>((best, row) => (row.raptor != null && (best == null || (best.raptor ?? -99) < row.raptor) ? row : best), null);
              const inlineStat = "font-medium tabular-nums text-ink";
              return (
                <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <Headshot id={resolvedPlayerId ?? career?.meta?.player_id} size={34} />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-ink">
                      <span className="flex items-center gap-1.5 truncate font-head text-ui font-bold leading-tight tracking-tight">
                        {career?.meta?.player ?? player}
                        <TeamDot team={arc[arc.length - 1]?.team_abbreviation} />
                      </span>
                      <span className="text-meta text-ink-3">{arc.length} seasons · {arc[0]?.season} → {arc[arc.length - 1]?.season}</span>
                      {peakPts?.pts != null && (
                        <span className="text-meta text-ink-3">peak pts <span className={inlineStat}>{fmt(peakPts.pts)}</span> <span>{peakPts.season}</span></span>
                      )}
                      {peakRaptor?.raptor != null && (
                        <span className="text-meta text-ink-3">peak raptor <span className={inlineStat}>{fmt(peakRaptor.raptor)}</span> <span>{peakRaptor.season}</span></span>
                      )}
                      {avgPts != null && (
                        <span className="text-meta text-ink-3">career pts <span className={inlineStat}>{fmt(avgPts)}</span></span>
                      )}
                      {avgRaptor != null && (
                        <span className="text-meta text-ink-3">career raptor <span className={inlineStat}>{fmt(avgRaptor)}</span></span>
                      )}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                      <button
                        type="button"
                        className="text-meta text-accent underline-offset-2 hover:underline"
                        onClick={() => navigateToWarehouseShotChart(player)}
                      >
                        shot chart
                      </button>
                      {onAsk && (
                        <button
                          type="button"
                          className="text-meta text-accent underline-offset-2 hover:underline"
                          onClick={() => onAsk(
                            `Break down ${player}'s career arc: the peak, the trajectory, and how the era-relative profile compares.${selectedSeason ? ` Focus on the ${selectedSeason} season.` : ""}`,
                            {
                              kind: "career_arc",
                              summary: `${player} career arc${selectedSeason ? ` · ${selectedSeason}` : ""}`,
                              entities: {
                                player,
                                ...(selectedSeason ? { season: selectedSeason } : {}),
                                seasons: (career?.rows ?? []).map((row: Record<string, unknown>) => row.season).filter(Boolean),
                              },
                            },
                          )}
                        >
                          ask Dime about this arc
                        </button>
                      )}
                    </p>
                  </div>
                  <form
                    role="search"
                    className="relative ml-auto flex shrink-0 items-center"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (query.trim()) {
                        setPlayer(query.trim());
                        setQuery("");
                      }
                    }}
                  >
                    <Search size={13} className="pointer-events-none absolute left-3 text-ink-3" aria-hidden="true" />
                    <input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="search players"
                      aria-label="search players"
                      className="h-8 w-[168px] rounded-full border border-line bg-field pl-8 pr-3 text-meta text-ink placeholder:text-ink-3 focus-visible:outline-2 focus-visible:outline-accent"
                    />
                  </form>
                </div>
                </div>
              );
            })()}
            <div className={`mt-2 grid gap-2 ${raptorRows.length > 0 ? "lg:grid-cols-2" : ""}`}>
              {(() => {
                const sharedSeasons = arc.map((s) => s.season);
                const ptsBySeason = new Map(ptsRows.map((s) => [s.season, s.pts]));
                const raptorBySeason = new Map(raptorRows.map((s) => [s.season, s.raptor != null ? Math.round(s.raptor * 10) / 10 : null]));
                return (
                  <>
                    <div className={CHART_LEGIBILITY}>
                      <ArtifactChart
                        series={[{ name: "points per game", values: sharedSeasons.map((season) => ptsBySeason.get(season) ?? null) }]}
                        xLabels={sharedSeasons}
                        title="scoring trajectory"
                        height={264}
                        marks={avgPts != null ? [{ value: Math.round(avgPts * 10) / 10, label: `career ${avgPts.toFixed(1)}` }] : []}
                      />
                    </div>
                    {raptorRows.length > 0 && (
                      <div className={CHART_LEGIBILITY}>
                        <ArtifactChart
                          series={[{ name: "raptor impact", values: sharedSeasons.map((season) => raptorBySeason.get(season) ?? null) }]}
                          xLabels={sharedSeasons}
                          title="impact trajectory"
                          height={264}
                          marks={[
                            ...(avgRaptor != null ? [{ value: Math.round(avgRaptor * 10) / 10, label: `career ${avgRaptor.toFixed(1)}` }] : []),
                            { value: 0, label: "league 0" },
                          ]}
                        />
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
            <div className="mt-3 flex items-baseline justify-between gap-2 border-t border-line/60 pt-2.5">
              <span className="text-meta font-medium text-ink-2">Season log</span>
              <span className="text-meta tabular-nums text-ink-3">{arc.length} rows</span>
            </div>
            <FadeScrollRegion label={`${player} career season table`} className="mt-1.5 max-h-[340px] overflow-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
              <table className="w-full min-w-[560px] border-separate border-spacing-0 text-meta">
                <thead>
                  <tr>
                    {["season", "team", "gp", "min", "pts", "reb", "ast", "fg%", "3p%", "raptor"].map((h) => (
                      <EvidenceTh numeric={h !== "season" && h !== "team"} key={h} className="sticky top-0 z-[5] bg-surface px-2 py-1 text-meta font-normal tracking-wide text-ink-3 shadow-[inset_0_-1px_0_0_var(--line)]">{h}</EvidenceTh>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {arc.map((row) => (
                    <tr
                      key={row.season}
                      className={`cursor-pointer hover:bg-field ${selectedSeason === row.season ? "bg-accent/10" : ""}`}
                      onClick={() => setSelectedSeason(row.season)}
                      title="click for era comps of this season"
                    >
                      <EvidenceTd className=" px-2 py-1 text-ink">
                        <button
                          type="button"
                          className=" text-ink underline-offset-2 hover:underline"
                          aria-pressed={selectedSeason === row.season}
                          title="activate for era comps of this season"
                          onClick={() => setSelectedSeason(row.season)}
                        >
                          {row.season}
                        </button>
                      </EvidenceTd>
                      <EvidenceTd className=" px-2 py-1 text-ink-2">
                        {row.team_abbreviation ? (
                          <span className="inline-flex items-center gap-1.5">
                            <TeamDot team={row.team_abbreviation} />
                            <span className="tabular-nums">{row.team_abbreviation}</span>
                          </span>
                        ) : "-"}
                      </EvidenceTd>
                      <EvidenceTd numeric className=" px-2 py-1 text-ink-2">{row.gp ?? "-"}</EvidenceTd>
                      <EvidenceTd numeric className=" px-2 py-1 text-ink-2">{fmt(row.min)}</EvidenceTd>
                      <EvidenceTd numeric className="relative px-2 py-1 text-ink">
                        {row.pts != null && maxPts > 0 && (
                          <span className="absolute inset-y-[3px] right-1 bg-ink/10" style={{ width: `${(row.pts / maxPts) * 88}%` }} aria-hidden="true" />
                        )}
                        <span className="relative">{fmt(row.pts)}</span>
                      </EvidenceTd>
                      <EvidenceTd numeric className=" px-2 py-1 text-ink-2">{fmt(row.reb)}</EvidenceTd>
                      <EvidenceTd numeric className=" px-2 py-1 text-ink-2">{fmt(row.ast)}</EvidenceTd>
                      <EvidenceTd numeric className=" px-2 py-1 text-ink-2">{row.fg_pct != null ? `${(row.fg_pct * 100).toFixed(1)}` : "-"}</EvidenceTd>
                      <EvidenceTd numeric className=" px-2 py-1 text-ink-2">{row.fg3_pct != null ? `${(row.fg3_pct * 100).toFixed(1)}` : "-"}</EvidenceTd>
                      <EvidenceTd numeric className=" px-2 py-1 text-ink-2">{fmt(row.raptor)}</EvidenceTd>
                    </tr>
                  ))}
                </tbody>
              </table>
            </FadeScrollRegion>
            {(() => {
              const lastCovered = [...arc].reverse().find((row) => row.raptor != null);
              const hasGap = lastCovered && arc.some((row) => row.season > lastCovered.season);
              return hasGap ? (
                <p className="mt-2 text-meta text-ink-3">{`raptor coverage ends ${lastCovered.season}; later seasons show -`}</p>
              ) : null;
            })()}
          </div>
        )}
      </section>

      {selectedSeason && (
        <section className="mt-3 rounded-[10px] bg-surface p-4 shadow-hairline sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-ui font-bold text-ink">
              Era-relative neighbors · {player} {selectedSeason}
            </h3>
            {pin == null ? (
              <button
                type="button"
                data-testid="pin-season"
                className="ml-auto text-meta text-accent underline-offset-2 hover:underline"
                onClick={() => setPin({ player, season: selectedSeason })}
                title="pin this player-season as the shape anchor while walking"
              >
                pin
              </button>
            ) : (
              <span className="ml-auto flex items-center gap-1.5 rounded-md border border-line px-2 py-0.5 text-meta text-ink-2">
                pinned: {pin.player} {pin.season}
                {pinId != null && pinDiffers && (comps?.player as { id?: number } | undefined)?.id != null && (
                  <button
                    type="button"
                    data-testid="compare-pair"
                    className="text-accent underline-offset-2 hover:underline"
                    title="open this pair in the compare surface"
                    onClick={() => {
                      const targetId = (comps?.player as { id?: number } | undefined)?.id;
                      if (targetId == null || pinId == null || !pin) return;
                      try {
                        window.localStorage.setItem("dime_compare_v1", JSON.stringify([
                          { id: targetId, name: player, season: selectedSeason },
                          { id: pinId, name: pin.player, season: pin.season },
                        ]));
                      } catch {}
                      window.dispatchEvent(new CustomEvent("dime:navigate", { detail: { tab: "compare" } }));
                    }}
                  >
                    compare →
                  </button>
                )}
                <button
                  type="button"
                  data-testid="unpin"
                  aria-label="unpin"
                  className="text-ink-3 hover:text-ink"
                  onClick={() => setPin(null)}
                >
                  ×
                </button>
              </span>
            )}
          </div>
          {compsLoading && (
            <div className="mt-2 space-y-2" role="status" aria-label="Loading era comps">
              {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[52px] rounded-[8px]" />)}
            </div>
          )}
          {compsError && !compsLoading && (
            <DataState tone="error" label={compsError} detail="No substitute data is shown." className="mt-2" />
          )}
          {!compsLoading && !compsError && comps?.qualified === false && comps.qualification && (
            <div className="mt-2 rounded-[8px] bg-field p-3 text-ui text-ink-2">
              <p>
                {`${player}'s ${selectedSeason} does not meet the era comps qualification minimum (${comps.qualification.rule}; this season: ${comps.qualification.gp} gp, ${comps.qualification.total_min != null ? `${Math.round(comps.qualification.total_min)} total minutes` : "minutes unavailable"}).`}
              </p>
              {comps.qualifying_seasons && comps.qualifying_seasons.length > 0 && (
                <p className="mt-1.5">
                  qualifying seasons:{" "}
                  {comps.qualifying_seasons.map((season, i) => (
                    <span key={season}>
                      {i > 0 && " · "}
                      <button
                        type="button"
                        className=" text-meta text-accent underline-offset-2 hover:underline"
                        onClick={() => setSelectedSeason(season)}
                      >
                        {season}
                      </button>
                    </span>
                  ))}
                </p>
              )}
            </div>
          )}
          {!compsLoading && !compsError && comps?.qualified !== false && comps?.rows && comps.rows.length > 0 && (
            <div key={`${player}-${selectedSeason}-${winStart}-${winEnd}`} className="view-fade mt-2">
              {(() => {
                const features = comps.meta?.features ?? [];
                const labels = comps.meta?.feature_labels ?? {};
                const tz = comps.player?.z;
                const active = comps.rows[Math.min(selectedComp, comps.rows.length - 1)];
                if (!tz || features.length === 0) return null;
                if (pin && pinDiffers && pinZ) {
                  return <ShapeChart target={tz} comp={pinZ} features={features} labels={labels} compName={`pinned ${pin.player} ${pin.season}`} mode="pin" />;
                }
                if (!active?.z) return null;
                return <ShapeChart target={tz} comp={active.z} features={features} labels={labels} compName={`${active.PLAYER} ${active.season}`} />;
              })()}
              {onAsk && (
                <div className="mt-1.5">
                  <button
                    type="button"
                    data-testid="ask-match"
                    className=" text-meta text-accent underline-offset-2 hover:underline"
                    onClick={() => {
                      const active = comps.rows?.[Math.min(selectedComp, (comps.rows?.length ?? 1) - 1)];
                      if (!active) return;
                      const pair = pin && pinDiffers
                        ? { comp: `${pin.player} ${pin.season}`, compPlayer: pin.player, compSeason: pin.season }
                        : { comp: `${active.PLAYER} ${active.season}`, compPlayer: active.PLAYER, compSeason: active.season };
                      onAsk(
                        `Why do ${player} ${selectedSeason} and ${pair.comp} match statistically: break down the shared shape, which features drive the similarity, and where they diverge.`,
                        {
                          kind: "era_comps",
                          summary: `era match: ${player} ${selectedSeason} vs ${pair.comp}`,
                          entities: {
                            player,
                            season: selectedSeason,
                            comp: pair.comp,
                            compPlayer: pair.compPlayer,
                            compSeason: pair.compSeason,
                            similarity: active.similarity,
                            drivers: (active.drivers ?? []).map((d) => ({ stat: d.stat, target: d.target, comp: d.comp })),
                          },
                        },
                      );
                    }}
                  >
                    ask why they match
                  </button>
                </div>
              )}
              {comps.rows.length === 0 && (
                <p className="mt-1.5 text-ui text-ink-2">no era neighbors found within the pool window. Widen the window or pick another season.</p>
              )}
              <div className="mt-1.5">
                {comps.rows.map((comp, i) => (
                  <div
                    key={`${comp.PLAYER_ID}-${comp.season}-${i}`}
                    className={`py-2.5 ${i === selectedComp ? "bg-field" : ""} rounded-[6px] px-2 -mx-2`}
                  >
                    <div className="flex items-center justify-between gap-2 text-ui">
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left text-ink"
                        onClick={() => setSelectedComp(i)}
                        aria-pressed={i === selectedComp}
                        title="overlay this comp's shape profile"
                      >
                        <Headshot id={comp.PLAYER_ID} size={26} />
                        <span className="min-w-0 truncate">
                          {comp.PLAYER}
                          <span className="ml-1.5 inline-flex items-center gap-1 text-meta text-ink-3">
                            <TeamDot team={comp.TEAM} />
                            {comp.season} {comp.TEAM}{comp.age != null ? ` · age ${comp.age}` : ""}
                          </span>
                        </span>
                        {comp.shared_archetype && comp.archetype && (
                          <span className="ml-1.5 rounded-md border border-line px-1.5 text-meta text-ink-3">{comp.archetype}</span>
                        )}
                      </button>
                      <span className="flex w-[72px] shrink-0 items-center justify-end gap-1.5 tabular-nums text-ink">
                        <span className="w-7" aria-hidden="true"><TinyRatioBar ratio={(comp.similarity ?? 0) / 100} tone="accent" /></span>
                        {comp.similarity?.toFixed(1)}
                      </span>
                      <button
                        type="button"
                        data-testid={i === 0 ? "walk-comp" : undefined}
                        className=" text-meta text-accent underline-offset-2 hover:underline"
                        onClick={() => walkTo(comp.PLAYER, comp.season)}
                        title="recenter the surface on this player-season"
                      >
                        walk →
                      </button>
                    </div>
                    {comp.drivers && comp.drivers.length > 0 && (
                      <div className="mt-1 space-y-0.5">
                        {comp.drivers.map((driver) => (
                          <div key={driver.stat} className="flex items-baseline justify-between gap-2 text-meta">
                            <span className="text-ink-3">{driver.stat}</span>
                            <span className=" tabular-nums text-ink-2">
                              {fmtDriver(driver.stat, driver.target)}
                              <span className="mx-1 text-ink-3">vs</span>
                              {fmtDriver(driver.stat, driver.comp)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-meta text-ink-3">
            <span className=" text-meta">pool window{winStart || winEnd ? ` ${winStart || "…"}..${winEnd || "…"}` : ""}:</span>
            <select
              value={winStart}
              data-testid="window-start"
              aria-label="pool window start season"
              onChange={(e) => setWinStart(e.target.value)}
              className="h-8 rounded-full border border-line bg-surface px-2.5 text-meta text-ink-2"
            >
              <option value="">from 1996-97</option>
              {SEASONS.map((season) => <option key={season} value={season}>{season}</option>)}
            </select>
            <select
              value={winEnd}
              data-testid="window-end"
              aria-label="pool window end season"
              onChange={(e) => setWinEnd(e.target.value)}
              className="h-8 rounded-full border border-line bg-surface px-2.5 text-meta text-ink-2"
            >
              <option value="">to present</option>
              {SEASONS.map((season) => <option key={season} value={season}>{season}</option>)}
            </select>
            {(winStart || winEnd) && (
              <button
                type="button"
                data-testid="window-clear"
                className=" text-meta text-accent underline-offset-2 hover:underline"
                onClick={() => { setWinStart(""); setWinEnd(""); }}
              >
                clear
              </button>
            )}
          </div>
          <div className="mt-2 text-meta text-ink-3">
            <QuietDetails label={<>similarity method</>}>
              <p className="text-meta leading-[1.6] text-ink-2">
                similarity = 100/(1+d/20) over within-season z-scores; each feature standardized inside its own season's qualified pool, so the match is era-relative shape, not raw level
              </p>
            </QuietDetails>
          </div>
        </section>
      )}
      </div>

      <div className="xl:sticky xl:top-6">
      <section className="mt-3 rounded-[10px] bg-surface p-4 shadow-hairline sm:p-5 xl:mt-0">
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
          <div className="mt-2">
            {(() => {
              const maxValue = leaders.rows.reduce((max, row) => Math.max(max, row.value), 0);
              const categoryLabel = CATEGORIES.find(([id]) => id === category)?.[1] ?? category;
              return (
                <div>
                  <div className="grid grid-cols-[16px_24px_minmax(0,1fr)_72px_auto_34px] items-baseline gap-1.5 border-b border-line/60 pb-1 text-meta text-ink-3">
                    <span aria-hidden="true" />
                    <span aria-hidden="true" />
                    <span aria-hidden="true" />
                    <span aria-hidden="true" />
                    <span className="text-right">{categoryLabel}</span>
                    <span className="text-right">z</span>
                  </div>
                  {leaders.rows.map((row) => (
                    <div key={row.rank} className="grid grid-cols-[16px_24px_minmax(0,1fr)_72px_auto_34px] items-center gap-1.5 py-1.5 text-ui">
                      <span className="text-meta tabular-nums text-ink-3">{row.rank}</span>
                      <span className="flex"><Headshot id={row.player_id} size={22} /></span>
                      <span className="min-w-0 truncate font-medium text-ink">{row.player}</span>
                      <span className="flex items-center justify-end" aria-hidden="true">
                        {maxValue > 0 && (
                          <span className="block h-[8px] bg-ink/15" style={{ width: `${(row.value / maxValue) * 100}%` }} />
                        )}
                      </span>
                      <span className="text-right tabular-nums font-medium text-ink">{row.value}</span>
                      <span className="text-right text-meta tabular-nums text-ink-3">{row.z > 0 ? "+" : ""}{row.z}</span>
                    </div>
                  ))}
                </div>
              );
            })()}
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
      </div>
      </div>
    </div>
  );
}
