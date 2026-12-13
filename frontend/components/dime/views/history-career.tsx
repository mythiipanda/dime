"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronsUpDown, ArrowRight, Download, Info } from "lucide-react";
import { Skeleton } from "@/components/ds/Skeleton";
import { DataState } from "@/components/ds/DataState";
import { Button } from "@/components/ds/Button";
import { EvidenceTd, EvidenceTh } from "@/components/ds/EvidenceTable";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import ArtifactChart from "../ArtifactChart";
import PlayerSearch from "../PlayerSearch";
import { navigateToWarehouseShotChart } from "@/lib/warehouse-handoff";
import { liftTeamColor, teamColor } from "@/lib/team-colors";
import { ContinuationFade, useScrollContinuation } from "../scroll-continuation";
import { compactSeasonLabel } from "./history-shape-chart";
import { careerPeak, CHART_LEGIBILITY, fmt, Headshot, metricPeak } from "./history-shared";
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

function PlayerSwitch({ onPlayer }: { onPlayer: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="quiet"
          size="sm"
          aria-label="Switch player"
          title="Switch player"
          className="h-7 w-7 px-0 text-ink-3 hover:text-ink max-md:h-11 max-md:w-11"
        >
          <ChevronsUpDown size={13} aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 max-w-[calc(100vw-2rem)]">
        <PlayerSearch
          id="history-player-search"
          inputLabel="Search players"
          placeholder="Search players"
          wide
          onPick={(picked) => {
            setOpen(false);
            onPlayer(picked.full_name);
          }}
        />
      </PopoverContent>
    </Popover>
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
  const tenure = firstSeason && lastSeason && firstSeason !== lastSeason ? `${firstSeason} → ${lastSeason}` : firstSeason;
  const totalGames = arc.reduce((sum, row) => sum + (row.gp ?? 0), 0);
  const careerFacts = [
    arc.length ? `${arc.length} ${arc.length === 1 ? "season" : "seasons"}` : "",
    totalGames ? `${totalGames.toLocaleString("en-US")} ${totalGames === 1 ? "game" : "games"}` : "",
    tenure,
  ].filter(Boolean);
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
  const countingRowsComplete = arc.length > 0 && arc.every((row) => row.pts != null && row.gp != null);
  const careerPoints = countingRowsComplete ? arc.reduce((sum, row) => sum + (row.pts ?? 0) * (row.gp ?? 0), 0) : 0;
  const peak = careerPeak(arc);
  const heroStats: { value: string; label: string; approximate?: boolean }[] = [];
  if (careerPoints >= 1) {
    heroStats.push({
      value: Number(careerPoints.toPrecision(3)).toLocaleString("en-US"),
      label: "career points",
      approximate: true,
    });
  }
  if (peak) {
    const noun = peak.metric === "raptor" ? "RAPTOR" : "scoring";
    if (peak.tiedSeasons.length > 1) {
      const shown = peak.tiedSeasons.slice(0, 2).map(compactSeasonLabel).join(" · ");
      const overflow = peak.tiedSeasons.length > 2 ? ` +${peak.tiedSeasons.length - 2}` : "";
      heroStats.push({ value: `${shown}${overflow}`, label: `peak ${noun} seasons` });
    } else {
      heroStats.push({ value: peak.season, label: `peak ${noun} season` });
    }
  }
  const displayName = career?.meta?.player ?? player;
  return (
    <header>
      <div className="flex flex-wrap items-center gap-x-7 gap-y-4">
        <Headshot id={headshotId} name={displayName} size={72} crop="square" team={team} eager />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-head text-title font-bold leading-none tracking-tight text-ink">
            <span className="min-w-0 truncate">{displayName}</span>
            {team && <TeamPill team={team} />}
            <PlayerSwitch onPlayer={onPlayer} />
          </div>
          {careerFacts.length > 0 && (
            <p className="mt-1.5 text-meta tabular-nums text-ink-3">
              {careerFacts.map((fact, index) => (
                <span key={fact}>
                  {index > 0 ? <span aria-hidden="true"> · </span> : null}
                  <span className="whitespace-nowrap">{fact}</span>
                </span>
              ))}
            </p>
          )}
          {heroStats.length > 0 && (
            <div className="mt-3.5 flex flex-wrap gap-x-8 gap-y-2.5">
              {heroStats.map((stat) => (
                <div key={stat.label}>
                  <p className="font-head text-lg font-bold leading-none tabular-nums tracking-tight text-ink">
                    {stat.approximate ? <span className="mr-0.5 font-semibold text-ink-3">≈</span> : null}
                    {stat.value}
                  </p>
                  <p className="mt-1 whitespace-nowrap text-meta text-ink-3">{stat.label}</p>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-1 max-md:ml-0">
          {onAsk && (
            <Button variant="quiet" size="sm" onClick={analyzeArc} className="h-8 max-md:h-11">
              Ask about this arc
            </Button>
          )}
          <Button variant="quiet" size="sm" onClick={() => navigateToWarehouseShotChart(player)} className="h-8 gap-1.5 max-md:h-11">
            Shot chart
            <ArrowRight size={13} aria-hidden="true" />
          </Button>
        </div>
      </div>
    </header>
  );
}

function peakAnnotations(rows: ArcSeason[], key: "pts" | "raptor", prefix: string): { index: number; text: string }[] {
  const peak = metricPeak(rows, key);
  if (peak.index < 0) return [];
  const tie = peak.indexes.length === 2 ? " · tied" : peak.indexes.length > 2 ? ` · ×${peak.indexes.length}` : "";
  return [{ index: peak.index, text: `${prefix} ${fmt(peak.value)}${tie}` }];
}

function peakMarkerCss(scopeClass: string, indexes: number[]): string {
  if (!indexes.length) return "";
  const selectors = indexes.map((index) => `.${scopeClass} .artifact-chart-point[data-point-index="${index}"]:not([aria-pressed="true"]) circle:last-of-type`).join(",");
  return `${selectors} { fill: var(--surface); stroke: var(--ink); stroke-width: 2px; }`;
}

const CHART_PNG_TOKENS = ["--ink", "--ink-2", "--ink-3", "--surface", "--line", "--line-strong", "--line-soft", "--grid-line", "--field", "--orange", "--accent-ink"];

function syncPointMarkerPaint(source: SVGSVGElement, clone: SVGElement) {
  const sourceCircles = Array.from(source.querySelectorAll(".artifact-chart-point circle"));
  const cloneCircles = Array.from(clone.querySelectorAll(".artifact-chart-point circle"));
  sourceCircles.forEach((circle, index) => {
    const target = cloneCircles[index];
    if (!target) return;
    const computed = window.getComputedStyle(circle);
    for (const property of ["fill", "stroke", "stroke-width", "stroke-opacity"]) {
      const value = computed.getPropertyValue(property);
      if (value) target.setAttribute(property, value);
    }
  });
}

function serializeChartSvg(svg: SVGSVGElement): Promise<{ img: HTMLImageElement; width: number; height: number } | null> {
  return new Promise((resolve) => {
    const box = svg.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) {
      resolve(null);
      return;
    }
    const clone = svg.cloneNode(true) as SVGElement;
    syncPointMarkerPaint(svg, clone);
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
  const ptsPeak = metricPeak(ptsRows, "pts");
  const raptorPeak = metricPeak(raptorRows, "raptor");
  const ptsAnnotations = peakAnnotations(ptsRows, "pts", "Career-high");
  const raptorAnnotations = peakAnnotations(raptorRows, "raptor", "Peak RAPTOR");
  const exportTrajectory = () => {
    const slug = player.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "player";
    exportChartStackPng(chartsRef.current, `${slug}-career-trajectory.png`);
  };
  const ptsActiveIndex = selectedSeason ? ptsRows.findIndex((row) => row.season === selectedSeason) : -1;
  const raptorActiveIndex = selectedSeason ? raptorRows.findIndex((row) => row.season === selectedSeason) : -1;
  const lastRaptorRow = raptorRows.length ? raptorRows[raptorRows.length - 1] : null;
  const raptorEndsEarly = lastRaptorRow != null && arc.some((row) => row.raptor == null && row.end_year > lastRaptorRow.end_year);
  const selectPtsPoint = (index: number) => {
    const season = ptsRows[index]?.season;
    if (season) onSelectSeason(season);
  };
  const selectRaptorPoint = (index: number) => {
    const season = raptorRows[index]?.season;
    if (season) onSelectSeason(season);
  };
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <h3 className="font-head text-lg font-bold tracking-tight text-ink">Career trajectory</h3>
        <div className="flex items-center gap-0.5">
          {raptorRows.length > 0 && (
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="quiet" size="sm" aria-label="Metric definitions" title="Metric definitions" className="h-8 w-8 px-0 text-ink-3 hover:text-ink max-md:h-11 max-md:w-11">
                  <Info size={14} aria-hidden="true" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="text-meta leading-relaxed text-ink-2">
                RAPTOR (FiveThirtyEight): estimated total impact in points per 100 possessions vs league average (0).
              </PopoverContent>
            </Popover>
          )}
          <Button variant="quiet" size="sm" onClick={exportTrajectory} aria-label="Download career trajectory as PNG" title="Download PNG" className="h-8 w-8 px-0 text-ink-3 hover:text-ink max-md:h-11 max-md:w-11">
            <Download size={14} aria-hidden="true" />
          </Button>
        </div>
      </div>
      <div ref={chartsRef} className={`mt-3 grid gap-x-8 gap-y-5 ${raptorRows.length ? "lg:grid-cols-2" : "lg:max-w-[42rem]"}`}>
        <div className={`history-scoring-peaks ${CHART_LEGIBILITY}`}>
          <style>{peakMarkerCss("history-scoring-peaks", ptsPeak.indexes)}</style>
          <h3 className="text-ui font-semibold text-ink">
            Scoring <span className="font-normal text-ink-3">· points per game</span>
          </h3>
          <ArtifactChart
            series={[{ name: "Points per game", values: ptsRows.map((row) => row.pts), tone: "ink" }]}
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
            metadataLabels
            activeIndex={ptsActiveIndex}
            onPointClick={selectPtsPoint}
            marks={avgPts != null ? [{ value: Math.round(avgPts * 10) / 10, label: `Career average ${avgPts.toFixed(1)}` }] : []}
            annotations={ptsAnnotations}
          />
        </div>
        {raptorRows.length > 0 && (
          <div className={`history-raptor-peaks ${CHART_LEGIBILITY}`}>
            <style>{peakMarkerCss("history-raptor-peaks", raptorPeak.indexes)}</style>
            <h3 className="text-ui font-semibold text-ink">RAPTOR impact</h3>
            <ArtifactChart
              series={[{ name: "RAPTOR impact", values: raptorRows.map((row) => Math.round((row.raptor as number) * 10) / 10), tone: "ink" }]}
              xLabels={raptorSeasons.map(compactSeasonLabel)}
              title="RAPTOR impact trajectory"
              height={216}
              exportable={false}
              hideLegend
              inlineMarkLabels
              anchoredAnnotations
              fitYDomain
              flush
              includeDataTable={false}
              metadataLabels
              activeIndex={raptorActiveIndex}
              onPointClick={selectRaptorPoint}
              marks={[{ value: 0, label: "League average" }]}
              annotations={raptorAnnotations}
            />
          </div>
        )}
      </div>
      {raptorEndsEarly && lastRaptorRow && (
        <p className="mt-3 text-meta text-ink-3">
          RAPTOR discontinued after {lastRaptorRow.season}. Later seasons have no impact data.
        </p>
      )}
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
  return (
    <>
      <h3 className="text-ui font-semibold tracking-tight text-ink">Season log</h3>
      <div className="relative mt-3">
        <div
          ref={setSeasonLogEl}
          role="region"
          aria-label={`${player} career season table`}
          tabIndex={0}
          className="overflow-auto overscroll-y-contain pb-1 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
          style={{ maxHeight: seasonLogMaxH ?? 288 }}
        >
        <table className="w-full min-w-[640px] table-fixed border-separate border-spacing-0 text-ui">
          <colgroup>
            <col style={{ width: "4.75rem" }} />
            <col style={{ width: "3rem" }} />
            <col style={{ width: "2.5rem" }} />
            <col style={{ width: "2.9rem" }} />
            <col style={{ width: "2.9rem" }} />
            <col style={{ width: "2.9rem" }} />
            <col style={{ width: "2.9rem" }} />
            <col style={{ width: "3.1rem" }} />
            <col style={{ width: "3.1rem" }} />
            <col style={{ width: "4rem" }} />
          </colgroup>
          <thead>
            <tr>
              {["Season", "Team", "GP", "MIN", "PTS", "REB", "AST", "FG%", "3P%", "RAPTOR"].map((h) => (
                <EvidenceTh numeric={h !== "Season" && h !== "Team"} key={h} className={`sticky top-0 ${h === "Season" ? "left-0 z-[10]" : "z-[5]"} border-b border-line bg-surface px-2 py-1.5 text-meta tracking-wide ${h === "PTS" || h === "RAPTOR" || h === "Season" ? "font-semibold text-ink" : "font-medium text-ink-2"}`}>{h}</EvidenceTh>
              ))}
            </tr>
          </thead>
          <tbody>
            {arc.map((row, rowIndex) => (
              <tr
                key={row.season}
                tabIndex={0}
                aria-current={selectedSeason === row.season ? "true" : undefined}
                className={`group cursor-pointer transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent [&>td]:border-b [&>td]:border-line/40 ${selectedSeason === row.season ? "bg-accent-tint" : "hover:bg-field"}`}
                onClick={() => onSelectSeason(row.season)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" && event.key !== " ") return;
                  event.preventDefault();
                  onSelectSeason(row.season);
                }}
              >
                <EvidenceTd
                  className={`sticky left-0 z-[4] whitespace-nowrap bg-surface px-2 py-1.5 text-ink transition-colors duration-150 motion-reduce:transition-none group-hover:bg-field ${selectedSeason === row.season ? "border-l-2 border-l-[var(--accent-ink)] pl-1.5" : ""}`}
                  style={selectedSeason === row.season ? { backgroundColor: "var(--surface)", backgroundImage: "linear-gradient(var(--accent-tint), var(--accent-tint))" } : undefined}
                >
                  <span className="font-semibold">{row.season}</span>
                </EvidenceTd>
                <EvidenceTd className="whitespace-nowrap px-2 py-1.5">
                  {row.team_abbreviation ? (
                    <span className={`tabular-nums ${rowIndex > 0 && arc[rowIndex - 1]?.team_abbreviation === row.team_abbreviation ? "text-ink-3" : "text-ink-2"}`}>{row.team_abbreviation}</span>
                  ) : "-"}
                </EvidenceTd>
                <EvidenceTd numeric className=" px-2 py-1.5 text-ink-2">{row.gp ?? "-"}</EvidenceTd>
                <EvidenceTd numeric className=" px-2 py-1.5 text-ink-2">{fmt(row.min)}</EvidenceTd>
                <EvidenceTd numeric className=" px-2 py-1.5 font-semibold text-ink">{fmt(row.pts)}</EvidenceTd>
                <EvidenceTd numeric className=" px-2 py-1.5 text-ink-2">{fmt(row.reb)}</EvidenceTd>
                <EvidenceTd numeric className=" px-2 py-1.5 text-ink-2">{fmt(row.ast)}</EvidenceTd>
                <EvidenceTd numeric className=" px-2 py-1.5 text-ink-2">{row.fg_pct != null ? `${(row.fg_pct * 100).toFixed(1)}` : "-"}</EvidenceTd>
                <EvidenceTd numeric className=" px-2 py-1.5 text-ink-2">{row.fg3_pct != null ? `${(row.fg3_pct * 100).toFixed(1)}` : "-"}</EvidenceTd>
                <EvidenceTd numeric className=" px-2 py-1.5 font-semibold text-ink">{fmt(row.raptor)}</EvidenceTd>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        <ContinuationFade edge="up" visible={seasonLogEdges.up} tone="surface" />
        <ContinuationFade edge="down" visible={seasonLogEdges.down} tone="surface" />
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
          <div className="mt-5 rounded-control bg-surface px-4 py-4 shadow-hairline sm:px-5">
            <SeasonLog arc={arc} player={player} selectedSeason={selectedSeason} onSelectSeason={onSelectSeason} />
          </div>
        </>
      )}
    </section>
  );
}
