"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Download, Info } from "lucide-react";
import { Skeleton } from "@/components/ds/Skeleton";
import { DataState } from "@/components/ds/DataState";
import { Button } from "@/components/ds/Button";
import { EvidenceTd, EvidenceTh } from "@/components/ds/EvidenceTable";
import { Select } from "@/components/ds/Select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import ArtifactChart from "../ArtifactChart";
import PlayerSearch from "../PlayerSearch";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { navigateToWarehouseShotChart } from "@/lib/warehouse-handoff";
import { liftTeamColor, teamColor } from "@/lib/team-colors";
import { TeamDot } from "../TeamDot";
import { ContinuationFade, useScrollContinuation } from "../scroll-continuation";
import { compactSeasonLabel } from "./history-shape-chart";
import { CHART_LEGIBILITY, fmt, Headshot } from "./history-shared";
import type { ArcSeason, AskFn, CareerResponse } from "./history-shared";

function TeamPill({ team }: { team: string }) {
  const color = teamColor(team);
  if (!color) return <span className="font-head text-ui font-semibold text-ink-3">{team}</span>;
  const style = {
    "--team-pill-text": `color-mix(in srgb, ${color} 62%, var(--ink))`,
    "--team-pill-text-dark": `color-mix(in srgb, ${liftTeamColor(color)} 82%, var(--ink))`,
    backgroundColor: `color-mix(in srgb, ${color} 12%, transparent)`,
  } as CSSProperties;
  return (
    <span
      className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 font-head text-meta font-bold tabular-nums tracking-wide text-[var(--team-pill-text)] dark:text-[var(--team-pill-text-dark)]"
      style={style}
    >
      {team}
    </span>
  );
}

function CareerStats({ arc }: { arc: ArcSeason[] }) {
  const raptorRows = arc.filter((row) => row.raptor != null);
  const raptorMean = raptorRows.length ? raptorRows.reduce((sum, row) => sum + (row.raptor as number), 0) / raptorRows.length : null;
  const signed = (value: number) => `${value > 0 ? "+" : ""}${value.toFixed(1)}`;
  const shootingRows = arc.filter((row) => row.fg_pct != null && row.fg_pct > 0);
  const shootingGames = shootingRows.reduce((sum, row) => sum + (row.gp ?? 0), 0);
  const careerFg = shootingRows.length
    ? shootingRows.reduce((sum, row) => sum + (row.fg_pct as number) * (row.gp ?? 1), 0) / (shootingGames || shootingRows.length)
    : null;
  if (careerFg == null && raptorMean == null) return null;
  let raptorNote: string | null = null;
  if (raptorMean != null) {
    const firstSeason = raptorRows[0]?.season ?? "";
    const lastSeason = raptorRows[raptorRows.length - 1]?.season ?? "";
    const range = firstSeason === lastSeason ? firstSeason : `${firstSeason}–${lastSeason}`;
    raptorNote = raptorRows.length === arc.length
      ? "Per 100 possessions vs league average"
      : `${raptorRows.length === 1 ? "One-season" : `${raptorRows.length}-season`} mean (${range}) · per 100 possessions vs league average`;
  }
  return (
    <div className="min-w-0 md:col-span-1 xl:col-span-4">
      <dl className="flex flex-wrap items-start gap-x-7 gap-y-3">
        {raptorMean != null && (
          <div className="min-w-0 max-w-56">
            <dt className="whitespace-nowrap text-ui font-medium text-ink-2">Career RAPTOR</dt>
            <dd className="mt-1 font-head text-xl font-bold leading-none tracking-tight tabular-nums text-ink">
              {signed(raptorMean)}
            </dd>
            {raptorNote && <dd className="mt-1 text-meta font-normal leading-snug text-ink-3">{raptorNote}</dd>}
          </div>
        )}
        {careerFg != null && (
          <div className="w-24 shrink-0">
            <dt className="whitespace-nowrap text-ui font-medium text-ink-2">Career FG%</dt>
            <dd className="mt-1 font-head text-lg font-semibold leading-none tracking-tight tabular-nums text-ink">
              {(careerFg * 100).toFixed(1)}%
            </dd>
          </div>
        )}
      </dl>
    </div>
  );
}

function CareerHeader({ player, career, arc, headshotId, selectedSeason, onAsk, onPlayer }: {
  player: string;
  career: CareerResponse | null;
  arc: ArcSeason[];
  headshotId: number | null | undefined;
  selectedSeason: string | null;
  onAsk?: AskFn;
  onPlayer: (name: string) => void;
}) {
  const firstSeason = arc[0]?.season ?? "";
  const lastSeason = arc[arc.length - 1]?.season ?? "";
  const tenure = firstSeason && lastSeason ? `${firstSeason} → ${lastSeason}` : firstSeason;
  const totalGames = arc.reduce((sum, row) => sum + (row.gp ?? 0), 0);
  const careerFacts = [
    arc.length ? `${arc.length} seasons` : "",
    totalGames ? `${totalGames.toLocaleString("en-US")} games` : "",
    tenure,
  ].filter(Boolean).join(" · ");
  const analyzeArc = () => {
    if (!onAsk) return;
    onAsk(`Break down ${player}'s career arc: the peak, the trajectory, and how the era-relative profile compares.${selectedSeason ? ` Focus on the ${selectedSeason} season.` : ""}`, {
      kind: "career_arc",
      summary: `${player} career arc${selectedSeason ? ` · ${selectedSeason}` : ""}`,
      entities: {
        player,
        ...(selectedSeason ? { season: selectedSeason } : {}),
        seasons: (career?.rows ?? []).map((row) => row.season).filter(Boolean),
      },
    });
  };
  const team = arc[arc.length - 1]?.team_abbreviation;
  return (
    <header>
      <div className="grid gap-x-6 gap-y-4 md:grid-cols-2 xl:grid-cols-12 xl:items-end">
        <div className="flex min-w-0 items-center gap-4 md:col-span-1 xl:col-span-4">
          <Headshot id={headshotId} size={72} crop="square" />
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-head text-title font-bold leading-none tracking-tight text-ink">
              <span className="truncate">{career?.meta?.player ?? player}</span>
              {team && <TeamPill team={team} />}
            </p>
            {careerFacts && (
              <p className="mt-1.5 text-meta tabular-nums text-ink-3">
                {careerFacts}
              </p>
            )}
          </div>
        </div>
        <CareerStats arc={arc} />
        <div className="flex flex-wrap items-center gap-2 md:col-span-2 xl:col-span-4 xl:justify-end">
          <div className="w-[9.5rem] max-w-full max-md:w-full">
            <PlayerSearch
              id="history-player-search"
              inputLabel="Search players"
              placeholder="Search players"
              wide
              triggerClassName="h-8 min-w-0 rounded-control border-line bg-transparent px-3 shadow-none max-md:h-11"
              inputClassName="h-8 max-md:h-11 placeholder:text-ink-3"
              onPick={(picked) => onPlayer(picked.full_name)}
            />
          </div>
          <div className="flex items-center gap-1 max-md:w-full">
            {onAsk && (
              <Button variant="secondary" size="sm" onClick={analyzeArc} className="h-8 max-md:h-11 max-md:flex-1">
                Analyze arc
              </Button>
            )}
            <Button variant="quiet" size="sm" onClick={() => navigateToWarehouseShotChart(player)} className="h-8 text-ink-2 hover:text-ink max-md:h-11 max-md:flex-1">
              Shot chart
            </Button>
          </div>
        </div>
      </div>
    </header>
  );
}

function peakIndex(rows: ArcSeason[], key: "pts" | "raptor"): number {
  let best = -1;
  rows.forEach((row, index) => {
    const value = row[key];
    if (value == null) return;
    if (best < 0 || (rows[best][key] ?? -Infinity) < value) best = index;
  });
  return best;
}

const CHART_PNG_TOKENS = ["--ink", "--ink-2", "--ink-3", "--surface", "--line", "--line-strong", "--line-soft", "--grid-line", "--field", "--orange", "--accent-ink"];

function serializeChartSvg(svg: SVGSVGElement): Promise<{ img: HTMLImageElement; width: number; height: number } | null> {
  return new Promise((resolve) => {
    const box = svg.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) {
      resolve(null);
      return;
    }
    const clone = svg.cloneNode(true) as SVGElement;
    clone.setAttribute("width", String(box.width));
    clone.setAttribute("height", String(box.height));
    const computed = getComputedStyle(svg);
    for (const token of CHART_PNG_TOKENS) {
      const resolved = computed.getPropertyValue(token).trim();
      if (resolved) clone.style.setProperty(token, resolved);
    }
    const xml = new XMLSerializer().serializeToString(clone);
    const img = new Image();
    img.onload = () => resolve({ img, width: box.width, height: box.height });
    img.onerror = () => resolve(null);
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
  });
}

function exportChartStackPng(root: HTMLElement | null, fileName: string) {
  if (!root) return;
  const svgs = Array.from(root.querySelectorAll<SVGSVGElement>("svg.recharts-surface"));
  if (!svgs.length) return;
  const surface = getComputedStyle(root).getPropertyValue("--surface").trim();
  void Promise.all(svgs.map(serializeChartSvg)).then((parts) => {
    const charts = parts.filter((part): part is { img: HTMLImageElement; width: number; height: number } => part != null);
    if (!charts.length) return;
    const pad = 16;
    const gap = 16;
    const width = Math.max(...charts.map((part) => part.width)) + pad * 2;
    const height = charts.reduce((sum, part) => sum + part.height, 0) + gap * (charts.length - 1) + pad * 2;
    const canvas = document.createElement("canvas");
    canvas.width = width * 2;
    canvas.height = height * 2;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(2, 2);
    if (surface) {
      ctx.fillStyle = surface;
      ctx.fillRect(0, 0, width, height);
    }
    let y = pad;
    for (const part of charts) {
      ctx.drawImage(part.img, pad, y, part.width, part.height);
      y += part.height + gap;
    }
    const link = document.createElement("a");
    link.href = canvas.toDataURL("image/png");
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
  });
}

function TrajectoryDataDetails({ arc }: { arc: ArcSeason[] }) {
  return (
    <QuietDetails label="Chart data" className="mt-4">
      <div role="region" aria-label="Chart data records" tabIndex={0} className="overflow-x-auto pb-1 focus-visible:outline-2 focus-visible:outline-accent">
        <table className="w-full border-separate border-spacing-0 text-meta">
          <thead>
            <tr>
              <EvidenceTh className="border-b border-line py-1.5 pr-3 font-medium text-ink-3">Season</EvidenceTh>
              <EvidenceTh numeric className="border-b border-line px-3 py-1.5 font-medium text-ink-3">Points per game</EvidenceTh>
              <EvidenceTh numeric className="border-b border-line py-1.5 pl-3 font-medium text-ink-3">RAPTOR per 100</EvidenceTh>
            </tr>
          </thead>
          <tbody>
            {arc.map((row) => (
              <tr key={row.season}>
                <EvidenceTd className="border-b border-line/50 py-1.5 pr-3 font-semibold text-ink">{row.season}</EvidenceTd>
                <EvidenceTd numeric className="border-b border-line/50 px-3 py-1.5 text-ink-2">{fmt(row.pts)}</EvidenceTd>
                <EvidenceTd numeric className="border-b border-line/50 py-1.5 pl-3 text-ink-2">{fmt(row.raptor)}</EvidenceTd>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </QuietDetails>
  );
}

function TrajectoryControls({ seasonOptions, selectedSeason, onSelectSeason, onExport }: {
  seasonOptions: { value: string; label: string }[];
  selectedSeason: string | null;
  onSelectSeason: (season: string) => void;
  onExport: () => void;
}) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
      <Select
        value={selectedSeason ?? ""}
        onValueChange={onSelectSeason}
        options={seasonOptions}
        placeholder="Compare a season"
        aria-label="Select a season to compare eras"
        className="h-8 w-40 max-w-full max-md:h-11 max-md:flex-1"
      />
      {selectedSeason && (
        <span aria-live="polite" className="text-meta tabular-nums text-[var(--accent-ink)]">
          {selectedSeason} selected
        </span>
      )}
      <Button variant="quiet" size="sm" onClick={onExport} aria-label="Download career trajectory as PNG" title="Download PNG" className="h-8 w-8 px-0 max-md:h-11 max-md:w-11">
        <Download size={14} aria-hidden="true" />
      </Button>
    </div>
  );
}

function TrajectoryCharts({ arc, player, selectedSeason, onSelectSeason }: { arc: ArcSeason[]; player: string; selectedSeason: string | null; onSelectSeason: (season: string) => void }) {
  const chartsRef = useRef<HTMLDivElement | null>(null);
  const ptsRows = arc.filter((row) => row.pts != null);
  const raptorRows = arc.filter((row) => row.raptor != null);
  const careerAvg = (rows: ArcSeason[], key: "pts" | "raptor"): number | null => {
    const values = rows.map((row) => row[key]).filter((v): v is number => v != null);
    return values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
  };
  const avgPts = careerAvg(arc, "pts");
  const ptsSeasons = ptsRows.map((s) => s.season);
  const raptorSeasons = raptorRows.map((s) => s.season);
  const ptsPeakIdx = peakIndex(ptsRows, "pts");
  const raptorPeakIdx = peakIndex(raptorRows, "raptor");
  const ptsAnnotations = ptsPeakIdx >= 0
    ? [{ index: ptsPeakIdx, text: `Career-high ${fmt(ptsRows[ptsPeakIdx]?.pts)}` }]
    : [];
  const raptorAnnotations = raptorPeakIdx >= 0
    ? [{ index: raptorPeakIdx, text: `Peak ${fmt(raptorRows[raptorPeakIdx]?.raptor)}` }]
    : [];
  const exportTrajectory = () => {
    const slug = player.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "player";
    exportChartStackPng(chartsRef.current, `${slug}-career-trajectory.png`);
  };
  const ptsActiveIndex = selectedSeason ? ptsRows.findIndex((row) => row.season === selectedSeason) : -1;
  const raptorActiveIndex = selectedSeason ? raptorRows.findIndex((row) => row.season === selectedSeason) : -1;
  const selectPtsPoint = (index: number) => {
    const season = ptsRows[index]?.season;
    if (season) onSelectSeason(season);
  };
  const selectRaptorPoint = (index: number) => {
    const season = raptorRows[index]?.season;
    if (season) onSelectSeason(season);
  };
  const seasonOptions = [...arc].reverse().map((row) => ({ value: row.season, label: row.season }));
  return (
    <>
      <h3 className="font-head text-lg font-bold tracking-tight text-ink">Career trajectory</h3>
      <TrajectoryControls seasonOptions={seasonOptions} selectedSeason={selectedSeason} onSelectSeason={onSelectSeason} onExport={exportTrajectory} />
      <div ref={chartsRef} className={`mt-3 grid gap-x-8 gap-y-5 ${raptorRows.length ? "lg:grid-cols-2" : "lg:max-w-[42rem]"}`}>
        <div className={CHART_LEGIBILITY}>
          <h3 className="text-ui font-semibold text-ink">
            Scoring <span className="font-normal text-ink-3">· points per game</span>
          </h3>
          <ArtifactChart
            series={[{ name: "Points per game", values: ptsRows.map((row) => row.pts), tone: "accent" }]}
            xLabels={ptsSeasons.map(compactSeasonLabel)}
            title="Scoring trajectory"
            height={216}
            exportable={false}
            hideLegend
            inlineMarkLabels
            anchoredAnnotations
            fitYDomain
            flush
            includeDataTable={false}
            activeIndex={ptsActiveIndex}
            onPointClick={selectPtsPoint}
            marks={avgPts != null ? [{ value: Math.round(avgPts * 10) / 10, label: `Career average ${avgPts.toFixed(1)}` }] : []}
            annotations={ptsAnnotations}
          />
        </div>
        {raptorRows.length > 0 && (
          <div className={CHART_LEGIBILITY}>
            <h3 className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-ui font-semibold text-ink">
              <span className="inline-flex items-center whitespace-nowrap">
                RAPTOR impact
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      aria-label="About RAPTOR impact"
                      className="ml-1 inline-flex size-5 translate-y-0.5 items-center justify-center rounded-full align-baseline text-ink-3 transition-colors duration-150 hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      <Info size={12} aria-hidden="true" />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent className="text-meta leading-relaxed text-ink-2">
                    RAPTOR (FiveThirtyEight): estimated total impact in points per 100 possessions vs league average (0).
                  </PopoverContent>
                </Popover>
              </span>
            </h3>
            <ArtifactChart
              series={[{ name: "RAPTOR impact", values: raptorRows.map((row) => Math.round((row.raptor as number) * 10) / 10), tone: "accent" }]}
              xLabels={raptorSeasons.map(compactSeasonLabel)}
              title="RAPTOR impact trajectory"
              height={216}
              exportable={false}
              hideLegend
              inlineMarkLabels
              anchoredAnnotations
              includeZeroY
              flush
              includeDataTable={false}
              activeIndex={raptorActiveIndex}
              onPointClick={selectRaptorPoint}
              marks={[{ value: 0, label: "League average" }]}
              annotations={raptorAnnotations}
            />
          </div>
        )}
      </div>
      <TrajectoryDataDetails arc={arc} />
    </>
  );
}

function SeasonLog({ arc, player, selectedSeason, onSelectSeason }: {
  arc: ArcSeason[];
  player: string;
  selectedSeason: string | null;
  onSelectSeason: (season: string) => void;
}) {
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
      const budget = 256;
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
  const teamSpans = arc.map((row, index) => {
    if (!row.team_abbreviation) return 1;
    if (index > 0 && arc[index - 1]?.team_abbreviation === row.team_abbreviation) return 0;
    let length = 1;
    for (let next = index + 1; next < arc.length && arc[next]?.team_abbreviation === row.team_abbreviation; next += 1) length += 1;
    return length;
  });
  return (
    <>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-head text-lg font-bold tracking-tight text-ink">Season log</h3>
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
        <table className="w-full min-w-[640px] table-fixed border-separate border-spacing-0 text-ui">
          <colgroup>
            <col style={{ width: "4.75rem" }} />
            <col style={{ width: "4.25rem" }} />
          </colgroup>
          <thead>
            <tr>
              {["Season", "Team", "GP", "MIN", "PTS", "REB", "AST", "FG%", "3P%", "RAPTOR"].map((h) => (
                <EvidenceTh numeric={h !== "Season" && h !== "Team"} key={h} className={`sticky top-0 z-[5] border-b border-line bg-page px-2 py-1.5 text-meta tracking-wide ${h === "PTS" || h === "RAPTOR" || h === "Season" ? "font-semibold text-ink" : "font-medium text-ink-2"}`}>{h}</EvidenceTh>
              ))}
            </tr>
          </thead>
          <tbody>
            {arc.map((row, rowIndex) => (
              <tr
                key={row.season}
                className={`cursor-pointer hover:bg-field [&>td]:border-b [&>td]:border-line/40 ${selectedSeason === row.season ? "bg-accent-tint" : ""}`}
                onClick={() => onSelectSeason(row.season)}
              >
                <EvidenceTd className={` whitespace-nowrap px-2 py-1.5 text-ink ${selectedSeason === row.season ? "border-l-2 border-l-[var(--accent-ink)] pl-1.5" : ""}`}>
                  <button
                    type="button"
                    className={`font-semibold underline-offset-2 hover:underline ${selectedSeason === row.season ? "text-[var(--accent-ink)]" : "text-ink"}`}
                    aria-pressed={selectedSeason === row.season}
                    onClick={() => onSelectSeason(row.season)}
                  >
                    {row.season}
                  </button>
                </EvidenceTd>
                {teamSpans[rowIndex] > 0 && (
                  <EvidenceTd rowSpan={teamSpans[rowIndex]} className="whitespace-nowrap px-2 py-1.5 align-top text-ink-2">
                    {row.team_abbreviation ? (
                      <span className="inline-flex items-center gap-1.5">
                        <TeamDot team={row.team_abbreviation} />
                        <span className="tabular-nums text-ink-2">{row.team_abbreviation}</span>
                      </span>
                    ) : "-"}
                  </EvidenceTd>
                )}
                <EvidenceTd numeric className=" px-2 py-1.5 text-ink-2">{row.gp ?? "-"}</EvidenceTd>
                <EvidenceTd numeric className=" px-2 py-1.5 text-ink-2">{fmt(row.min)}</EvidenceTd>
                <EvidenceTd numeric className=" px-2 py-1.5 font-semibold text-ink">{fmt(row.pts)}</EvidenceTd>
                <EvidenceTd numeric className=" px-2 py-1.5 text-ink-2">{fmt(row.reb)}</EvidenceTd>
                <EvidenceTd numeric className=" px-2 py-1.5 text-ink-2">{fmt(row.ast)}</EvidenceTd>
                <EvidenceTd numeric className=" px-2 py-1.5 text-ink-2">{row.fg_pct != null ? `${(row.fg_pct * 100).toFixed(1)}` : "-"}</EvidenceTd>
                <EvidenceTd numeric className=" px-2 py-1.5 text-ink-2">{row.fg3_pct != null ? `${(row.fg3_pct * 100).toFixed(1)}` : "-"}</EvidenceTd>
                <EvidenceTd numeric className=" px-2 py-1.5 font-semibold text-ink" title={row.raptor == null ? "Impact data unavailable for this season" : undefined}>{fmt(row.raptor)}</EvidenceTd>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        <ContinuationFade edge="up" visible={seasonLogEdges.up} tone="page" />
        <ContinuationFade edge="down" visible={seasonLogEdges.down} tone="page" />
      </div>
    </>
  );
}

export function CareerSection({ player, career, careerLoading, careerError, resolvedPlayerId, selectedSeason, onSelectSeason, onAsk, onPlayer }: {
  player: string;
  career: CareerResponse | null;
  careerLoading: boolean;
  careerError: string | null;
  resolvedPlayerId: number | null;
  selectedSeason: string | null;
  onSelectSeason: (season: string) => void;
  onAsk?: AskFn;
  onPlayer: (name: string) => void;
}) {
  const arc = career?.rows ?? [];
  return (
    <section>
      {arc.length === 0 && !careerLoading && (
        <div className="rounded-control bg-surface p-4 shadow-hairline sm:px-5">
          <PlayerSearch
            id="history-player-empty"
            inputLabel="Search players"
            placeholder="Search a player's career arc"
            wide
            onPick={(picked) => onPlayer(picked.full_name)}
          />
          {careerError && <DataState tone="error" label={careerError} className="mt-3" />}
        </div>
      )}

      {careerLoading && (
        <div role="status" aria-label="Loading the arc">
          <Skeleton className="h-[200px] rounded-lg" />
          <div className="mt-3 space-y-2">
            {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-[18px]" />)}
          </div>
        </div>
      )}
      {!careerLoading && !careerError && arc.length > 0 && (
        <>
          <CareerHeader
            player={player}
            career={career}
            arc={arc}
            headshotId={resolvedPlayerId ?? career?.meta?.player_id}
            selectedSeason={selectedSeason}
            onAsk={onAsk}
            onPlayer={onPlayer}
          />
          <div className="mt-5 rounded-control bg-surface px-4 py-4 shadow-hairline sm:px-5">
            <TrajectoryCharts arc={arc} player={player} selectedSeason={selectedSeason} onSelectSeason={onSelectSeason} />
          </div>
          <div className="mt-5">
            <SeasonLog arc={arc} player={player} selectedSeason={selectedSeason} onSelectSeason={onSelectSeason} />
          </div>
        </>
      )}
    </section>
  );
}
