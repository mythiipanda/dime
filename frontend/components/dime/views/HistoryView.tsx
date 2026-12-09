"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";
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
import { TeamDot } from "../TeamDot";
import { ContinuationFade, useScrollContinuation } from "../scroll-continuation";
import { compactSeasonLabel, fmtDriver, ShapeChart } from "./history-shape-chart";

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
      className="relative shrink-0 rounded bg-inset object-cover object-top"
      style={{ width: size, height: Math.round(size * 0.73) }}
      onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }}
    />
  );
}



const CHART_LEGIBILITY = [
  "[&_figure]:grid [&_figure]:grid-cols-[minmax(0,1fr)_auto] [&_figure]:items-start [&_figure]:gap-y-1",
  "[&_figure>div:first-child]:col-start-2 [&_figure>div:first-child]:row-start-1 [&_figure>div:first-child]:justify-self-end [&_figure>div:first-child_button]:[margin-top:0]",
  "[&_figure>*:nth-child(n+3)]:col-span-2",
  "[&_figcaption]:col-start-1 [&_figcaption]:row-start-1 [&_figcaption]:min-h-6 [&_figcaption]:items-center [&_figcaption]:[margin-bottom:0] [&_figcaption>span:first-child]:hidden",
  "[&_.recharts-cartesian-axis-tick-value]:fill-ink-2 [&_.recharts-cartesian-axis-tick-value]:text-ui [&_.recharts-cartesian-axis-tick-value]:[font-weight:600]",
  "[&_figcaption]:text-ui [&_figcaption]:font-medium [&_figcaption]:text-ink",
  "[&_figcaption_.text-ink-3]:text-ink-2",
  "[&_.recharts-cartesian-grid_line]:[stroke:var(--grid-line)]",
  "[&_.recharts-label-list_text]:[stroke:var(--surface)] [&_.recharts-label-list_text]:[stroke-width:3px] [&_.recharts-label-list_text]:[paint-order:stroke]",
  "[&_.recharts-label-list_text:first-child]:[text-anchor:start]",
].join(" ");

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
        if (!response.ok) throw new Error("Career arc unavailable");
        return body as CareerResponse;
      })
      .then((value) => {
        if (cancelled) return;
        if (!value || value.ok === false) {
          setCareerError("Career arc unavailable");
          setCareer(null);
        } else {
          setCareer(value);
          setSelectedSeason(pendingSeason?.player === player ? pendingSeason.season : null);
          setPendingSeason(null);
          setComps(null);
        }
        setCareerLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setCareerError("Career arc unavailable");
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
        if (!response.ok) throw new Error("Era comps unavailable");
        return body as CompsResponse;
      })
      .then((value) => {
        if (cancelled) return;
        if (!value || value.ok === false) {
          setCompsError("Era comps unavailable");
          setComps(null);
        } else {
          setComps(value);
          setSelectedComp(0);
        }
        setCompsLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setCompsError("Era comps unavailable");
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
        if (!response.ok) throw new Error("Leaderboard unavailable");
        return body as LeadersResponse;
      })
      .then((value) => {
        if (cancelled) return;
        if (!value || value.ok === false) {
          setLeadersError("Leaderboard unavailable");
          setLeaders(null);
        } else {
          setLeaders(value);
        }
        setLeadersLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setLeadersError("Leaderboard unavailable");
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
  const { ref: seasonLogContinuationRef, edges: seasonLogEdges } = useScrollContinuation();
  const seasonLogNode = useRef<HTMLDivElement | null>(null);
  const [seasonLogMaxH, setSeasonLogMaxH] = useState<number | null>(null);
  const setSeasonLogEl = useCallback((node: HTMLDivElement | null) => {
    seasonLogNode.current = node;
    seasonLogContinuationRef(node);
  }, [seasonLogContinuationRef]);
  useEffect(() => {
    if (arc.length === 0) {
      setSeasonLogMaxH(null);
      return;
    }
    const measure = () => {
      const node = seasonLogNode.current;
      if (!node) return;
      const head = node.querySelector("thead tr");
      const row = node.querySelector("tbody tr");
      if (!head || !row) return;
      const headH = head.getBoundingClientRect().height;
      const rowH = row.getBoundingClientRect().height;
      if (headH <= 0 || rowH <= 0) return;
      const budget = 232;
      const visibleRows = Math.max(4, Math.floor((budget - headH) / rowH));
      const totalH = headH + arc.length * rowH;
      const rowsH = headH + visibleRows * rowH;
      const bottomPad = parseFloat(window.getComputedStyle(node).paddingBottom) || 0;
      const overflows = totalH > rowsH + 1;
      setSeasonLogMaxH(Math.ceil(rowsH + bottomPad + (overflows ? rowH / 2 : 0)));
    };
    measure();
    const timer = window.setTimeout(measure, 350);
    return () => window.clearTimeout(timer);
  }, [arc]);
  const ptsRows = arc.filter((row) => row.pts != null);
  const raptorRows = arc.filter((row) => row.raptor != null);
  const careerAvg = (rows: ArcSeason[], key: "pts" | "raptor"): number | null => {
    const values = rows.map((row) => row[key]).filter((v): v is number => v != null);
    return values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
  };
  const avgPts = careerAvg(arc, "pts");
  const avgRaptor = careerAvg(arc, "raptor");
  const lastRaptorRow = raptorRows[raptorRows.length - 1];
  const lastPtsRow = ptsRows[ptsRows.length - 1];
  const impactTruncated = lastRaptorRow != null && lastPtsRow != null && lastRaptorRow.end_year < lastPtsRow.end_year;

  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-6 sm:px-8">
      <section className="rounded-control bg-surface p-4 shadow-hairline sm:px-5 sm:py-4">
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
            <Skeleton className="h-[200px] rounded-lg" />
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
              const headerSegments: { label: string; value: string; note?: string }[] = [
                { label: "seasons", value: String(arc.length), note: `${arc[0]?.season ?? ""} → ${arc[arc.length - 1]?.season ?? ""}` },
              ];
              if (peakPts?.pts != null) headerSegments.push({ label: "peak pts", value: fmt(peakPts.pts), note: peakPts.season });
              if (peakRaptor?.raptor != null) headerSegments.push({ label: "peak raptor", value: fmt(peakRaptor.raptor), note: peakRaptor.season });
              return (
                <div>
                <div className="flex flex-wrap items-start gap-3">
                  <Headshot id={resolvedPlayerId ?? career?.meta?.player_id} size={52} />
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 font-head text-title font-bold leading-none tracking-tight text-ink">
                      <span className="truncate">{career?.meta?.player ?? player}</span>
                      {arc[arc.length - 1]?.team_abbreviation && (
                        <span className="inline-flex items-center gap-1.5">
                          <TeamDot team={arc[arc.length - 1]?.team_abbreviation} />
                          <span className="font-head text-ui font-semibold text-ink-3">{arc[arc.length - 1]?.team_abbreviation}</span>
                        </span>
                      )}
                    </p>
                    <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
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
                    <Search size={14} className="pointer-events-none absolute left-3 text-ink-3" aria-hidden="true" />
                    <input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="search players"
                      aria-label="search players"
                      className="h-8 w-[168px] rounded-full border border-line bg-field pl-8 pr-3 text-ui text-ink placeholder:text-ink-3 focus-visible:outline-2 focus-visible:outline-accent"
                    />
                  </form>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-line/60 pt-3 sm:grid-cols-3">
                  {headerSegments.map((seg) => (
                    <div key={seg.label} className="min-w-0">
                      <dt className="whitespace-nowrap text-meta font-semibold uppercase tracking-wide text-ink-3">{seg.label}</dt>
                      <dd className="mt-1 font-head text-xl font-bold leading-none tabular-nums text-ink">{seg.value}</dd>
                      {seg.note && <dd className="mt-1 whitespace-nowrap text-meta tabular-nums text-ink-3">{seg.note}</dd>}
                    </div>
                  ))}
                </dl>
                </div>
              );
            })()}
            <div className={`mt-2 grid gap-2 ${raptorRows.length > 0 ? "lg:grid-cols-2" : ""}`}>
              {(() => {
                const ptsSeasons = ptsRows.map((s) => s.season);
                const raptorSeasons = raptorRows.map((s) => s.season);
                const ptsBySeason = new Map(ptsRows.map((s) => [s.season, s.pts]));
                const raptorBySeason = new Map(raptorRows.map((s) => [s.season, s.raptor]));
                return (
                  <>
                    <div className={CHART_LEGIBILITY}>
                      <h4 className="px-3 pt-1 text-ui font-bold text-ink">scoring trajectory</h4>
                      <ArtifactChart
                        series={[{ name: "points per game", values: ptsSeasons.map((season) => ptsBySeason.get(season) ?? null) }]}
                        xLabels={ptsSeasons.map(compactSeasonLabel)}
                        title="scoring trajectory"
                        height={144}
                        marks={avgPts != null ? [{ value: Math.round(avgPts * 10) / 10, label: `career ${avgPts.toFixed(1)}` }] : []}
                      />
                    </div>
                    {raptorRows.length > 0 && (
                      <div className={CHART_LEGIBILITY}>
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3 px-3 pt-1">
                          <h4 className="text-ui font-bold text-ink">impact trajectory</h4>
                          {impactTruncated && (
                            <span className="text-meta tabular-nums text-ink-3">{`impact data ends ${lastRaptorRow?.season} — later seasons unavailable`}</span>
                          )}
                        </div>
                        <ArtifactChart
                          series={[{ name: "raptor impact", values: raptorSeasons.map((season) => { const v = raptorBySeason.get(season); return v != null ? Math.round(v * 10) / 10 : null; }) }]}
                          xLabels={raptorSeasons.map(compactSeasonLabel)}
                          title="impact trajectory"
                          height={144}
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
              {raptorRows.length > 0 && arc.length > 1 && (() => {
                const arcSeasonIndex = new Map(arc.map((row, i) => [row.season, i]));
                const coverages = [
                  { key: "scoring", rows: ptsRows },
                  { key: "impact", rows: raptorRows },
                ].map((entry) => ({
                  key: entry.key,
                  first: arcSeasonIndex.get(entry.rows[0]?.season ?? "") ?? -1,
                  last: arcSeasonIndex.get(entry.rows[entry.rows.length - 1]?.season ?? "") ?? -1,
                  firstSeason: entry.rows[0]?.season ?? "",
                  lastSeason: entry.rows[entry.rows.length - 1]?.season ?? "",
                })).filter((entry) => entry.first >= 0 && entry.last >= 0);
                if (coverages.length < 2) return null;
                if (coverages[0].first === coverages[1].first && coverages[0].last === coverages[1].last) return null;
                const span = arc.length - 1;
                const pos = (i: number) => (i / span) * 100;
                const labeledPositions = new Set<number>();
                const coverageRows = coverages.map((entry) => ({
                  ...entry,
                  ends: [{ idx: entry.first, season: entry.firstSeason }, { idx: entry.last, season: entry.lastSeason }]
                    .filter((end, i) => i === 0 || end.idx !== entry.first)
                    .map((end) => {
                      const firstAtPosition = !labeledPositions.has(end.idx);
                      labeledPositions.add(end.idx);
                      return { ...end, showLabel: firstAtPosition };
                    }),
                }));
                return (
                  <div className="px-3 pb-1.5 lg:col-span-2" data-testid="domain-comparison">
                    <div className="space-y-0.5">
                      {coverageRows.map((entry) => (
                        <div key={entry.key} className="flex items-center gap-2" aria-label={`${entry.key} covers ${entry.firstSeason} through ${entry.lastSeason}`}>
                          <span className="w-12 shrink-0 text-meta text-ink-3">{entry.key}</span>
                          <div className="relative h-5 min-w-0 flex-1">
                            <div aria-hidden="true" className="absolute inset-x-0 top-1 h-px bg-line" />
                            <div aria-hidden="true" className="absolute top-1 h-0.5 bg-ink-2" style={{ left: `${pos(entry.first)}%`, width: `${pos(entry.last) - pos(entry.first)}%` }} />
                            {Array.from(new Set([entry.first, entry.last])).map((idx) => (
                              <div key={`cap-${idx}`} aria-hidden="true" className="absolute top-0.5 h-1.5 w-px bg-ink-2" style={{ left: `${pos(idx)}%` }} />
                            ))}
                            {entry.ends.map((end) => {
                              if (!end.showLabel) return null;
                              const p = pos(end.idx);
                              const anchor = p <= 6 ? "" : p >= 94 ? "-translate-x-full" : "-translate-x-1/2";
                              return (
                                <span key={`label-${end.idx}`} className={`absolute top-2 whitespace-nowrap text-meta leading-none tabular-nums text-ink-3 ${anchor}`} style={{ left: `${p}%` }}>
                                  {compactSeasonLabel(end.season)}
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>
            <div className="mt-2 flex items-baseline justify-between gap-2 border-t border-line/60 pt-2">
              <h3 className="text-ui font-bold text-ink">Season log</h3>
              <span className="text-meta tabular-nums text-ink-3">{arc.length} rows</span>
            </div>
            <div className="relative mt-1.5">
              <div
                ref={setSeasonLogEl}
                role="region"
                aria-label={`${player} career season table`}
                tabIndex={0}
                className="overflow-auto overscroll-y-contain pb-1 [scrollbar-width:thin] [scrollbar-color:var(--ink-2)_transparent] [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar]:h-2 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-ink-3 [&::-webkit-scrollbar-thumb:hover]:bg-ink-2 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
                style={{ maxHeight: seasonLogMaxH ?? 288 }}
              >
              <table className="w-full min-w-[560px] border-separate border-spacing-0 text-meta">
                <thead>
                  <tr>
                    {["season", "team", "gp", "min", "pts", "reb", "ast", "fg%", "3p%", "raptor"].map((h, index) => (
                      <EvidenceTh numeric={h !== "season" && h !== "team"} key={h} className={`sticky top-0 z-[5] bg-surface px-2 py-1 text-meta tracking-wide shadow-[inset_0_-1px_0_0_var(--line)] ${index > 0 ? "border-l border-line/25" : ""} ${h === "pts" || h === "raptor" || h === "season" ? "font-semibold text-ink" : "font-medium text-ink-2"}`}>{h}</EvidenceTh>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {arc.map((row, rowIndex) => (
                    <tr
                      key={row.season}
                      className={`cursor-pointer hover:bg-field [&>td]:border-b [&>td]:border-line/40 [&>td+td]:border-l [&>td+td]:border-line/25 ${selectedSeason === row.season ? "bg-accent/10" : ""}`}
                      onClick={() => setSelectedSeason(row.season)}
                    >
                      <EvidenceTd className=" px-2 py-1 text-ink">
                        <button
                          type="button"
                          className="font-medium text-ink underline-offset-2 hover:underline"
                          aria-pressed={selectedSeason === row.season}
                          onClick={() => setSelectedSeason(row.season)}
                        >
                          {row.season}
                        </button>
                      </EvidenceTd>
                      <EvidenceTd className=" px-2 py-1 text-ink-2">
                        {row.team_abbreviation ? (
                          <span className="inline-flex items-center gap-1.5">
                            <TeamDot
                              team={row.team_abbreviation}
                              className={rowIndex === 0 || arc[rowIndex - 1]?.team_abbreviation !== row.team_abbreviation ? undefined : "invisible"}
                            />
                            <span className="tabular-nums text-ink-3">{row.team_abbreviation}</span>
                          </span>
                        ) : "-"}
                      </EvidenceTd>
                      <EvidenceTd numeric className=" px-2 py-1 text-ink-2">{row.gp ?? "-"}</EvidenceTd>
                      <EvidenceTd numeric className=" px-2 py-1 text-ink-2">{fmt(row.min)}</EvidenceTd>
                      <EvidenceTd numeric className=" px-2 py-1 font-semibold text-ink">{fmt(row.pts)}</EvidenceTd>
                      <EvidenceTd numeric className=" px-2 py-1 text-ink-2">{fmt(row.reb)}</EvidenceTd>
                      <EvidenceTd numeric className=" px-2 py-1 text-ink-2">{fmt(row.ast)}</EvidenceTd>
                      <EvidenceTd numeric className=" px-2 py-1 text-ink-2">{row.fg_pct != null ? `${(row.fg_pct * 100).toFixed(1)}` : "-"}</EvidenceTd>
                      <EvidenceTd numeric className=" px-2 py-1 text-ink-2">{row.fg3_pct != null ? `${(row.fg3_pct * 100).toFixed(1)}` : "-"}</EvidenceTd>
                      <EvidenceTd numeric className=" px-2 py-1 font-medium text-ink" title={row.raptor == null ? "impact data unavailable for this season" : undefined}>{fmt(row.raptor)}</EvidenceTd>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
              <ContinuationFade edge="up" visible={seasonLogEdges.up} />
              <ContinuationFade edge="down" visible={seasonLogEdges.down} />
            </div>
          </div>
        )}
      </section>

      {selectedSeason && (
        <section className="mt-3 rounded-control bg-surface p-4 shadow-hairline sm:p-5">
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
                    compare
                  </button>
                )}
                <button
                  type="button"
                  data-testid="unpin"
                  aria-label="unpin"
                  className="text-ink-3 hover:text-ink"
                  onClick={() => setPin(null)}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </span>
            )}
          </div>
          {compsLoading && (
            <div className="mt-2 space-y-2" role="status" aria-label="Loading era comps">
              {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[52px] rounded-lg" />)}
            </div>
          )}
          {compsError && !compsLoading && (
            <DataState tone="error" label={compsError} detail="No substitute data is shown." className="mt-2" />
          )}
          {!compsLoading && !compsError && comps?.qualified === false && comps.qualification && (
            <div className="mt-2 border-y border-line/60 py-3 text-ui text-ink-2">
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
                  return <ShapeChart target={tz} comp={pinZ} features={features} labels={labels} compName={`pinned ${pin.player} ${pin.season}`} targetName={`${player} ${selectedSeason}`} mode="pin" />;
                }
                if (!active?.z) return null;
                return <ShapeChart target={tz} comp={active.z} features={features} labels={labels} compName={`${active.PLAYER} ${active.season}`} targetName={`${player} ${selectedSeason}`} />;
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
                    className={`py-2.5 ${i > 0 ? "border-t border-line/60" : ""} ${i === selectedComp ? "bg-field" : ""} rounded-md px-2 -mx-2`}
                  >
                    <div className="flex items-center justify-between gap-2 text-ui">
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left text-ink"
                        onClick={() => setSelectedComp(i)}
                        aria-pressed={i === selectedComp}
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
                      <span className="w-12 shrink-0 text-right tabular-nums font-medium text-ink">
                        {comp.similarity?.toFixed(1)}
                      </span>
                      <button
                        type="button"
                        data-testid={i === 0 ? "walk-comp" : undefined}
                        className=" text-meta text-accent underline-offset-2 hover:underline"
                        onClick={() => walkTo(comp.PLAYER, comp.season)}
                      >
                        open
                      </button>
                    </div>
                    {i === selectedComp && comp.drivers && comp.drivers.length > 0 && (
                      <div className="mt-1 space-y-0.5 pl-8">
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

      <section className="mt-2 rounded-control bg-surface p-4 shadow-hairline sm:p-5">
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
          <div className="mt-2 grid grid-cols-1 gap-x-10 border-t border-line/60 pt-1 sm:grid-cols-2 xl:grid-cols-3 xl:gap-x-12">
            {leaders.rows.map((row) => (
              <div key={row.rank} className="relative flex items-center gap-2 border-b border-line/40 py-1.5 text-ui">
                <span className="relative w-5 shrink-0 text-meta font-medium tabular-nums text-ink-2">{row.rank}</span>
                <Headshot id={row.player_id} size={22} />
                <span className="relative min-w-0 flex-1 truncate font-medium text-ink">{row.player}</span>
                <span className="relative w-10 shrink-0 text-right tabular-nums font-medium text-ink">{row.value}</span>
                <span className="relative w-14 shrink-0 text-right text-meta tabular-nums text-ink-3">{row.z > 0 ? "+" : ""}{row.z} z</span>
              </div>
            ))}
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
  );
}
