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
  const average = (key: "pts" | "reb" | "ast"): number | null => {
    const values = arc.map((row) => row[key]).filter((v): v is number => v != null);
    return values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
  };
  const peak = peakIndex(arc, "pts");
  const peakRow = peak >= 0 ? arc[peak] : null;
  const stats: { label: string; value: string }[] = [];
  const pts = average("pts");
  const reb = average("reb");
  const ast = average("ast");
  if (pts != null) stats.push({ label: "PTS", value: pts.toFixed(1) });
  if (reb != null) stats.push({ label: "REB", value: reb.toFixed(1) });
  if (ast != null) stats.push({ label: "AST", value: ast.toFixed(1) });
  if (!stats.length && peakRow?.pts == null) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 max-sm:gap-x-4">
      {stats.length > 0 && (
        <div className="min-w-0">
          <p className="text-meta font-medium text-ink-3">Career averages</p>
          <dl className="mt-1.5 flex items-start gap-x-4 max-sm:gap-x-3.5">
            {stats.map((stat) => (
              <div key={stat.label} className="min-w-0">
                <dt className="text-meta font-medium text-ink-3">{stat.label}</dt>
                <dd className="mt-0.5 font-head text-lg font-bold leading-none tabular-nums text-ink">{stat.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      {peakRow?.pts != null && (
        <span className="inline-flex items-baseline gap-1.5 rounded-full border border-line bg-field px-2.5 py-1 text-meta whitespace-nowrap">
          <span className="font-semibold tabular-nums text-ink">{fmt(peakRow.pts)} pts</span>
          <span className="text-ink-3">career high · {compactSeasonLabel(peakRow.season)}</span>
        </span>
      )}
    </div>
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
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <Headshot id={headshotId} size={72} crop="square" />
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
        <div className="ml-auto max-sm:ml-0 max-sm:w-full">
          <CareerStats arc={arc} />
        </div>
      </div>
      <div className="mt-3.5 flex flex-wrap items-center gap-2">
        {onAsk && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onAsk(
              `Break down ${player}'s career arc: the peak, the trajectory, and how the era-relative profile compares.${selectedSeason ? ` Focus on the ${selectedSeason} season.` : ""}`,
              {
                kind: "career_arc",
                summary: `${player} career arc${selectedSeason ? ` · ${selectedSeason}` : ""}`,
                entities: {
                  player,
                  ...(selectedSeason ? { season: selectedSeason } : {}),
                  seasons: (career?.rows ?? []).map((row) => row.season).filter(Boolean),
                },
              },
            )}
          >
            Ask Dime about this arc
          </Button>
        )}
        <Button variant="secondary" size="sm" onClick={() => navigateToWarehouseShotChart(player)}>
          Shot chart
        </Button>
        <form
          role="search"
          aria-label="Switch player"
          className="relative ml-auto flex items-center max-sm:ml-0 max-sm:w-full"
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
            className="h-8 w-[188px] rounded-full border border-line bg-field pl-8 pr-3 text-ui text-ink placeholder:text-ink-3 focus-visible:outline-2 focus-visible:outline-accent max-sm:w-full"
          />
        </form>
      </div>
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
  const svgs = Array.from(root.querySelectorAll("svg"));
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

function TrajectoryCharts({ arc, player }: { arc: ArcSeason[]; player: string }) {
  const chartsRef = useRef<HTMLDivElement | null>(null);
  const ptsRows = arc.filter((row) => row.pts != null);
  const raptorRows = arc.filter((row) => row.raptor != null);
  const careerAvg = (rows: ArcSeason[], key: "pts" | "raptor"): number | null => {
    const values = rows.map((row) => row[key]).filter((v): v is number => v != null);
    return values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
  };
  const avgPts = careerAvg(arc, "pts");
  const avgRaptor = careerAvg(arc, "raptor");
  const ptsSeasons = ptsRows.map((s) => s.season);
  const raptorSeasons = raptorRows.map((s) => s.season);
  const ptsPeakIdx = peakIndex(ptsRows, "pts");
  const raptorPeakIdx = peakIndex(raptorRows, "raptor");
  const ptsAnnotations = ptsPeakIdx >= 0
    ? [{ index: ptsPeakIdx, text: `Career high ${fmt(ptsRows[ptsPeakIdx]?.pts)}` }]
    : [];
  const raptorAnnotations = raptorPeakIdx >= 0
    ? [{ index: raptorPeakIdx, text: `Career high ${fmt(raptorRows[raptorPeakIdx]?.raptor)}` }]
    : [];
  const exportTrajectory = () => {
    const slug = player.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "player";
    exportChartStackPng(chartsRef.current, `${slug}-career-trajectory.png`);
  };
  return (
    <div className="mt-4">
      <div className="flex items-baseline justify-between gap-2 px-3">
        <h3 className="text-ui font-bold text-ink">Career trajectory</h3>
        <button
          type="button"
          className="icon-button -my-1.5"
          aria-label="Download career trajectory charts as PNG"
          title="Download charts as PNG"
          onClick={exportTrajectory}
        >
          <Download size={14} aria-hidden="true" />
        </button>
      </div>
      <div ref={chartsRef}>
        <div className={CHART_LEGIBILITY}>
          <h4 className="px-3 pt-1.5 text-ui font-semibold text-ink">Scoring · points per game</h4>
          <ArtifactChart
            series={[{ name: "Points per game", values: ptsRows.map((row) => row.pts) }]}
            xLabels={ptsSeasons.map(compactSeasonLabel)}
            title="Scoring trajectory"
            height={272}
            exportable={false}
            hideLegend
            marks={avgPts != null ? [{ value: Math.round(avgPts * 10) / 10, label: `Career avg ${avgPts.toFixed(1)}` }] : []}
            annotations={ptsAnnotations}
          />
        </div>
        {raptorRows.length > 0 && (
          <div className={CHART_LEGIBILITY}>
            <div className="flex items-center gap-1.5 px-3 pt-1">
              <h4 className="text-ui font-semibold text-ink-2">RAPTOR impact</h4>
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
              series={[{ name: "RAPTOR impact", tone: "muted", values: raptorRows.map((row) => Math.round((row.raptor as number) * 10) / 10) }]}
              xLabels={raptorSeasons.map(compactSeasonLabel)}
              title="RAPTOR impact trajectory"
              height={132}
              exportable={false}
              hideLegend
              marks={[
                ...(avgRaptor != null ? [{ value: Math.round(avgRaptor * 10) / 10, label: `Career avg ${avgRaptor.toFixed(1)}` }] : []),
                { value: 0, label: "League avg 0" },
              ]}
              annotations={raptorAnnotations}
            />
          </div>
        )}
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
  return (
    <>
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
                className={`cursor-pointer hover:bg-field [&>td]:border-b [&>td]:border-line/40 ${selectedSeason === row.season ? "bg-accent/10" : ""}`}
                onClick={() => onSelectSeason(row.season)}
              >
                <EvidenceTd className=" px-2 py-1.5 text-ink">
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
            className="h-8 w-0 min-w-[140px] flex-1 rounded-full border border-line bg-field px-3.5 text-ui text-ink placeholder:text-ink-3"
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
        <DataState tone="error" label={careerError} detail="No substitute data is shown." className="mt-3" />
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
          <TrajectoryCharts arc={arc} player={player} />
          <SeasonLog arc={arc} player={player} selectedSeason={selectedSeason} onSelectSeason={onSelectSeason} />
        </div>
      )}
    </section>
  );
}
