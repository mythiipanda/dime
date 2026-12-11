"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Info, Search } from "lucide-react";
import { Skeleton } from "@/components/ds/Skeleton";
import { DataState } from "@/components/ds/DataState";
import { Button } from "@/components/ds/Button";
import { EvidenceTd, EvidenceTh } from "@/components/ds/EvidenceTable";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import ArtifactChart from "../ArtifactChart";
import { navigateToWarehouseShotChart } from "@/lib/warehouse-handoff";
import { TeamDot } from "../TeamDot";
import { ContinuationFade, useScrollContinuation } from "../scroll-continuation";
import { compactSeasonLabel } from "./history-shape-chart";
import { CHART_LEGIBILITY, fmt, Headshot } from "./history-shared";
import type { ArcSeason, AskFn, CareerResponse } from "./history-shared";

function CareerStats({ arc }: { arc: ArcSeason[] }) {
  const raptorValues = arc.map((row) => row.raptor).filter((v): v is number => v != null);
  const raptorMean = raptorValues.length ? raptorValues.reduce((sum, v) => sum + v, 0) / raptorValues.length : null;
  const signed = (value: number) => `${value > 0 ? "+" : ""}${value.toFixed(1)}`;
  const shootingRows = arc.filter((row) => row.fg_pct != null && row.fg_pct > 0);
  const shootingGames = shootingRows.reduce((sum, row) => sum + (row.gp ?? 0), 0);
  const careerFg = shootingRows.length
    ? shootingRows.reduce((sum, row) => sum + (row.fg_pct as number) * (row.gp ?? 1), 0) / (shootingGames || shootingRows.length)
    : null;
  const totalGames = arc.reduce((sum, row) => sum + (row.gp ?? 0), 0);
  const cells: { label: string; value: string; unit?: string; detail?: string }[] = [];
  if (careerFg != null) cells.push({ label: "Career shooting", value: `${(careerFg * 100).toFixed(1)}%`, detail: "field goals" });
  if (raptorMean != null) cells.push({ label: "Career RAPTOR", value: signed(raptorMean), detail: "per 100 possessions" });
  if (totalGames > 0) cells.push({ label: "Games played", value: totalGames.toLocaleString("en-US") });
  if (!cells.length) return null;
  return (
    <dl className={`mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-line/60 pt-2.5 ${cells.length >= 4 ? "sm:grid-cols-4" : cells.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
      {cells.map((cell, index) => (
        <div key={cell.label} className={`min-w-0 py-0.5 ${index ? "sm:border-l sm:border-line/60 sm:pl-6" : ""}`}>
          <dt className="text-meta font-medium text-ink-3">{cell.label}</dt>
          <dd className="mt-1 font-head text-lg font-bold leading-none tabular-nums text-ink sm:text-xl">
            {cell.value}
            {cell.unit && <span className="ml-1 text-ui font-semibold text-ink-3">{cell.unit}</span>}
          </dd>
          {cell.detail && <dd className="mt-1 text-meta tabular-nums text-ink-3">{cell.detail}</dd>}
        </div>
      ))}
    </dl>
  );
}

function CareerHeader({ player, career, arc, headshotId, selectedSeason, onAsk, query, onQueryChange, onPlayer }: {
  player: string;
  career: CareerResponse | null;
  arc: ArcSeason[];
  headshotId: number | null | undefined;
  selectedSeason: string | null;
  onAsk?: AskFn;
  query: string;
  onQueryChange: (value: string) => void;
  onPlayer: (name: string) => void;
}) {
  const firstSeason = arc[0]?.season ?? "";
  const lastSeason = arc[arc.length - 1]?.season ?? "";
  const tenure = firstSeason && lastSeason ? `${firstSeason} → ${lastSeason}` : firstSeason;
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
  return (
    <div className="border-b border-line/60 pb-3">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-72 items-start gap-4">
          <Headshot id={headshotId} size={64} crop="square" />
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
            {tenure && (
              <p className="mt-1.5 text-meta tabular-nums text-ink-3">
                {arc.length} seasons · {tenure}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {onAsk && (
            <Button variant="secondary" size="sm" onClick={analyzeArc}>
              Analyze arc
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={() => navigateToWarehouseShotChart(player)}>
            Shot chart
          </Button>
          <form
            role="search"
            aria-label="Switch player"
            className="relative flex items-center max-sm:w-full"
            onSubmit={(e) => {
              e.preventDefault();
              if (query.trim()) {
                onPlayer(query.trim());
                onQueryChange("");
              }
            }}
          >
            <Search size={14} className="pointer-events-none absolute left-3 text-ink-3" aria-hidden="true" />
            <input
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder="Search players"
              aria-label="Search players"
              className="h-8 w-[172px] rounded-full border border-line-strong bg-field pl-8 pr-3 text-ui text-ink shadow-inset-field transition-colors placeholder:text-ink-3 hover:border-[var(--control-edge)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent max-sm:w-full"
            />
          </form>
        </div>
      </div>
      <CareerStats arc={arc} />
    </div>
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

const CHART_PNG_TOKENS = ["--ink", "--ink-2", "--ink-3", "--surface", "--line", "--line-strong", "--line-soft", "--grid-line", "--field", "--orange"];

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
    ? [{ index: raptorPeakIdx, text: `Career-high ${fmt(raptorRows[raptorPeakIdx]?.raptor)}` }]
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
  return (
    <div ref={chartsRef} className="mt-4 space-y-4">
      <div className={CHART_LEGIBILITY}>
        <div className="flex items-center justify-between gap-3 px-2.5">
          <h3 className="min-w-0 text-ui font-semibold text-ink">
            Scoring <span className="font-normal text-ink-3">· points per game</span>
          </h3>
          <button
            type="button"
            className="icon-button -my-1 shrink-0"
            aria-label="Download career trajectory charts as PNG"
            title="Download charts as PNG"
            onClick={exportTrajectory}
          >
            <Download size={14} aria-hidden="true" />
          </button>
        </div>
        <ArtifactChart
          series={[{ name: "Points per game", values: ptsRows.map((row) => row.pts) }]}
          xLabels={ptsSeasons.map(compactSeasonLabel)}
          title="Scoring trajectory"
          height={176}
          exportable={false}
          hideLegend
          inlineMarkLabels
          anchoredAnnotations
          fitYDomain
          activeIndex={ptsActiveIndex}
          onPointClick={selectPtsPoint}
          marks={avgPts != null ? [{ value: Math.round(avgPts * 10) / 10, label: `Career average ${avgPts.toFixed(1)}` }] : []}
          annotations={ptsAnnotations}
        />
      </div>
      {raptorRows.length > 0 && (
        <div className={CHART_LEGIBILITY}>
          <div className="flex items-center gap-1.5 px-2.5">
            <h3 className="text-ui font-semibold text-ink">RAPTOR impact</h3>
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="About RAPTOR impact"
                  className="inline-flex size-5 items-center justify-center rounded-full text-ink-3 transition-colors duration-150 hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <Info size={12} aria-hidden="true" />
                </button>
              </PopoverTrigger>
              <PopoverContent className="text-meta leading-relaxed text-ink-2">
                RAPTOR (FiveThirtyEight): estimated total impact in points per 100 possessions vs league average (0). Historical coverage ends with the 2022-23 season.
              </PopoverContent>
            </Popover>
          </div>
          <ArtifactChart
            series={[{ name: "RAPTOR impact", values: raptorRows.map((row) => Math.round((row.raptor as number) * 10) / 10) }]}
            xLabels={raptorSeasons.map(compactSeasonLabel)}
            title="RAPTOR impact trajectory"
            height={132}
            exportable={false}
            hideLegend
            inlineMarkLabels
            anchoredAnnotations
            includeZeroY
            activeIndex={raptorActiveIndex}
            onPointClick={selectRaptorPoint}
            marks={[{ value: 0, label: "League average 0" }]}
            annotations={raptorAnnotations}
          />
        </div>
      )}
    </div>
  );
}

function SeasonScrubber({ arc, selectedSeason, onSelectSeason }: {
  arc: ArcSeason[];
  selectedSeason: string | null;
  onSelectSeason: (season: string) => void;
}) {
  if (arc.length < 2) return null;
  return (
    <div className="mt-5 border-t border-line/60 pt-3">
      <div className="flex items-center gap-3">
        <span className="shrink-0 text-meta font-medium text-ink-3" aria-hidden="true">Compare a season</span>
        <div className="flex min-w-0 items-center gap-1 overflow-x-auto overscroll-x-contain pb-1 [scrollbar-width:thin]" role="group" aria-label="Compare a season">
          {arc.map((row) => {
            const active = selectedSeason === row.season;
            return (
              <button
                key={row.season}
                type="button"
                aria-pressed={active}
                title={row.season}
                onClick={() => onSelectSeason(row.season)}
                className={`shrink-0 rounded-full border px-2.5 py-1 text-meta tabular-nums transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${active ? "border-transparent bg-[var(--accent-ink)] font-semibold text-[var(--page)]" : "border-line bg-field text-ink-2 hover:border-line-strong hover:text-ink"}`}
              >
                {compactSeasonLabel(row.season)}
              </button>
            );
          })}
        </div>
      </div>
    </div>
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
      <div className={`flex items-baseline justify-between gap-2 ${arc.length < 2 ? "mt-3 border-t border-line/60 pt-2.5" : "mt-2.5"}`}>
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
        <table className="w-full min-w-[560px] table-fixed border-separate border-spacing-0 text-ui">
          <colgroup>
            <col style={{ width: "16%" }} />
            <col style={{ width: "12%" }} />
            <col style={{ width: "7%" }} />
            <col style={{ width: "9%" }} />
            <col style={{ width: "11%" }} />
            <col style={{ width: "8%" }} />
            <col style={{ width: "8%" }} />
            <col style={{ width: "9%" }} />
            <col style={{ width: "9%" }} />
            <col style={{ width: "11%" }} />
          </colgroup>
          <thead>
            <tr>
              {["Season", "Team", "GP", "MIN", "PTS", "REB", "AST", "FG%", "3P%", "RAPTOR"].map((h) => (
                <EvidenceTh numeric={h !== "Season" && h !== "Team"} key={h} className={`sticky top-0 z-[5] border-b border-line bg-surface px-2 py-1.5 text-meta tracking-wide ${h === "PTS" || h === "RAPTOR" || h === "Season" ? "font-semibold text-ink" : "font-medium text-ink-2"}`}>{h}</EvidenceTh>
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
                <EvidenceTd className={` px-2 py-1.5 text-ink ${selectedSeason === row.season ? "border-l-2 border-l-[var(--accent-ink)] pl-1.5" : ""}`}>
                  <button
                    type="button"
                    className="font-semibold text-ink underline-offset-2 hover:underline"
                    aria-pressed={selectedSeason === row.season}
                    onClick={() => onSelectSeason(row.season)}
                  >
                    {row.season}
                  </button>
                </EvidenceTd>
                <EvidenceTd className=" px-2 py-1.5 text-ink-2">
                  {row.team_abbreviation ? (
                    rowIndex > 0 && arc[rowIndex - 1]?.team_abbreviation === row.team_abbreviation ? null : (
                      <span className="inline-flex items-center gap-1.5">
                        <TeamDot team={row.team_abbreviation} />
                        <span className="tabular-nums text-ink-2">{row.team_abbreviation}</span>
                      </span>
                    )
                  ) : "-"}
                </EvidenceTd>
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
        <ContinuationFade edge="up" visible={seasonLogEdges.up} />
        <ContinuationFade edge="down" visible={seasonLogEdges.down} />
      </div>
    </>
  );
}

export function CareerSection({ player, career, careerLoading, careerError, resolvedPlayerId, selectedSeason, onSelectSeason, onAsk, query, onQueryChange, onPlayer }: {
  player: string;
  career: CareerResponse | null;
  careerLoading: boolean;
  careerError: string | null;
  resolvedPlayerId: number | null;
  selectedSeason: string | null;
  onSelectSeason: (season: string) => void;
  onAsk?: AskFn;
  query: string;
  onQueryChange: (value: string) => void;
  onPlayer: (name: string) => void;
}) {
  const arc = career?.rows ?? [];
  return (
    <section className="rounded-control bg-surface p-4 shadow-hairline sm:px-5 sm:py-4">
      {arc.length === 0 && (
        <form
          className="flex flex-wrap items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (query.trim()) onPlayer(query.trim());
          }}
        >
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Search players"
            aria-label="Search players"
            className="h-8 w-0 min-w-[140px] flex-1 rounded-full border border-line-strong bg-field px-3.5 text-ui text-ink shadow-inset-field transition-colors placeholder:text-ink-3 hover:border-[var(--control-edge)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          />
          <Button type="submit" variant="secondary" size="sm">
            Career arc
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
        <DataState tone="error" label={careerError} className="mt-3" />
      )}

      {!careerLoading && !careerError && arc.length > 0 && (
        <div className="mt-3">
          <CareerHeader
            player={player}
            career={career}
            arc={arc}
            headshotId={resolvedPlayerId ?? career?.meta?.player_id}
            selectedSeason={selectedSeason}
            onAsk={onAsk}
            query={query}
            onQueryChange={onQueryChange}
            onPlayer={onPlayer}
          />
          <TrajectoryCharts arc={arc} player={player} selectedSeason={selectedSeason} onSelectSeason={onSelectSeason} />
          <SeasonScrubber arc={arc} selectedSeason={selectedSeason} onSelectSeason={onSelectSeason} />
          <SeasonLog arc={arc} player={player} selectedSeason={selectedSeason} onSelectSeason={onSelectSeason} />
        </div>
      )}
    </section>
  );
}
