"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { Skeleton } from "@/components/ds/Skeleton";
import { DataState } from "@/components/ds/DataState";
import { Button } from "@/components/ds/Button";
import { EvidenceTd, EvidenceTh } from "@/components/ds/EvidenceTable";
import ArtifactChart from "../ArtifactChart";
import { navigateToWarehouseShotChart } from "@/lib/warehouse-handoff";
import { TeamDot } from "../TeamDot";
import { ContinuationFade, useScrollContinuation } from "../scroll-continuation";
import { compactSeasonLabel } from "./history-shape-chart";
import { CHART_LEGIBILITY, fmt, Headshot } from "./history-shared";
import type { ArcSeason, AskFn, CareerResponse } from "./history-shared";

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
        <Headshot id={headshotId} size={52} />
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
                      seasons: (career?.rows ?? []).map((row) => row.season).filter(Boolean),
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
              onPlayer(query.trim());
              onQueryChange("");
            }
          }}
        >
          <Search size={14} className="pointer-events-none absolute left-3 text-ink-3" aria-hidden="true" />
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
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
}

function CoverageStrip({ arc, ptsRows, raptorRows }: { arc: ArcSeason[]; ptsRows: ArcSeason[]; raptorRows: ArcSeason[] }) {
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
  return (
    <div className="px-3 pb-1.5 lg:col-span-2" data-testid="domain-comparison">
      <div className="space-y-0.5">
        {coverages.map((entry) => (
          <div key={entry.key} className="flex items-center gap-2" aria-label={`${entry.key} covers ${entry.firstSeason} through ${entry.lastSeason}`}>
            <span className="w-12 shrink-0 text-meta text-ink-3">{entry.key}</span>
            <div className="relative h-5 min-w-0 flex-1">
              <div aria-hidden="true" className="absolute inset-x-0 top-1 h-px bg-line" />
              <div aria-hidden="true" className="absolute top-1 h-0.5 bg-ink-2" style={{ left: `${pos(entry.first)}%`, width: `${pos(entry.last) - pos(entry.first)}%` }} />
              {Array.from(new Set([entry.first, entry.last])).map((idx) => (
                <div key={`cap-${idx}`} aria-hidden="true" className="absolute top-0.5 h-1.5 w-px bg-ink-2" style={{ left: `${pos(idx)}%` }} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function TrajectoryCharts({ arc }: { arc: ArcSeason[] }) {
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
  const ptsSeasons = ptsRows.map((s) => s.season);
  const raptorSeasons = raptorRows.map((s) => s.season);
  return (
    <div className={`mt-2 grid gap-2 ${raptorRows.length > 0 ? "lg:grid-cols-2" : ""}`}>
      <div className={CHART_LEGIBILITY}>
        <h4 className="px-3 pt-1 text-ui font-bold text-ink">scoring trajectory</h4>
        <ArtifactChart
          series={[{ name: "points per game", values: ptsRows.map((row) => row.pts) }]}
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
            series={[{ name: "raptor impact", values: raptorRows.map((row) => Math.round((row.raptor as number) * 10) / 10) }]}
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
      {raptorRows.length > 0 && arc.length > 1 && (
        <CoverageStrip arc={arc} ptsRows={ptsRows} raptorRows={raptorRows} />
      )}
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
                onClick={() => onSelectSeason(row.season)}
              >
                <EvidenceTd className=" px-2 py-1 text-ink">
                  <button
                    type="button"
                    className="font-medium text-ink underline-offset-2 hover:underline"
                    aria-pressed={selectedSeason === row.season}
                    onClick={() => onSelectSeason(row.season)}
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
          <TrajectoryCharts arc={arc} />
          <SeasonLog arc={arc} player={player} selectedSeason={selectedSeason} onSelectSeason={onSelectSeason} />
        </div>
      )}
    </section>
  );
}
