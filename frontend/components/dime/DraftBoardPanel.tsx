"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check } from "lucide-react";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import { mintRankedBoard } from "@/lib/ranked-board-client";
import { draftSortColumns, formatDraftValue, formatHeightInches, rankedBoardEntries, sortDraftRows, type DraftBoardRow, type DraftSort, type DraftSortKey } from "@/lib/draft-board";
import { Button } from "@/components/ds/Button";
import { EvidenceTd, EvidenceTh } from "@/components/ds/EvidenceTable";
import { DataBar } from "@/components/ds/DataBar";
import { SourceLine } from "@/components/ds/SourceLine";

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

function classOptions(season: string, available: string[]) {
  return Array.from(new Set(["2026", season, ...available].filter(Boolean))).sort((a, b) => Number(b) - Number(a));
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
}: {
  rows: DraftBoardRow[];
  season: string;
  availableSeasons: string[];
  coverage?: Coverage;
  boardKind?: "big_board" | "mock_draft";
  orderSemantics?: "rank" | "pick";
  error?: string;
  onSeasonChange: (season: string) => void;
}) {
  const [sort, setSort] = useState<DraftSort>({ key: "board_order", direction: "asc" });
  const [selected, setSelected] = useState<string[]>([]);
  const [compare, setCompare] = useState<ComparePayload | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [creatingBoard, setCreatingBoard] = useState(false);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const [boardError, setBoardError] = useState<string | null>(null);
  const sortedRows = useMemo(() => sortDraftRows(rows, sort), [rows, sort]);
  const selectedRows = useMemo(() => selected.map(name => rows.find(row => row.name === name)).filter((row): row is DraftBoardRow => Boolean(row)), [rows, selected]);
  const orderLabel = orderSemantics === "pick" ? "Pick" : "Rank";
  const boardLabel = boardKind === "mock_draft" ? "Mock draft" : "Big board";
  const covered = availableSeasons.length ? availableSeasons.join(", ") : "none";
  const statsMatched = coverage?.stats_matched ?? rows.filter(row => row.stats_available).length;
  const statsMissing = coverage?.stats_missing ?? rows.filter(row => row.stats_available !== true).length;
  const compareProspects = compare?.prospects ?? [];
  const maxPts = Math.max(0, ...rows.map(row => row.pts ?? 0));
  const selectionActive = selected.length > 0;

  useEffect(() => {
    setSelected([]);
    setCompare(null);
    setCompareError(null);
  }, [season]);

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
        setCompareError("Could not reach the prospect comparison service");
      })
      .finally(() => setCompareLoading(false));
    return () => controller.abort();
  }, [season, selected]);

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
          {error && !error.startsWith("no board rows") ? `The warehouse returned: ${error}. ` : ""}No board rows are stored for this class. Covered classes in this warehouse: {covered}. No substitute class or zero-filled rows are shown.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-meta text-ink-3">{statsMatched} of {coverage?.rows ?? rows.length} stats matched{statsMissing ? ` · ${statsMissing} missing` : ""}</span>
          {selectionActive ? (
            <span className="flex items-center gap-2 rounded-full bg-accent/10 px-2.5 py-0.5 text-meta text-ink">
              <span className="font-semibold tabular-nums">{selected.length} selected</span>
              <a href="#prospect-comparison" className="font-semibold text-accent underline-offset-2 hover:underline">View comparison</a>
              <button type="button" onClick={() => setSelected([])} className="text-ink-3 transition-colors duration-150 hover:text-ink">Clear</button>
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="draft-class" className="text-meta text-ink-3">Class</label>
          <select id="draft-class" value={season} onChange={event => onSeasonChange(event.target.value)} className="h-7 rounded-lg border border-line bg-surface px-2 text-meta text-ink">
            {classOptions(season, availableSeasons).map(option => <option key={option} value={option}>{option}</option>)}
          </select>
          <Button size="sm" variant="secondary" disabled={creatingBoard} onClick={() => void createRankedBoard()}>
            {creatingBoard ? "Creating board…" : "Create ranked board"}
          </Button>
        </div>
      </div>
      {boardError ? <p role="alert" className="text-meta text-red">{boardError}</p> : null}

      <div ref={tableScrollRef} role="region" aria-label={`${season} prospect board`} tabIndex={0} className="max-h-[calc(100dvh-15rem)] overflow-auto rounded-lg border border-line focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
        <table aria-label={`${season} prospect board`} className="w-full min-w-[620px] border-separate border-spacing-0 text-left text-meta md:min-w-[900px]">
          <thead className="bg-inset text-meta text-ink-3">
            <tr>
              <EvidenceTh scope="col" className="sticky top-0 z-10 w-10 bg-inset px-3 py-2 font-normal">Compare</EvidenceTh>
              {draftSortColumns.map(column => {
                const active = sort.key === column.key;
                const label = column.key === "board_order" ? orderLabel : column.label;
                const hidden = column.hideBelow === "md" ? "hidden md:table-cell" : column.hideBelow === "sm" ? "hidden sm:table-cell" : "";
                return (
                  <EvidenceTh numeric={column.numeric} key={column.key} scope="col" aria-sort={active ? sort.direction === "asc" ? "ascending" : "descending" : "none"} className={`sticky top-0 z-10 bg-inset px-3 py-2 font-normal ${hidden}`}>
                    <button type="button" aria-label={`Sort by ${label}`} onClick={() => chooseSort(column.key)} className={`inline-flex min-h-11 w-full items-center gap-1 rounded-sm pl-1 pr-0 text-ink-2 outline-none transition-colors duration-150 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent md:min-h-8 ${column.numeric ? "justify-end" : "justify-start"}`}>
                      {active && column.numeric ? sort.direction === "asc" ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden /> : null}
                      {label}
                      {active && !column.numeric ? sort.direction === "asc" ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden /> : null}
                    </button>
                  </EvidenceTh>
                );
              })}
              <EvidenceTh scope="col" className="sticky top-0 z-10 bg-inset px-3 py-2 font-normal">Coverage</EvidenceTh>
            </tr>
          </thead>
          <tbody className="bg-surface">
            {sortedRows.map(row => {
              const checked = selected.includes(row.name);
              const disabled = !checked && selected.length >= 4;
              const reveal = !checked && !selectionActive;
              const inputReveal = reveal ? "md:opacity-0 md:transition-opacity md:duration-150 md:group-hover:opacity-100 md:group-focus-within:opacity-100" : "";
              const spanReveal = reveal ? "md:opacity-0 md:transition-opacity md:duration-150 md:group-hover:opacity-100 md:group-focus-within:opacity-100" : "";
              return (
                <tr key={row.name} className={`group transition-colors duration-150 hover:bg-inset/70 ${checked ? "bg-accent/5" : ""}`}>
                  <EvidenceTd className="px-3 py-1.5 align-middle">
                    <label className="relative -my-1.5 flex size-11 cursor-pointer items-center justify-center md:size-7">
                      <input type="checkbox" aria-label={`Compare ${row.name}`} checked={checked} disabled={disabled} onChange={() => toggleProspect(row.name)} className={`peer size-4 rounded-sm accent-accent focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40 dark:[color-scheme:dark] max-md:absolute max-md:inset-0 max-md:size-full max-md:opacity-0 ${inputReveal}`} />
                      <span aria-hidden="true" className={`pointer-events-none hidden size-4 items-center justify-center rounded-sm border border-[var(--control-edge)] bg-surface text-transparent peer-checked:border-accent peer-checked:bg-accent peer-checked:text-page peer-checked:opacity-100 peer-focus-visible:opacity-100 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent peer-disabled:opacity-40 max-md:flex ${spanReveal}`}>
                        <Check className="size-3" strokeWidth={3} />
                      </span>
                    </label>
                  </EvidenceTd>
                  {draftSortColumns.map(column => {
                    const hidden = column.hideBelow === "md" ? "hidden md:table-cell" : column.hideBelow === "sm" ? "hidden sm:table-cell" : "";
                    const value = formatDraftValue(row, column.key);
                    const showPtsBar = column.key === "pts" && typeof row.pts === "number" && maxPts > 0;
                    return (
                      <EvidenceTd numeric={column.numeric} key={column.key} className={`px-3 py-1.5 align-middle ${column.key === "name" ? "text-ink" : "text-ink-2"} ${hidden}`}>
                        {showPtsBar ? (
                          <span className="flex items-center justify-end gap-2">
                            <DataBar value={row.pts} domain={[0, maxPts]} anchor="right" tone="accent" className="w-10 shrink-0" labelPosition="hidden" />
                            <span className="tabular-nums text-ink">{value}</span>
                          </span>
                        ) : value}
                      </EvidenceTd>
                    );
                  })}
                  <EvidenceTd className="px-3 py-1.5 align-middle text-meta text-ink-3">{row.stats_available ? "" : "Stats missing"}</EvidenceTd>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <section id="prospect-comparison" aria-labelledby="prospect-comparison-heading" className="scroll-mt-4 border-t border-line pt-5">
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
            <div role="region" aria-label="Selected prospect production comparison" tabIndex={0} className="overflow-x-auto rounded-lg border border-line focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
              <table aria-label="Selected prospect production comparison" className="w-full min-w-[620px] text-left text-meta">
                <thead className="bg-inset text-ink-3">
                  <tr>
                    <EvidenceTh scope="col" className="px-3 py-2 font-normal">Metric</EvidenceTh>
                    {compareProspects.map(prospect => <EvidenceTh numeric key={prospect.requested_name} scope="col" className="px-3 py-2 font-normal">{prospect.player ?? prospect.requested_name}</EvidenceTh>)}
                  </tr>
                </thead>
                <tbody className="">
                  <tr>
                    <th scope="row" className="px-3 py-2 font-normal text-ink-3">Board</th>
                    {compareProspects.map(prospect => {
                      const board = primaryBoard(prospect);
                      return <td key={prospect.requested_name} className="px-3 py-2 text-right tabular-nums">{board?.ORDER ? `${board.BOARD === "mock_draft" ? "Pick" : "Rank"} ${board.ORDER}` : "-"}</td>;
                    })}
                  </tr>
                  <tr>
                    <th scope="row" className="px-3 py-2 font-normal text-ink-3">Position · school</th>
                    {compareProspects.map(prospect => {
                      const board = primaryBoard(prospect);
                      return <td key={prospect.requested_name} className="px-3 py-2 text-right">{[board?.POSITION, board?.SCHOOL].filter(Boolean).join(" · ") || "-"}</td>;
                    })}
                  </tr>
                  <tr>
                    <th scope="row" className="px-3 py-2 font-normal text-ink-3">Size</th>
                    {compareProspects.map(prospect => {
                      const board = primaryBoard(prospect);
                      return <td key={prospect.requested_name} className="px-3 py-2 text-right tabular-nums">{[board?.HEIGHT, board?.WEIGHT_LBS ? `${Math.round(board.WEIGHT_LBS)} lb` : null].filter(Boolean).join(" · ") || "-"}</td>;
                    })}
                  </tr>
                  <tr>
                    <th scope="row" className="px-3 py-2 font-normal text-ink-3">Coverage</th>
                    {compareProspects.map(prospect => <td key={prospect.requested_name} className="px-3 py-2 text-right text-ink-3">{coverageText(prospect)}</td>)}
                  </tr>
                  {compareMetrics.map(metric => (
                    <tr key={metric.key}>
                      <th scope="row" className="px-3 py-2 font-normal text-ink-3">{metric.label}</th>
                      {compareProspects.map(prospect => <td key={prospect.requested_name} className="px-3 py-2 text-right tabular-nums">{statValue(prospect, metric.key, metric.percent)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="grid gap-3 lg:grid-cols-2">
              {compareProspects.map(prospect => {
                const slotView = pickSlotComps(prospect);
                const combineSeason = prospect.combine_comps?.[0]?._season;
                return (
                <article key={prospect.requested_name} className="rounded-lg border border-line p-3">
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
              )})}
            </div>
          </div>
        ) : null}
        {compare?.provenance && selectedRows.length >= 2 && !compareError ? <SourceLine table={compare.provenance.table} asOf={compare.provenance.as_of} /> : null}
      </section>
    </div>
  );
}
