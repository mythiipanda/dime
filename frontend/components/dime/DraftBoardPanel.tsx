"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, GitCompareArrows } from "lucide-react";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import { mintRankedBoard } from "@/lib/ranked-board-client";
import { draftSortColumns, formatDraftValue, formatHeightInches, rankedBoardEntries, sortDraftRows, type DraftBoardRow, type DraftSort, type DraftSortKey } from "@/lib/draft-board";
import { Button } from "@/components/ds/Button";
import { EvidenceTd, EvidenceTh } from "@/components/ds/EvidenceTable";
import { SourceLine } from "@/components/ds/SourceLine";
import PinButton from "./PinButton";
import { ContinuationFade, useScrollContinuation } from "./scroll-continuation";
import type { DimeArtifact } from "@/lib/dime-stream";

type Coverage = { rows?: number; stats_matched?: number; stats_missing?: number };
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
          {identityRow("Position · school", prospect => {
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
.draft-board-scroller.draft-board-scroller table[aria-label$="prospect board"]:has(thead tr th:nth-child(2)[aria-sort="ascending"]) tbody tr:is(:nth-child(1), :nth-child(11), :nth-child(21), :nth-child(31), :nth-child(41), :nth-child(51)) td {
  background-color: transparent;
  border-top: 1px solid var(--line-soft);
  padding-top: 4px;
  padding-bottom: 4px;
}
.draft-board-scroller.draft-board-scroller table[aria-label$="prospect board"]:has(thead tr th:nth-child(2)[aria-sort="ascending"]) tbody tr:nth-child(1) td {
  border-top: 0;
}
.draft-board-scroller.draft-board-scroller table[aria-label$="prospect board"]:has(thead tr th:nth-child(2)[aria-sort="ascending"]) tbody tr:is(:nth-child(1), :nth-child(11), :nth-child(21), :nth-child(31), :nth-child(41), :nth-child(51)) td:nth-child(3)::before {
  content: none;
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

export function DraftBoardPanel({
  rows,
  season,
  availableSeasons,
  coverage,
  boardKind,
  orderSemantics,
  error,
  onSeasonChange,
  pinArtifact,
}: {
  rows: DraftBoardRow[];
  season: string;
  availableSeasons: string[];
  coverage?: Coverage;
  boardKind?: "big_board" | "mock_draft";
  orderSemantics?: "rank" | "pick";
  error?: string;
  onSeasonChange: (season: string) => void;
  pinArtifact?: DimeArtifact;
}) {
  const [sort, setSort] = useState<DraftSort>({ key: "board_order", direction: "asc" });
  const [selected, setSelected] = useState<string[]>([]);
  const [compare, setCompare] = useState<ComparePayload | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [creatingBoard, setCreatingBoard] = useState(false);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const continuation = useScrollContinuation();
  const [alignedHeight, setAlignedHeight] = useState<number | null>(null);
  const [visibleRange, setVisibleRange] = useState<{ first: number; last: number } | null>(null);
  const [showAllRows, setShowAllRows] = useState(false);
  const [boardError, setBoardError] = useState<string | null>(null);
  const sortedRows = useMemo(() => sortDraftRows(rows, sort), [rows, sort]);
  const selectedRows = useMemo(() => selected.map(name => rows.find(row => row.name === name)).filter((row): row is DraftBoardRow => Boolean(row)), [rows, selected]);
  const orderLabel = orderSemantics === "pick" ? "Pick" : "Rank";
  const boardLabel = boardKind === "mock_draft" ? "Mock draft" : "Big board";
  const covered = availableSeasons.length ? availableSeasons.join(", ") : "none";
  const statsMatched = coverage?.stats_matched ?? rows.filter(row => row.stats_available).length;
  const compareProspects = compare?.prospects ?? [];
  const selectionActive = selected.length > 0;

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

  useEffect(() => {
    const node = tableScrollRef.current;
    if (!node) return;
    const compute = () => {
      const headRow = node.querySelector("thead tr");
      const bodyRows = Array.from(node.querySelectorAll("tbody tr"));
      if (!bodyRows.length) return;
      const headerHeight = headRow?.getBoundingClientRect().height ?? 0;
      const budget = Math.min(340, window.innerHeight - 400) - headerHeight - 2;
      let used = 0;
      let count = 0;
      for (const row of bodyRows) {
        const height = row.getBoundingClientRect().height;
        if (count > 0 && used + height > budget) break;
        used += height;
        count += 1;
      }
      setAlignedHeight(Math.floor(headerHeight + used));
    };
    const updateRange = () => {
      const bounds = node.getBoundingClientRect();
      const bodyRows = Array.from(node.querySelectorAll("tbody tr"));
      let first = -1;
      let last = -1;
      bodyRows.forEach((row, index) => {
        const rect = row.getBoundingClientRect();
        const visiblePx = Math.min(rect.bottom, bounds.bottom) - Math.max(rect.top, bounds.top);
        if (visiblePx >= Math.min(rect.height, 12)) {
          if (first === -1) first = index + 1;
          last = index + 1;
        }
      });
      setVisibleRange(first === -1 ? null : { first, last });
    };
    const onScroll = () => updateRange();
    compute();
    updateRange();
    node.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", compute);
    return () => {
      node.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", compute);
    };
  }, [sortedRows, season, alignedHeight]);

  function chooseSort(key: DraftSortKey) {
    setSort(current => current.key === key
      ? { key, direction: current.direction === "asc" ? "desc" : "asc" }
      : { key, direction: key === "name" || key === "position" || key === "school" || key === "board_order" ? "asc" : "desc" });
    tableScrollRef.current?.scrollTo({ top: 0 });
  }

  function toggleProspect(name: string) {
    setSelected(current => current.includes(name) ? current.filter(item => item !== name) : current.length >= 4 ? current : [...current, name]);
  }

  async function createRankedBoard() {
    if (!sortedRows.length || creatingBoard) return;
    setCreatingBoard(true);
    setBoardError(null);
    const activeColumn = draftSortColumns.find(column => column.key === sort.key);
    const title = sort.key === "board_order" ? `${season} draft ${boardLabel.toLowerCase()}` : `${season} prospects by ${activeColumn?.label ?? "board order"}`;
    const created = await mintRankedBoard(title, {
      population: "draft",
      season,
      entries: rankedBoardEntries(sortedRows),
      tiers: [{ label: "Top tier" }, { label: "Rotation tier" }, { label: "Watch tier" }],
    });
    setCreatingBoard(false);
    if (!created) {
      setBoardError("The ranked board could not be saved. Try again; no local substitute was created.");
      return;
    }
    window.location.assign(`/board?id=${encodeURIComponent(created.object_id)}`);
  }

  if (!rows.length) {
    return (
      <div className="rounded-lg border border-line bg-inset p-4">
        <p className="text-ui font-bold text-ink">No {season || "selected"} draft-board coverage.</p>
        <p className="mt-1 max-w-[68ch] text-meta leading-5 text-ink-3">
          {error && !error.startsWith("no board rows") ? `${error}. ` : ""}No board rows are stored for this class. Covered classes: {covered}. No substitute class or zero-filled rows are shown.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
          <span className="text-meta text-ink-3">{statsMatched} of {coverage?.rows ?? rows.length} stats matched</span>
          {selectionActive ? (
            <span className="flex items-center gap-2 text-meta">
              <span className="font-semibold tabular-nums text-ink">{selected.length} selected</span>
              {selected.length >= 2 ? (
                <a href="#prospect-comparison" onClick={event => { event.preventDefault(); scrollToProspectComparison(); }} className="text-accent underline-offset-2 hover:underline">Compare</a>
              ) : null}
              <button type="button" onClick={() => setSelected([])} className="text-ink-3 transition-colors duration-150 hover:text-ink">Clear</button>
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {pinArtifact ? <PinButton artifact={pinArtifact} /> : null}
          <Button size="sm" variant={selectionActive ? "accent" : "secondary"} disabled={creatingBoard} onClick={() => void createRankedBoard()}>
            {creatingBoard ? "Creating board…" : "Create ranked board"}
          </Button>
        </div>
      </div>
      {boardError ? <p role="alert" className="text-meta text-red">{boardError}</p> : null}

      <div className="relative overflow-hidden rounded-lg border border-line">
      <style>{boardScrollerStyles}</style>
      <div ref={assignScroller} role="region" aria-label={`${season} prospect board`} tabIndex={0} style={{ maxHeight: showAllRows ? "none" : alignedHeight ? `${alignedHeight}px` : "min(21.25rem, calc(100dvh - 25rem))", overflowY: showAllRows ? "visible" : "auto" }} className="draft-board-scroller overflow-auto overscroll-y-contain focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
        <table aria-label={`${season} prospect board`} className="w-full min-w-[620px] table-fixed border-separate border-spacing-0 text-left text-ui md:min-w-[900px]">
          <thead className="bg-inset text-meta text-ink-2">
            <tr>
              <EvidenceTh scope="col" className="sticky top-0 z-10 w-12 whitespace-nowrap bg-inset px-2 py-1 font-semibold">
                <span className="flex min-h-11 items-center justify-center text-ink-2 md:min-h-6"><span className="sr-only">Compare</span><GitCompareArrows className="size-3.5 text-ink-3" aria-hidden /></span>
              </EvidenceTh>
              {draftSortColumns.map(column => {
                const active = sort.key === column.key;
                const label = column.key === "board_order" ? orderLabel : column.key === "position" ? "Pos · size" : column.label;
                const hidden = column.hideBelow === "md" ? "hidden md:table-cell" : column.hideBelow === "sm" ? "hidden sm:table-cell" : "";
                return (
                  <EvidenceTh numeric={column.numeric} key={column.key} scope="col" aria-sort={active ? sort.direction === "asc" ? "ascending" : "descending" : "none"} className={`sticky top-0 z-10 bg-inset py-1 font-semibold ${column.numeric ? "px-2" : "px-3"} ${boardColumnWidths[column.key] ?? ""} ${hidden}`}>
                    <button type="button" aria-label={`Sort by ${label}`} onClick={() => chooseSort(column.key)} className={`inline-flex min-h-11 w-full items-center gap-1 rounded-sm pl-1 pr-0 text-ink-2 outline-none transition-colors duration-150 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent md:min-h-6 ${column.numeric ? "justify-end" : "justify-start"}`}>
                      {active && column.numeric ? sort.direction === "asc" ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden /> : null}
                      {label}
                      {active && !column.numeric ? sort.direction === "asc" ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden /> : null}
                    </button>
                  </EvidenceTh>
                );
              })}
            </tr>
          </thead>
          <tbody className="bg-surface">
            {sortedRows.map(row => {
              const checked = selected.includes(row.name);
              const disabled = !checked && selected.length >= 4;
              return (
                <tr key={row.name} aria-selected={checked} onClick={() => { if (!disabled) toggleProspect(row.name); }} className={`group transition-colors duration-150 ${disabled ? "" : "cursor-pointer"} ${checked ? "bg-accent/10 hover:bg-accent/15" : "hover:bg-inset/70"}`}>
                  <EvidenceTd className="px-2 py-1 align-middle">
                    <label onClick={event => event.stopPropagation()} className={`relative -my-1 flex size-11 items-center justify-center md:size-6 ${disabled ? "cursor-not-allowed" : "cursor-pointer"}`}>
                      <input type="checkbox" aria-label={`Compare ${row.name}`} checked={checked} disabled={disabled} onChange={() => toggleProspect(row.name)} className="peer absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed" />
                      <span aria-hidden="true" className="pointer-events-none flex size-4 items-center justify-center rounded-sm border border-[var(--control-edge)] bg-surface text-transparent opacity-0 transition duration-150 group-hover:border-accent/70 group-hover:opacity-100 peer-checked:border-accent peer-checked:bg-accent peer-checked:text-page peer-checked:opacity-100 peer-focus-visible:opacity-100 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent peer-disabled:opacity-40">
                        <Check className="size-3" strokeWidth={3} />
                      </span>
                    </label>
                  </EvidenceTd>
                  {draftSortColumns.map(column => {
                    const hidden = column.hideBelow === "md" ? "hidden md:table-cell" : column.hideBelow === "sm" ? "hidden sm:table-cell" : "";
                    const statsMissing = row.stats_available === false;
                    if (statsMissing && ["gp", "pts", "reb", "ast", "ts_pct", "usg"].includes(column.key)) {
                      return (
                        <EvidenceTd numeric key={column.key} className={`px-3 py-1 align-middle ${hidden}`}>
                          <span className="tabular-nums text-ink-3">–</span>
                        </EvidenceTd>
                      );
                    }
                    const value = column.key === "position"
                      ? [row.position, row.height, row.weight_lbs ? `${Math.round(row.weight_lbs)} lb` : null].filter(Boolean).join(" · ") || "-"
                      : formatDraftValue(row, column.key);
                    return (
                      <EvidenceTd numeric={column.numeric} key={column.key} className={`px-3 py-1 align-middle ${column.key === "name" || column.numeric ? "text-ink" : "text-ink-2"} ${column.key === "name" && checked ? "font-semibold" : ""} ${hidden}`}>
                        {column.numeric ? (
                          <span className={`tabular-nums text-ink${column.key === "pts" ? " font-semibold" : ""}`}>{value}</span>
                        ) : value}
                      </EvidenceTd>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ContinuationFade edge="down" visible={!showAllRows && continuation.edges.down} tone="surface" />
      </div>
      {showAllRows ? (
        <div className="flex items-center justify-between px-1 text-meta tabular-nums text-ink-3">
          <span>All {sortedRows.length} rows</span>
          <button type="button" onClick={() => { setShowAllRows(false); tableScrollRef.current?.scrollTo({ top: 0 }); }} className="font-semibold text-accent underline-offset-2 transition-colors duration-150 hover:underline focus-visible:outline-2 focus-visible:outline-accent">Collapse board</button>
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
