"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import { draftSortColumns, formatDraftValue, formatHeightInches, sortDraftRows, type DraftBoardRow, type DraftSort, type DraftSortKey } from "@/lib/draft-board";
import { Button } from "@/components/ds/Button";
import { Checkbox } from "@/components/ds/Checkbox";
import { EvidenceTd, EvidenceTh } from "@/components/ds/EvidenceTable";
import { SourceLine } from "@/components/ds/SourceLine";
import { ContinuationFade, useScrollContinuation } from "./scroll-continuation";

type CompareBoard = { ORDER?: number; POSITION?: string | null; SCHOOL?: string | null; HEIGHT?: string | null; WEIGHT_LBS?: number | null; CLASS_YEAR?: string | null; AGE?: number | null; BOARD?: string };
type CompareProspect = {
  requested_name: string;
  ok: boolean;
  error?: string;
  player?: string;
  boards?: CompareBoard[];
  college_stats?: { GP?: number; PTS?: number; REB?: number; AST?: number; TS_PCT?: number; USG?: number } | null;
  pick_slot_comps?: { PLAYER_NAME?: string; OVERALL_PICK?: number; TEAM_ABBREVIATION?: string; DRAFT_YEAR?: number }[];
  combine_comps?: { PLAYER_NAME?: string; POSITION?: string; HEIGHT_WO_SHOES?: number; WEIGHT?: string; WINGSPAN?: number; _season?: string }[];
  coverage?: { stats_available?: boolean; international_or_non_ncaa?: boolean; combine_comp_count?: number; pick_slot_comp_count?: number };
};
type ComparePayload = { ok: boolean; error?: string; prospects?: CompareProspect[]; provenance?: { table?: string; as_of?: string | null } };

const compareMetrics: { key: "GP" | "PTS" | "REB" | "AST" | "TS_PCT" | "USG"; label: string; percent?: "fraction" | "points" }[] = [
  { key: "GP", label: "Games" },
  { key: "PTS", label: "Points" },
  { key: "REB", label: "Rebounds" },
  { key: "AST", label: "Assists" },
  { key: "TS_PCT", label: "True shooting", percent: "fraction" },
  { key: "USG", label: "Usage", percent: "points" },
];

function statValue(prospect: CompareProspect, key: "GP" | "PTS" | "REB" | "AST" | "TS_PCT" | "USG", percent?: "fraction" | "points") {
  const value = prospect.college_stats?.[key];
  if (value == null) return "-";
  if (percent === "fraction") return `${(value * 100).toFixed(1)}%`;
  if (percent === "points") return `${value.toFixed(1)}%`;
  if (key === "GP") return String(Math.round(value));
  return value.toFixed(1);
}

function primaryBoard(prospect: CompareProspect) {
  return (prospect.boards ?? []).find(row => row.BOARD === "big_board") ?? prospect.boards?.[0];
}

function mockDraftSlot(prospect: CompareProspect) {
  return (prospect.boards ?? []).find(row => row.BOARD === "mock_draft")?.ORDER;
}

function pickSlotComps(prospect: CompareProspect) {
  const slot = mockDraftSlot(prospect);
  const comps = prospect.pick_slot_comps ?? [];
  const exact = slot ? comps.filter(comp => comp.OVERALL_PICK === slot) : [];
  return { slot, exact: exact.length > 0, rows: (exact.length ? exact : comps).slice(0, 4) };
}

function coverageText(prospect: CompareProspect) {
  if (!prospect.ok) return prospect.error ?? "not in coverage";
  if (prospect.coverage?.international_or_non_ncaa) return "No NCAA production row";
  if (!prospect.coverage?.stats_available) return "No matched college stats";
  return "College stats matched";
}

function boardCoverageReason(row: DraftBoardRow) {
  if (row.stats_available !== false) return null;
  if (!row.coverage || row.coverage === "missing_college_stats") return "No college production row";
  if (row.coverage === "matched") return null;
  return "Production coverage unavailable";
}

const boardColumnWidths: Partial<Record<DraftSortKey, string>> = {
  board_order: "w-16",
  name: "w-48",
  position: "w-36",
  school: "w-32",
  age: "w-14",
  gp: "w-12",
  pts: "w-14",
  reb: "w-14",
  ast: "w-14",
  ts_pct: "w-16",
  usg: "w-16 pr-4",
};

const leaderMetrics = new Set(["PTS", "REB", "AST", "TS_PCT"]);

function leaderIndex(prospects: CompareProspect[], key: "GP" | "PTS" | "REB" | "AST" | "TS_PCT" | "USG") {
  let best = -1;
  let bestValue = -Infinity;
  prospects.forEach((prospect, index) => {
    const value = prospect.college_stats?.[key];
    if (typeof value === "number" && value > bestValue) {
      bestValue = value;
      best = index;
    }
  });
  return best;
}

function identityRow(label: string, render: (prospect: CompareProspect) => string, prospects: CompareProspect[], numeric = false) {
  return (
    <tr key={label} className="transition-colors duration-150 hover:bg-inset/60">
      <th scope="row" className="border-t border-line px-3 py-1.5 text-left font-normal text-ink-3">{label}</th>
      {prospects.map(prospect => (
        <td key={prospect.requested_name} className={`border-t border-line px-3 py-1.5 text-right text-ink ${numeric ? "tabular-nums" : ""}`}>{render(prospect)}</td>
      ))}
    </tr>
  );
}

function CompareProductionTable({ prospects }: { prospects: CompareProspect[] }) {
  return (
    <div role="region" aria-label="Selected prospect production comparison" tabIndex={0} className="w-fit max-w-full overflow-x-auto rounded-lg border border-line focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
      <table aria-label="Selected prospect production comparison" className="max-w-full border-separate border-spacing-0 text-left text-meta">
        <thead className="bg-inset text-ink-3">
          <tr>
            <EvidenceTh scope="col" className="whitespace-nowrap px-3 py-2 pr-6 font-normal">Metric</EvidenceTh>
            {prospects.map(prospect => (
              <EvidenceTh numeric key={prospect.requested_name} scope="col" className="px-3 py-2 font-semibold text-ink">{prospect.player ?? prospect.requested_name}</EvidenceTh>
            ))}
          </tr>
        </thead>
        <tbody className="bg-surface">
          {identityRow("Board", prospect => {
            const board = primaryBoard(prospect);
            return board?.ORDER ? `${board.BOARD === "mock_draft" ? "Pick" : "Rank"} ${board.ORDER}` : "-";
          }, prospects, true)}
          {identityRow("Position · school or club", prospect => {
            const board = primaryBoard(prospect);
            return [board?.POSITION, board?.SCHOOL].filter(Boolean).join(" · ") || "-";
          }, prospects)}
          {identityRow("Size", prospect => {
            const board = primaryBoard(prospect);
            return [board?.HEIGHT, board?.WEIGHT_LBS ? `${Math.round(board.WEIGHT_LBS)} lb` : null].filter(Boolean).join(" · ") || "-";
          }, prospects, true)}
          {identityRow("Coverage", prospect => coverageText(prospect), prospects)}
          {compareMetrics.map(metric => {
            const leader = leaderMetrics.has(metric.key) ? leaderIndex(prospects, metric.key) : -1;
            return (
              <tr key={metric.key} className="transition-colors duration-150 hover:bg-inset/60">
                <th scope="row" className="border-t border-line px-3 py-1.5 text-left font-normal text-ink-3">{metric.label}</th>
                {prospects.map((prospect, index) => (
                  <td key={prospect.requested_name} className={`border-t border-line whitespace-nowrap px-3 py-1.5 text-right tabular-nums ${index === leader ? "font-semibold text-ink" : "text-ink-2"}`}>
                    {statValue(prospect, metric.key, metric.percent)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CompareProspectCard({ prospect }: { prospect: CompareProspect }) {
  const slotView = pickSlotComps(prospect);
  const combineSeason = prospect.combine_comps?.[0]?._season;
  return (
    <article className="rounded-lg border border-line p-3">
      <h5 className="text-ui font-bold text-ink">{prospect.player ?? prospect.requested_name}</h5>
      {!prospect.ok ? <p className="mt-2 text-meta text-red">{prospect.error}</p> : (
        <div className="mt-3 space-y-3 text-meta leading-5">
          <div>
            <p className="font-bold text-ink-2">{slotView.exact && slotView.slot ? `Pick ${slotView.slot} history` : "Pick-slot history"}</p>
            {slotView.rows.length ? (
              <ul className="mt-1 space-y-1 text-ink-3">
                {slotView.rows.map(comp => <li key={`${comp.DRAFT_YEAR}-${comp.OVERALL_PICK}-${comp.PLAYER_NAME}`}>{comp.DRAFT_YEAR} pick {comp.OVERALL_PICK}: {comp.PLAYER_NAME}{comp.TEAM_ABBREVIATION ? ` (${comp.TEAM_ABBREVIATION})` : ""}</li>)}
              </ul>
            ) : <p className="mt-1 text-ink-3">No mock-draft pick slot is available for this prospect. Big-board rank is not treated as draft position.</p>}
          </div>
          <div>
            <p className="font-bold text-ink-2">Combine neighbors{combineSeason ? ` · ${combineSeason} measurements` : ""}</p>
            {prospect.combine_comps?.length ? (
              <ul className="mt-1 space-y-1 text-ink-3">
                {prospect.combine_comps.slice(0, 4).map(comp => <li key={comp.PLAYER_NAME}>{comp.PLAYER_NAME}, {comp.POSITION ?? "position unavailable"} · {formatHeightInches(comp.HEIGHT_WO_SHOES)} · {comp.WEIGHT ? `${Math.round(Number(comp.WEIGHT))} lb` : "weight unavailable"}</li>)}
              </ul>
            ) : <p className="mt-1 text-ink-3">No combine measurements are available for this class or body type.</p>}
          </div>
        </div>
      )}
    </article>
  );
}

const boardScrollerStyles = `
.draft-board-scroller.draft-board-scroller {
  scrollbar-width: thin;
  scrollbar-color: var(--line-strong) transparent;
}
.draft-board-scroller.draft-board-scroller::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}
.draft-board-scroller.draft-board-scroller::-webkit-scrollbar-thumb {
  background: var(--line-strong);
}
.draft-board-scroller.draft-board-scroller::-webkit-scrollbar-track {
  background: transparent;
}
.draft-board-scroller.draft-board-scroller::-webkit-scrollbar-corner {
  background: transparent;
}
`;

function nearestScroller(el: HTMLElement): HTMLElement | null {
  let node = el.parentElement;
  while (node) {
    const style = getComputedStyle(node);
    if ((style.overflowY === "auto" || style.overflowY === "scroll") && node.scrollHeight > node.clientHeight + 8) return node;
    node = node.parentElement;
  }
  return null;
}

function scrollBoardToTop(node: HTMLDivElement | null) {
  if (!node) return;
  if (typeof node.scrollTo === "function") node.scrollTo({ top: 0 });
  else node.scrollTop = 0;
}

function scrollToProspectComparison() {
  const el = document.getElementById("prospect-comparison");
  if (!el) return;
  const scroller = nearestScroller(el);
  if (!scroller) {
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }
  const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 8;
  scroller.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
}

function useCompareFetch(
  season: string,
  selected: string[],
  setCompare: (payload: ComparePayload | null) => void,
  setCompareError: (error: string | null) => void,
  setCompareLoading: (loading: boolean) => void,
) {
  useEffect(() => {
    if (selected.length < 2) {
      setCompare(null);
      setCompareError(null);
      setCompareLoading(false);
      return;
    }
    const controller = new AbortController();
    setCompareLoading(true);
    setCompareError(null);
    fetch(`${BACKEND}${apiPath(`/draft/prospects?class_year=${encodeURIComponent(season)}&players=${encodeURIComponent(selected.join(","))}`)}`, { signal: controller.signal })
      .then(response => response.json())
      .then((payload: ComparePayload) => {
        if (!payload.ok) setCompareError(payload.error ?? "Could not compare the selected prospects");
        else setCompare(payload);
      })
      .catch((fetchError: unknown) => {
        if (fetchError instanceof DOMException && fetchError.name === "AbortError") return;
        setCompareError("The prospect comparison could not be loaded");
      })
      .finally(() => setCompareLoading(false));
    return () => controller.abort();
  }, [season, selected, setCompare, setCompareError, setCompareLoading]);
}

function useBoardMeasurements(tableScrollRef: RefObject<HTMLDivElement | null>, sortedRows: DraftBoardRow[], season: string, showAllRows: boolean) {
  const [alignedHeight, setAlignedHeight] = useState<number | null>(null);
  const [visibleRange, setVisibleRange] = useState<{ first: number; last: number } | null>(null);

  const updateRange = useCallback(() => {
    const node = tableScrollRef.current;
    if (!node) return;
    const bounds = node.getBoundingClientRect();
    const headerHeight = node.querySelector("thead tr")?.getBoundingClientRect().height ?? 0;
    const horizontalScrollbarHeight = Math.max(0, node.offsetHeight - node.clientHeight);
    const contentTop = bounds.top + headerHeight;
    const contentBottom = bounds.bottom - horizontalScrollbarHeight;
    const bodyRows = Array.from(node.querySelectorAll("tbody tr[data-prospect-row]"));
    let first = -1;
    let last = -1;
    bodyRows.forEach((row, index) => {
      const rect = row.getBoundingClientRect();
      const visiblePx = Math.min(rect.bottom, contentBottom) - Math.max(rect.top, contentTop);
      const meaningfulPx = Math.min(rect.height, Math.max(18, rect.height * 0.65));
      if (visiblePx >= meaningfulPx) {
        if (first === -1) first = index + 1;
        last = index + 1;
      }
    });
    setVisibleRange(first === -1 ? null : { first, last });
  }, [tableScrollRef]);

  useEffect(() => {
    const node = tableScrollRef.current;
    if (!node) return;
    const compute = () => {
      const headRow = node.querySelector("thead tr");
      const bodyRows = Array.from(node.querySelectorAll("tbody tr"));
      if (!bodyRows.length) return;
      const headerHeight = headRow?.getBoundingClientRect().height ?? 0;
      const horizontalScrollbarHeight = Math.max(0, node.offsetHeight - node.clientHeight);
      const rowBudget = Math.min(340, window.innerHeight - 400) - headerHeight - horizontalScrollbarHeight - 2;
      let prospectHeight = 0;
      let structuralHeight = 0;
      let pendingStructuralHeight = 0;
      let count = 0;
      for (const row of bodyRows) {
        const height = row.getBoundingClientRect().height;
        if (!row.hasAttribute("data-prospect-row")) {
          pendingStructuralHeight += height;
          continue;
        }
        if (count > 0 && prospectHeight + height > rowBudget) break;
        prospectHeight += height;
        structuralHeight += pendingStructuralHeight;
        pendingStructuralHeight = 0;
        count += 1;
      }
      setAlignedHeight(Math.floor(headerHeight + prospectHeight + structuralHeight + horizontalScrollbarHeight));
    };
    const onScroll = () => updateRange();
    const onResize = () => {
      compute();
      updateRange();
    };
    compute();
    updateRange();
    node.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
    return () => {
      node.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
    };
  }, [sortedRows, season, tableScrollRef, updateRange]);

  useEffect(() => {
    updateRange();
  }, [alignedHeight, sortedRows, showAllRows, updateRange]);

  return { alignedHeight, visibleRange };
}

type BoardSection = { key: string; label: string | null; rows: DraftBoardRow[] };

function boardOrderValue(row: DraftBoardRow) {
  return Math.round(row.board_order ?? row.pick);
}

function boardTierLabel(rows: DraftBoardRow[], orderLabel: string) {
  const first = boardOrderValue(rows[0]);
  const last = boardOrderValue(rows[rows.length - 1]);
  const plural = orderLabel === "Pick" ? "Picks" : "Ranks";
  return first === last ? `${orderLabel} ${first}` : `${plural} ${first}–${last}`;
}

function boardSections(rows: DraftBoardRow[], includeTiers: boolean, orderLabel: string): BoardSection[] {
  if (!includeTiers || rows.length <= 10) return [{ key: "all", label: null, rows }];
  const sections: BoardSection[] = [];
  for (let start = 0; start < rows.length; start += 10) {
    const band = rows.slice(start, start + 10);
    const label = boardTierLabel(band, orderLabel);
    sections.push({ key: `tier-${start}`, label, rows: band });
  }
  return sections;
}

function ProspectBoardTable({
  season,
  orderLabel,
  sort,
  sections,
  selected,
  showAllRows,
  alignedHeight,
  assignScroller,
  onChooseSort,
  onToggleProspect,
}: {
  season: string;
  orderLabel: string;
  sort: DraftSort;
  sections: BoardSection[];
  selected: string[];
  showAllRows: boolean;
  alignedHeight: number | null;
  assignScroller: (node: HTMLDivElement | null) => void;
  onChooseSort: (key: DraftSortKey) => void;
  onToggleProspect: (name: string) => void;
}) {
  return (
    <>
      <style>{boardScrollerStyles}</style>
      <div ref={assignScroller} role="region" aria-label={`${season} prospect board`} tabIndex={0} style={{ maxHeight: showAllRows ? "none" : alignedHeight ? `${alignedHeight}px` : "min(21.25rem, calc(100dvh - 25rem))", overflowY: showAllRows ? "visible" : "auto" }} className="draft-board-scroller overflow-auto overscroll-y-contain focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
        <table aria-label={`${season} prospect board`} className="w-full min-w-[620px] table-fixed border-separate border-spacing-0 text-left text-ui md:min-w-[900px]">
          <thead className="text-meta text-ink-3">
            <tr>
              <EvidenceTh scope="col" className="sticky top-0 z-10 w-16 whitespace-nowrap border-b border-line bg-page px-2 py-1 font-normal">
                Compare
              </EvidenceTh>
              {draftSortColumns.map(column => {
                const active = sort.key === column.key;
                const label = column.key === "board_order" ? orderLabel : column.key === "position" ? "Pos · size" : column.label;
                const hidden = column.hideBelow === "md" ? "hidden md:table-cell" : column.hideBelow === "sm" ? "hidden sm:table-cell" : "";
                return (
                  <EvidenceTh numeric={column.numeric} key={column.key} scope="col" aria-sort={active ? sort.direction === "asc" ? "ascending" : "descending" : "none"} className={`sticky top-0 z-10 border-b border-line bg-page py-1 font-normal ${column.numeric ? "px-2" : "px-3"} ${boardColumnWidths[column.key] ?? ""} ${hidden}`}>
                    <button type="button" aria-label={`Sort by ${label}`} onClick={() => onChooseSort(column.key)} className={`inline-flex min-h-11 w-full items-center gap-1 rounded-sm pl-1 pr-0 outline-none transition-colors duration-150 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent md:min-h-6 ${active ? "text-ink" : "text-ink-3"} ${column.numeric ? "justify-end" : "justify-start"}`}>
                      {active && column.numeric ? sort.direction === "asc" ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden /> : null}
                      {label}
                      {active && !column.numeric ? sort.direction === "asc" ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden /> : null}
                    </button>
                  </EvidenceTh>
                );
              })}
            </tr>
          </thead>
          {sections.map(section => (
            <tbody key={section.key}>
              {section.label ? (
                <tr>
                  <th scope="rowgroup" colSpan={draftSortColumns.length + 1} className="border-b border-line bg-page px-3 pb-1.5 pt-3 text-left text-meta font-semibold text-ink-3">{section.label}</th>
                </tr>
              ) : null}
              {section.rows.map(row => {
                const checked = selected.includes(row.name);
                const disabled = !checked && selected.length >= 4;
                const coverageReason = boardCoverageReason(row);
                return (
                  <tr key={row.name} data-prospect-row aria-selected={checked} className={`group transition-colors duration-150 ${checked ? "bg-accent/10 hover:bg-accent/15" : "hover:bg-inset/70"}`}>
                    <EvidenceTd className="border-b border-line-soft px-2 py-1 align-middle">
                      <label className={`relative -my-1 flex size-11 items-center justify-center md:size-6 ${disabled ? "cursor-not-allowed" : "cursor-pointer"}`}>
                        <Checkbox aria-label={`Compare ${row.name}`} checked={checked} disabled={disabled} onChange={() => onToggleProspect(row.name)} />
                      </label>
                    </EvidenceTd>
                    {draftSortColumns.map(column => {
                      const hidden = column.hideBelow === "md" ? "hidden md:table-cell" : column.hideBelow === "sm" ? "hidden sm:table-cell" : "";
                      const statsMissing = row.stats_available === false;
                      if (statsMissing && ["gp", "pts", "reb", "ast", "ts_pct", "usg"].includes(column.key)) {
                        return (
                          <EvidenceTd numeric key={column.key} className={`border-b border-line-soft px-3 py-1 align-middle ${hidden}`}>
                            <span className="tabular-nums text-ink-3">–</span>
                          </EvidenceTd>
                        );
                      }
                      const value = column.key === "position"
                        ? [row.position, row.height, row.weight_lbs ? `${Math.round(row.weight_lbs)} lb` : null].filter(Boolean).join(" · ") || "–"
                        : formatDraftValue(row, column.key);
                      return (
                        <EvidenceTd numeric={column.numeric} key={column.key} className={`border-b border-line-soft px-3 py-1 align-middle ${column.key === "name" || column.numeric ? "text-ink" : "text-ink-2"} ${column.key === "name" && checked ? "font-semibold" : ""} ${hidden}`}>
                          {column.key === "name" ? (
                            <span className="block leading-5">
                              <span>{value}</span>
                              {coverageReason ? <span className="mt-0.5 block text-meta font-normal leading-4 text-ink-3">{coverageReason}</span> : null}
                            </span>
                          ) : column.numeric ? (
                            <span className="tabular-nums text-ink">{value}</span>
                          ) : value}
                        </EvidenceTd>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </div>
    </>
  );
}

function CompareStatus({ count, onClear }: { count: number; onClear: () => void }) {
  return (
    <div aria-live="polite" className="flex w-fit max-w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-meta shadow-hairline">
      <span className="font-semibold text-ink">Compare</span>
      <span className="tabular-nums text-ink-3">{count ? <><span className="font-semibold text-ink">{count} of 4</span> selected</> : "Select two to four prospects"}</span>
      {count >= 2 ? (
        <a href="#prospect-comparison" onClick={event => { event.preventDefault(); scrollToProspectComparison(); }} className="font-semibold text-accent-ink underline-offset-2 transition-colors duration-150 hover:underline focus-visible:outline-2 focus-visible:outline-accent">View comparison</a>
      ) : null}
      {count ? <button type="button" onClick={onClear} className="font-semibold text-ink-3 transition-colors duration-150 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">Clear</button> : null}
    </div>
  );
}

export function DraftBoardPanel({
  rows,
  season,
  availableSeasons,
  boardKind,
  orderSemantics,
  error,
  onSeasonChange,
  sort,
  onSortChange,
}: {
  rows: DraftBoardRow[];
  season: string;
  availableSeasons: string[];
  boardKind?: "big_board" | "mock_draft";
  orderSemantics?: "rank" | "pick";
  error?: string;
  onSeasonChange: (season: string) => void;
  sort: DraftSort;
  onSortChange: (sort: DraftSort) => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [compare, setCompare] = useState<ComparePayload | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const continuation = useScrollContinuation();
  const [showAllRows, setShowAllRows] = useState(false);
  const sortedRows = useMemo(() => sortDraftRows(rows, sort), [rows, sort]);
  const { alignedHeight, visibleRange } = useBoardMeasurements(tableScrollRef, sortedRows, season, showAllRows);
  const orderLabel = orderSemantics === "pick" ? "Pick" : "Rank";
  const sections = useMemo(() => boardSections(sortedRows, sort.key === "board_order" && sort.direction === "asc", orderLabel), [sortedRows, sort, orderLabel]);
  const selectedRows = useMemo(() => selected.map(name => rows.find(row => row.name === name)).filter((row): row is DraftBoardRow => Boolean(row)), [rows, selected]);
  const compareProspects = compare?.prospects ?? [];

  useEffect(() => {
    setSelected([]);
    setCompare(null);
    setCompareError(null);
    setShowAllRows(false);
  }, [season]);

  useCompareFetch(season, selected, setCompare, setCompareError, setCompareLoading);

  function assignScroller(node: HTMLDivElement | null) {
    tableScrollRef.current = node;
    continuation.ref(node);
  }

  function chooseSort(key: DraftSortKey) {
    onSortChange(sort.key === key
      ? { key, direction: sort.direction === "asc" ? "desc" : "asc" }
      : { key, direction: key === "name" || key === "position" || key === "school" || key === "board_order" ? "asc" : "desc" });
    scrollBoardToTop(tableScrollRef.current);
  }

  function toggleProspect(name: string) {
    setSelected(current => current.includes(name) ? current.filter(item => item !== name) : current.length >= 4 ? current : [...current, name]);
  }

  if (!rows.length) {
    const coveredSeasons = availableSeasons.filter(option => option && option !== season);
    return (
      <div className="flex flex-col items-center rounded-xl border border-line bg-surface px-6 py-10 text-center">
        <p className="text-body font-bold text-ink">No draft board for the {season || "selected"} class</p>
        <p className="mt-2 max-w-[52ch] text-meta leading-5 text-ink-2">
          {coveredSeasons.length
            ? "This class has no stored board. Open a covered class to scout its prospects."
            : error && !error.startsWith("no board rows") ? error : "No draft-board coverage is stored in the warehouse right now."}
        </p>
        {coveredSeasons.length ? (
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            {coveredSeasons.map(option => (
              <Button key={option} size="sm" variant="secondary" onClick={() => onSeasonChange(option)}>Open the {option} class</Button>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <CompareStatus count={selected.length} onClear={() => setSelected([])} />

      <div className="relative">
        <ProspectBoardTable
          season={season}
          orderLabel={orderLabel}
          sort={sort}
          sections={sections}
          selected={selected}
          showAllRows={showAllRows}
          alignedHeight={alignedHeight}
          assignScroller={assignScroller}
          onChooseSort={chooseSort}
          onToggleProspect={toggleProspect}
        />
        <ContinuationFade edge="down" visible={!showAllRows && continuation.edges.down} tone="page" />
      </div>
      {showAllRows ? (
        <div className="flex items-center justify-between px-1 text-meta tabular-nums text-ink-3">
          <span>All {sortedRows.length} rows</span>
          <button type="button" onClick={() => { setShowAllRows(false); scrollBoardToTop(tableScrollRef.current); }} className="font-semibold text-accent underline-offset-2 transition-colors duration-150 hover:underline focus-visible:outline-2 focus-visible:outline-accent">Collapse board</button>
        </div>
      ) : visibleRange && (visibleRange.first > 1 || visibleRange.last < sortedRows.length) ? (
        <div className="flex items-center justify-between px-1 text-meta tabular-nums text-ink-3">
          <span>Rows {visibleRange.first}–{visibleRange.last} of {sortedRows.length}</span>
          <button type="button" onClick={() => setShowAllRows(true)} className="font-semibold text-accent underline-offset-2 transition-colors duration-150 hover:underline focus-visible:outline-2 focus-visible:outline-accent">Show all {sortedRows.length} rows</button>
        </div>
      ) : null}

      {selectedRows.length > 0 && (
      <section id="prospect-comparison" aria-labelledby="prospect-comparison-heading" className="scroll-mt-2 border-t border-line pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 id="prospect-comparison-heading" className="text-ui font-bold text-ink">Prospect comparison</h4>
          </div>
          {selectedRows.length ? <Button size="sm" variant="ghost" onClick={() => setSelected([])}>Clear selection</Button> : null}
        </div>
        {selectedRows.length < 2 ? (
          <p className="mt-4 rounded-lg bg-inset px-3 py-3 text-meta text-ink-3">Select two to four prospects to compare.</p>
        ) : compareLoading ? (
          <p role="status" className="mt-4 text-meta text-ink-3">Loading prospect comparison…</p>
        ) : compareError ? (
          <p role="alert" className="mt-4 text-meta text-red">{compareError}. No partial zero-filled comparison is shown.</p>
        ) : compareProspects.length ? (
          <div className="mt-4 space-y-5">
            <CompareProductionTable prospects={compareProspects} />
            <div className={`grid gap-3 ${compareProspects.length === 3 ? "lg:grid-cols-3" : compareProspects.length > 1 ? "lg:grid-cols-2" : ""}`}>
              {compareProspects.map(prospect => <CompareProspectCard key={prospect.requested_name} prospect={prospect} />)}
            </div>
          </div>
        ) : null}
        {compare?.provenance && selectedRows.length >= 2 && !compareError ? <SourceLine table={compare.provenance.table} asOf={compare.provenance.as_of} /> : null}
      </section>
      )}
    </div>
  );
}
