"use client";

import { SourceLine } from "@/components/ds/SourceLine";
import { ChevronDown } from "lucide-react";
import { ErrorSurface } from "@/components/shell/ErrorSurface";
import { useEffect, useMemo, useRef, useState } from "react";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import type { DimeArtifact } from "@/lib/dime-stream";
import { boardReportHtml, boardReportMarkdown, type BoardReport, type ReportBlock } from "@/lib/board-report";
import { nbaTeams } from "../../../lib/teams";
import PinButton from "../PinButton";
import { AskAction } from "../AskAction";
import { Button } from "../../ds/Button";
import { OverflowMenu, OverflowMenuItem } from "../../ds/OverflowMenu";
import { DraftBoardPanel } from "../DraftBoardPanel";
import { draftSortColumns, rankedBoardEntries, sortDraftRows, type DraftBoardRow, type DraftSort } from "@/lib/draft-board";
import { mintRankedBoard } from "@/lib/ranked-board-client";
import { initialTeamParam } from "@/lib/open-in-view";
import { EvidenceTd, EvidenceTh } from "../../ds/EvidenceTable";
import { DataBar, type DataBarDomain } from "../../ds/DataBar";
import { Select } from "../../ds/Select";

import { formatMoneyCompact } from "@/lib/money";


function barDomain(values: (number | null | undefined)[]): DataBarDomain {
  const nums = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const lo = Math.min(0, ...nums);
  const hi = Math.max(0, ...nums);
  return hi > lo ? [lo, hi] : [0, 1];
}

function BarCell({ value, domain, children }: { value: number | null | undefined; domain: DataBarDomain; children: React.ReactNode }) {
  return (
    <span className="flex items-center justify-end gap-2.5">
      <DataBar value={value} domain={domain} signed={domain[0] < 0} anchor="right" tone="accent" className="w-16 shrink-0" labelPosition="hidden" />
      <span className="tabular-nums">{children}</span>
    </span>
  );
}

const money = formatMoneyCompact;
const fractionPct = (v: number | null | undefined) => v == null ? "-" : `${(v * 100).toFixed(1)}%`;
const percentPoints = (v: number | null | undefined) => v == null ? "-" : `${v.toFixed(1)}%`;
const oneDecimal = (v: number | null | undefined) => v == null ? "-" : v.toFixed(1);
const TEAM_KEY = "dime_draft_team_v1";
const teamOptions = nbaTeams.map(item => ({ value: item.abbr, label: `${item.abbr} · ${item.name}` }));
const fitTeamSelectClass = "h-7 w-fit min-w-0 gap-1.5 rounded-full border-transparent bg-transparent px-2 py-0 text-meta font-semibold text-ink shadow-none hover:bg-inset";

function ordinal(value: number) {
  const teens = value % 100;
  if (teens >= 11 && teens <= 13) return `${value}th`;
  const suffix = value % 10 === 1 ? "st" : value % 10 === 2 ? "nd" : value % 10 === 3 ? "rd" : "th";
  return `${value}${suffix}`;
}

const GAP_MEASURES: Record<string, { unit: string; percent?: boolean }> = {
  off_rating: { unit: "ORtg" },
  def_rating: { unit: "DRtg" },
  rebounding: { unit: "REB%", percent: true },
  shooting: { unit: "eFG%", percent: true },
  ball_security: { unit: "TOV%", percent: true },
};

function formatGapValue(gap: Gap) {
  const measure = GAP_MEASURES[gap.factor];
  if (!measure || !Number.isFinite(gap.value)) return null;
  const scaled = measure.percent ? gap.value * 100 : gap.value;
  return `${scaled.toFixed(1)} ${measure.unit}`;
}

function gapEvidenceText(gap: Gap) {
  const value = formatGapValue(gap);
  const standing = `${ordinal(Math.max(1, gap.rank))} of ${gap.of} NBA teams`;
  return [gap.season ?? null, value, standing].filter(Boolean).join(" · ");
}

type FitCap = {
  cap_season?: string | null;
  committed: number | null;
  option_salary: number | null;
  fa_holds: number | null;
  roster_charges?: number | null;
  projected_cap?: number | null;
  projected_room: number | null;
};

function impliedCapCeiling(cap: FitCap) {
  if (cap.projected_cap != null) return cap.projected_cap;
  const parts = [cap.committed, cap.option_salary, cap.roster_charges, cap.projected_room];
  if (parts.some(value => typeof value !== "number" || !Number.isFinite(value))) return null;
  return (cap.committed ?? 0) + (cap.option_salary ?? 0) + (cap.roster_charges ?? 0) + (cap.projected_room ?? 0);
}

function CapTerm({ operator = "", label, value, final = false }: { operator?: string; label: string; value: number | null; final?: boolean }) {
  const negative = final && value != null && value < 0;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className={`text-meta leading-4 ${final ? "font-semibold text-ink-2" : "text-ink-3"}`}>{label}</span>
      <span className="flex items-baseline gap-1.5 whitespace-nowrap">
        <span aria-hidden="true" className={`font-head font-semibold leading-none text-ink ${final ? "text-3xl" : "text-xl"}`}>{operator}</span>
        <span className={`font-head font-semibold tabular-nums leading-none tracking-tight ${final ? "text-[clamp(2rem,3vw,2.7rem)] font-bold" : "text-xl"} ${negative ? "text-red" : "text-ink"}`}>{money(value)}</span>
      </span>
    </div>
  );
}

function FitCapSummary({ cap, capSeason }: { cap: FitCap | null | undefined; capSeason: string | null }) {
  if (!cap) return null;
  const ceiling = impliedCapCeiling(cap);
  const holds = cap.fa_holds != null && cap.fa_holds !== 0 ? cap.fa_holds : null;
  const retainedRoom = cap.projected_room != null && holds != null ? cap.projected_room - holds : null;
  const zeroTerm = (value: number | null | undefined) => value === 0;
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h3 className="font-head text-title font-semibold tracking-tight text-ink">Cap room equation{capSeason ? <span className="whitespace-nowrap">{" · "}{capSeason}</span> : null}</h3>
        {cap.option_salary != null && cap.option_salary > 0 ? (
          <p className="max-w-xl text-meta leading-4 text-ink-3">Counted as exercised. If not exercised, up to {money(cap.option_salary)} of salary relief is offset by recalculated roster charges.</p>
        ) : null}
      </div>
      <div role="group" aria-label={`Cap room equation${capSeason ? ` for ${capSeason}` : ""}`} className="mt-3 flex max-w-full flex-wrap items-end gap-x-7 gap-y-4">
        <CapTerm label="Cap ceiling" value={ceiling} />
        {!zeroTerm(cap.committed) ? <CapTerm operator="−" label="Committed salary" value={cap.committed} /> : null}
        {!zeroTerm(cap.option_salary) ? <CapTerm operator="−" label="Pending options" value={cap.option_salary} /> : null}
        {!zeroTerm(cap.roster_charges ?? null) ? <CapTerm operator="−" label="Incomplete-roster charges" value={cap.roster_charges ?? null} /> : null}
        <CapTerm operator="=" label="Projected room before holds" value={cap.projected_room} final={retainedRoom == null} />
        {retainedRoom != null ? <CapTerm operator="−" label="Active free-agent holds" value={holds} /> : null}
        {retainedRoom != null ? <CapTerm operator="=" label="Room after current holds" value={retainedRoom} final /> : null}
      </div>
    </div>
  );
}

function gapBottomShare(gap: Gap) {
  const of = Math.max(1, gap.of);
  const rank = Math.min(Math.max(1, gap.rank), of);
  return Math.max(1, Math.ceil(((of - rank + 1) / of) * 100));
}

function FitGapLedger({ gaps }: { gaps: Gap[] }) {
  if (!gaps.length) return null;
  const uniformOf = gaps.every(gap => gap.of === gaps[0].of) ? gaps[0].of : null;
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="font-head text-title font-semibold tracking-tight text-ink">Measured roster gaps</h3>
        {uniformOf ? <p className="text-meta leading-4 text-ink-3">Ranked across {uniformOf} NBA teams</p> : null}
      </div>
      <div className="mt-3 border-b border-line-soft">
        {gaps.map(gap => (
          <div key={gap.factor} className="grid grid-cols-[minmax(0,1fr)_7.5rem] items-baseline gap-x-4 border-t border-line-soft py-3">
            <div className="min-w-0">
              <p className="text-ui font-medium leading-5 text-ink">{gap.label}</p>
              {gap.season ? <p className="mt-0.5 whitespace-nowrap text-meta leading-4 text-ink-3">{gap.season}</p> : null}
            </div>
            <div className="text-right">
              <p className="whitespace-nowrap font-head text-lg font-semibold leading-none tracking-tight text-ink tabular-nums">{formatGapValue(gap)}</p>
              <p className="mt-1 whitespace-nowrap text-meta leading-4">
                <span className="font-medium text-ink-2">bottom {gapBottomShare(gap)}%</span>
                <span className="text-ink-3"> · {ordinal(Math.max(1, gap.rank))}{uniformOf ? "" : ` of ${gap.of}`}</span>
              </p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

type FitKeyStat = "ppg" | "rpg" | "apg" | "fg3_pct" | "stocks";

const GAP_KEY_STATS: Record<string, { key: FitKeyStat; label: string }> = {
  off_rating: { key: "ppg", label: "PPG" },
  def_rating: { key: "stocks", label: "STL + BLK" },
  rebounding: { key: "rpg", label: "RPG" },
  shooting: { key: "fg3_pct", label: "3P%" },
  ball_security: { key: "apg", label: "APG" },
};

function fitKeyStatValue(row: Target, key: FitKeyStat) {
  if (key === "stocks") return row.spg == null && row.bpg == null ? null : (row.spg ?? 0) + (row.bpg ?? 0);
  return row[key];
}

function formatFitStat(key: FitKeyStat, value: number | null) {
  if (value == null) return "-";
  return key === "fg3_pct" ? fractionPct(value) : oneDecimal(value);
}

type FitGroup = { gap: Gap | null; key: FitKeyStat; keyLabel: string; rows: Target[] };
type FitGrouping = { groups: FitGroup[]; omitted: Target[]; keyLabels: string[] };

function groupFitTargets(targets: Target[], gaps: Gap[]): FitGrouping {
  const usable = gaps.filter(gap => GAP_KEY_STATS[gap.factor]);
  if (!usable.length) {
    const rows = targets.filter(row => row.ppg != null).sort((a, b) => (b.ppg ?? -Infinity) - (a.ppg ?? -Infinity));
    return { groups: rows.length ? [{ gap: null, key: "ppg", keyLabel: "PPG", rows }] : [], omitted: targets.filter(row => row.ppg == null), keyLabels: ["PPG"] };
  }
  const groups: FitGroup[] = usable.map(gap => ({ gap, key: GAP_KEY_STATS[gap.factor].key, keyLabel: GAP_KEY_STATS[gap.factor].label, rows: [] }));
  const keyLabels = Array.from(new Set(groups.map(group => group.keyLabel)));
  const fractions = groups.map(group => {
    const order = targets.map((row, index) => ({ index, value: fitKeyStatValue(row, group.key) }))
      .sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));
    const measured = order.filter(entry => entry.value != null).length;
    const map = new Map<number, number>();
    order.forEach((entry, position) => map.set(entry.index, entry.value == null ? Infinity : position / Math.max(1, measured - 1)));
    return map;
  });
  const omitted: Target[] = [];
  targets.forEach((row, index) => {
    let best = -1;
    let bestFraction = Infinity;
    fractions.forEach((map, groupIndex) => {
      const fraction = map.get(index) ?? Infinity;
      if (fraction < bestFraction) { bestFraction = fraction; best = groupIndex; }
    });
    if (best === -1) omitted.push(row);
    else groups[best].rows.push(row);
  });
  for (const group of groups) {
    group.rows.sort((a, b) => (fitKeyStatValue(b, group.key) ?? -Infinity) - (fitKeyStatValue(a, group.key) ?? -Infinity));
  }
  const populated = groups.filter(group => group.rows.length);
  const empty = groups.filter(group => !group.rows.length);
  return {
    groups: [...populated, ...empty],
    omitted,
    keyLabels,
  };
}

function fitContextText(row: Target, key: FitKeyStat) {
  const stocks = fitKeyStatValue(row, "stocks");
  const pieces: (string | null)[] = key === "ppg"
    ? [row.fg3_pct != null ? `${fractionPct(row.fg3_pct)} 3P` : null, row.apg != null ? `${oneDecimal(row.apg)} APG` : null]
    : key === "stocks"
      ? [row.rpg != null ? `${oneDecimal(row.rpg)} RPG` : null]
      : key === "rpg"
        ? [stocks != null ? `${oneDecimal(stocks)} STL + BLK` : null]
        : key === "fg3_pct"
          ? [row.ppg != null ? `${oneDecimal(row.ppg)} PPG` : null, row.apg != null ? `${oneDecimal(row.apg)} APG` : null]
          : [row.ppg != null ? `${oneDecimal(row.ppg)} PPG` : null, row.fg3_pct != null ? `${fractionPct(row.fg3_pct)} 3P` : null];
  return pieces.filter(Boolean).join(" · ");
}

function capHoldKind(row: Target): "option" | "uncounted" | "counted" | "unknown" | null {
  if (row.cap_hold == null) return null;
  const faType = String(row.fa_type ?? "");
  const dependency = row.scenario_dependency ?? (faType.includes("option") ? "option_decision_required" : faType === "ufa" || faType === "rfa" ? "active_expired_contract" : "active_type_unknown");
  if (dependency === "option_decision_required") return "option";
  if (row.active_in_baseline === false) return "uncounted";
  if (dependency === "active_expired_contract" || row.active_in_baseline) return "counted";
  return "unknown";
}

function useHiddenRowCount(scrollRef: React.RefObject<HTMLDivElement | null>, grouping: FitGrouping) {
  const [hidden, setHidden] = useState(0);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      const bottom = el.getBoundingClientRect().bottom;
      if (!bottom) { setHidden(0); return; }
      let count = 0;
      el.querySelectorAll("tbody tr").forEach(row => {
        if (row.getBoundingClientRect().bottom > bottom + 4) count += 1;
      });
      setHidden(count);
    };
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(el);
    return () => {
      el.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [scrollRef, grouping]);
  return hidden;
}

function FitTargets({ teamName, targets, grouping }: { teamName: string; targets: Target[]; grouping: FitGrouping }) {
  const { groups, omitted, keyLabels } = grouping;
  const visibleGroups = groups.filter(group => group.rows.length);
  const unaddressed = groups.filter(group => !group.rows.length && group.gap);
  const optionPending = targets.filter(row => capHoldKind(row) === "option");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const hiddenRows = useHiddenRowCount(scrollRef, grouping);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={scrollRef} role="region" aria-label={`${teamName} fit targets`} tabIndex={0} className="draft-fit-scroll max-h-[32rem] min-h-0 w-full max-w-full flex-1 overflow-x-auto overflow-y-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
        {!visibleGroups.length ? <p className="py-3 text-meta text-ink-3">No ranked target groups are available.</p> : null}
        {visibleGroups.length ? (
        <div className="draft-fit-groups">
        {visibleGroups.map(group => {
          return (
            <article key={group.gap?.factor ?? "all-targets"} className="draft-fit-group flex min-w-0 max-w-full flex-col">
              <header className="sticky top-0 z-10 flex items-baseline justify-between gap-3 border-b border-line-soft bg-material-inset pb-2.5 pt-1">
                <h4 className="font-head text-title font-semibold tracking-tight text-ink">{group.gap?.label ?? "Target pool"}</h4>
                <p className="shrink-0 text-meta leading-4 text-ink-3">{group.rows.length} target{group.rows.length === 1 ? "" : "s"}</p>
              </header>
              <table className="draft-fit-table text-left text-ui">
                <thead className="text-meta text-ink-3">
                  <tr>
                    <EvidenceTh className="pb-2 pr-2 font-normal">Player</EvidenceTh>
                    <EvidenceTh numeric className="whitespace-nowrap pb-2 pr-2 font-semibold text-ink-2">{group.keyLabel}</EvidenceTh>
                    <EvidenceTh numeric className="whitespace-nowrap pb-2 pr-2 font-normal">Cap hold</EvidenceTh>
                    <EvidenceTh numeric className="whitespace-nowrap pb-2 font-normal">Availability</EvidenceTh>
                  </tr>
                </thead>
                <tbody>
                  {group.rows.map(row => {
                    const keyValue = fitKeyStatValue(row, group.key);
                    const context = fitContextText(row, group.key);
                    const holdKind = capHoldKind(row);
                    const holdNote = holdKind === "uncounted" ? "not currently counted" : holdKind === "unknown" ? "status unavailable" : null;
                    return (
                      <tr key={row.name} className="group transition-colors duration-150 hover:bg-material-panel/70">
                        <EvidenceTd className="truncate border-b border-line-soft py-2.5 pr-2" title={row.name}>
                          <span className="block truncate text-body font-medium leading-5 text-ink">{row.name}</span>
                          <span className="mt-0.5 flex min-w-0 items-center text-meta text-ink-3"><TeamDot team={row.team} className="mr-1.5" /><span className="min-w-0 truncate">{row.team} · {faTypeLabel(row.fa_type)}{context ? ` · ${context}` : ""}</span></span>
                        </EvidenceTd>
                        <EvidenceTd numeric className="border-b border-line-soft py-2.5 pr-2 align-middle font-semibold tabular-nums text-ink">{formatFitStat(group.key, keyValue)}</EvidenceTd>
                        <EvidenceTd numeric className="border-b border-line-soft py-2.5 pr-2 align-middle tabular-nums">
                          <span className="block font-medium text-ink-2">{money(row.cap_hold)}</span>
                          {holdNote ? <span className="mt-0.5 block whitespace-nowrap text-meta leading-4 text-ink-3">{holdNote}</span> : null}
                        </EvidenceTd>
                        <EvidenceTd numeric className="whitespace-nowrap border-b border-line-soft py-2.5 align-middle tabular-nums text-ink-2">
                          {row.gp != null ? <><span className="font-medium text-ink">{row.gp}</span> <span className="text-meta text-ink-3">games</span></> : "-"}
                        </EvidenceTd>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </article>
          );
        })}
        </div>
        ) : null}
      </div>
      {hiddenRows > 0 ? <div aria-hidden="true" className="pointer-events-none relative z-10 -mt-10 h-10 bg-gradient-to-t from-material-inset to-transparent" /> : null}
      {hiddenRows > 0 ? <p className="mt-2 text-meta leading-4 text-ink-3">{hiddenRows} more target{hiddenRows === 1 ? "" : "s"} below</p> : null}
      {unaddressed.map(group => <p key={group.gap!.factor} className="mt-3 text-meta leading-5 text-ink-3">No targets are ranked for {group.gap!.label}.</p>)}
      {optionPending.length ? <p className="mt-3 text-meta leading-5 text-ink-3">{optionPending.length === 1 ? "Cap hold depends on a pending option decision" : "Cap holds depend on pending option decisions"}: {optionPending.map(row => row.name).join(", ")}.</p> : null}
      {omitted.length ? <p className="mt-2 text-meta leading-5 text-ink-3">{omitted.length} target{omitted.length === 1 ? " is" : "s are"} not ranked because the key statistics are unavailable: {keyLabels.join(", ")}.</p> : null}
    </div>
  );
}

function prospectCoverageDetail(rows: DraftBoardRow[], coverage?: { rows?: number; stats_matched?: number; stats_missing?: number }) {
  const total = coverage?.rows ?? rows.length;
  const matched = coverage?.stats_matched ?? rows.filter(row => row.stats_available ?? [
    row.gp, row.pts, row.reb, row.ast, row.ts_pct, row.usg,
  ].some(value => value != null)).length;
  const missing = coverage?.stats_missing ?? Math.max(0, total - matched);
  return missing > 0 ? `Stats unavailable for ${missing} prospect${missing === 1 ? "" : "s"}` : undefined;
}

type Provenance = { table?: string; as_of?: string | null };
type Block<T> = { ok?: boolean; error?: string; provenance?: Provenance } & T;

import { faTypeLabel } from "@/lib/contract-labels";
import { provenanceLine } from "@/lib/provenance";
import { TeamDot } from "../TeamDot";

type AgentRow = { name: string; team: string; fa_type: string; prior_salary: number | null; cap_hold: number | null };
type RoomRow = { team: string; cap_season?: string | null; committed: number | null; option_salary: number | null; fa_holds: number | null; roster_charges: number | null; projected_room: number | null };
type Gap = { factor: string; label: string; value: number; rank: number; of: number; season?: string | null };
type Target = { name: string; team: string; fa_type: string; prior_salary: number | null; cap_hold: number | null; ppg: number | null; rpg: number | null; apg: number | null; spg: number | null; bpg: number | null; fg3_pct: number | null; gp: number | null; scenario_dependency?: string | null; active_in_baseline?: boolean | null };

type Draft = {
  ok: boolean;
  team: string;
  season: string;
  error?: string;
  blocks: {
    board: Block<{ season?: string; board?: "big_board" | "mock_draft"; order_semantics?: "rank" | "pick"; rows: DraftBoardRow[]; available_seasons?: string[]; coverage?: { rows?: number; stats_matched?: number; stats_missing?: number } }>;
    free_agents: Block<{ rows: AgentRow[] }>;
    cap_room: Block<{ rows: RoomRow[]; cap_season?: string | null }>;
    fit: Block<{ team: string; cap_season?: string | null; gaps: Gap[]; cap: FitCap | null; targets: Target[]; errors: string[] }>;
  };
};

const draftWorkspaceCss = `
.tools-view > .draft-workspace {
  min-height: max-content;
  position: relative;
}
.draft-fit-groups {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 21rem), 1fr));
  align-items: stretch;
  gap: 28px 36px;
}
.draft-fit-table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
}
.draft-fit-scroll {
  scrollbar-width: thin;
  scrollbar-color: var(--line-strong) transparent;
}
.draft-fit-table th:nth-child(1), .draft-fit-table td:nth-child(1) { width: 47%; position: sticky; left: 0; z-index: 1; background: var(--material-inset); }
.draft-fit-table th:nth-child(2), .draft-fit-table td:nth-child(2) { width: 16%; }
.draft-fit-table th:nth-child(3), .draft-fit-table td:nth-child(3) { width: 19%; }
.draft-fit-table th:nth-child(4), .draft-fit-table td:nth-child(4) { width: 18%; }
@media (max-width: 520px) {
  .draft-fit-table { min-width: 29rem; }
}
.draft-pin-action {
  opacity: 0;
  transition: opacity var(--motion-fast) var(--ease-out-strong);
}
.draft-section:hover .draft-pin-action,
.draft-pin-action:focus-within,
.draft-pin-action:has([data-state="open"]) {
  opacity: 1;
}
@media (hover: none) {
  .draft-pin-action {
    opacity: 1;
  }
}
@media (prefers-reduced-motion: reduce) {
  .draft-pin-action {
    transition: none;
  }
}
.draft-workspace h1,
.draft-workspace h2,
.draft-workspace h3,
.draft-workspace .font-head {
  word-spacing: 0.1em;
}
`;

const artifact = (title: string, columns: string[], rows: (string | number)[][], provenance?: Provenance): DimeArtifact => ({
  kind: "table",
  title,
  columns: columns.map(label => ({ key: label.toLowerCase().replace(/[^a-z0-9]+/g, "_"), label })),
  rows,
  provenance: { origin: "warehouse", liveSources: [], capability: "product_draft", asOf: provenance?.as_of ?? undefined },
});

function Section({ title, cite, pin, actions, children, sourceDetail, className = "" }: { title: string; cite?: Provenance; pin?: DimeArtifact; actions?: React.ReactNode; children: React.ReactNode; sourceDetail?: string; className?: string }) {
  return (
    <section className={`draft-section flex min-w-0 flex-col border-t border-line pt-4 ${className}`}>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="font-head text-lg font-semibold tracking-tight text-ink">{title}</h2>
        {actions || pin ? (
          <span className="flex items-center gap-2">
            {actions}
            {pin && <span className="draft-pin-action"><PinButton artifact={pin} /></span>}
          </span>
        ) : null}
      </div>
      <div className="min-h-12 flex-1">{children}</div>
      <SourceLine table={cite?.table} asOf={cite?.as_of ? String(cite.as_of) : null} extra={sourceDetail} className="mt-1.5! pt-0!" />
    </section>
  );
}

function BlockError({ block, empty }: { block: { ok?: boolean; error?: string }; empty: string }) {
  const coverageGap = block.error && /^no .{0,40}rows/i.test(block.error);
  return <p className="py-2 text-meta text-ink-3">{coverageGap ? empty : block.error ?? empty}</p>;
}

export default function DraftView({ onAsk, initialTeam }: { onAsk?: (text: string, context?: import("@/lib/view-context").ViewContext) => void; initialTeam?: string }) {
  const [team, setTeam] = useState(initialTeam ?? initialTeamParam() ?? "NYK");
  const [draftClass, setDraftClass] = useState("");
  const [data, setData] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [boardSort, setBoardSort] = useState<DraftSort>({ key: "board_order", direction: "asc" });
  const [creatingBoard, setCreatingBoard] = useState(false);
  const [boardError, setBoardError] = useState<string | null>(null);

  useEffect(() => {
    if (!initialTeam && !initialTeamParam()) {
      try {
        const saved = window.localStorage.getItem(TEAM_KEY);
        if (saved && nbaTeams.some(item => item.abbr === saved)) setTeam(saved);
      } catch {}
    }
  }, [initialTeam]);

  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("team", team);
    window.history.replaceState(null, "", url);
  }, [team]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetch(`${BACKEND}${apiPath(`/draft?team=${encodeURIComponent(team)}&class_year=${encodeURIComponent(draftClass)}`)}`)
      .then(response => response.json())
      .then(value => {
        if (!active) return;
        if (!value.ok) setError(value.error ?? "Could not load the draft workspace");
        else setData(value);
      })
      .catch(() => { if (active) setError("Could not load the draft workspace"); })
      .finally(() => { if (active) setLoading(false); });
    try { window.localStorage.setItem(TEAM_KEY, team); } catch {}
    return () => { active = false; };
  }, [team, draftClass, attempt]);

  const blocks = data?.blocks;
  const boardRows = blocks?.board?.rows ?? [];
  const agentRows = blocks?.free_agents?.rows ?? [];
  const roomRows = blocks?.cap_room?.rows ?? [];
  const fit = blocks?.fit;
  const fitGrouping = useMemo(() => fit?.targets?.length ? groupFitTargets(fit.targets, fit.gaps ?? []) : null, [fit]);
  const shownTeam = data?.team ?? team;
  const teamName = nbaTeams.find(item => item.abbr === shownTeam)?.name ?? shownTeam;
  const boardKind = blocks?.board?.board;
  const boardIsMock = boardKind === "mock_draft";
  const boardOrderSemantics = blocks?.board?.order_semantics ?? (boardIsMock ? "pick" : boardKind === "big_board" ? "rank" : undefined);
  const boardTitle = boardIsMock ? "Mock draft" : boardKind === "big_board" ? "Big board" : "Prospect board";
  const boardOrderLabel = boardOrderSemantics === "pick" ? "Pick" : boardOrderSemantics === "rank" ? "Rank" : "Order";
  const boardPopulation = boardIsMock ? "Mock-draft population" : boardKind === "big_board" ? "Big-board population" : "Board population identity unavailable";
  const boardOrderMeaning = boardOrderSemantics === "pick"
    ? "order is a projected team-placement pick."
    : boardOrderSemantics === "rank"
      ? "order is a talent rank, not team placement."
      : "order semantics are unavailable.";
  const boardSemantics = boardKind ? `${boardPopulation} · ${boardOrderMeaning}` : `${boardPopulation}.`;
  const boardOrder = (row: DraftBoardRow) => row.board_order ?? row.pick;
  const capSeason = blocks?.cap_room?.cap_season ?? fit?.cap_season ?? fit?.cap?.cap_season ?? null;
  const capRoomTitle = capSeason ? `${capSeason} cap room` : "Cap room";
  const fitCapSeason = fit?.cap_season ?? fit?.cap?.cap_season ?? capSeason;
  const shownTeamRoom = roomRows.find(row => row.team === shownTeam);
  const fitCap = fit?.cap ? { ...fit.cap, roster_charges: fit.cap.roster_charges ?? shownTeamRoom?.roster_charges ?? null } : null;
  const salaryDomain = barDomain(agentRows.map(row => row.prior_salary));
  const roomDomain = barDomain(roomRows.map(row => row.projected_room));
  const classChoices = Array.from(new Set([blocks?.board?.season ?? draftClass, ...(blocks?.board?.available_seasons ?? [])].filter(Boolean))).sort((a, b) => Number(b) - Number(a));
  const sortedBoardRows = useMemo(() => sortDraftRows(boardRows, boardSort), [boardRows, boardSort]);

  async function createRankedBoard() {
    if (!sortedBoardRows.length || creatingBoard) return;
    setCreatingBoard(true);
    setBoardError(null);
    const season = blocks?.board?.season ?? draftClass;
    const activeColumn = draftSortColumns.find(column => column.key === boardSort.key);
    const title = boardSort.key === "board_order" ? `${season} draft ${boardTitle.toLowerCase()}` : `${season} prospects by ${activeColumn?.label ?? "board order"}`;
    const created = await mintRankedBoard(title, {
      population: "draft",
      season,
      entries: rankedBoardEntries(sortedBoardRows),
      tiers: [{ label: "Top tier" }, { label: "Rotation tier" }, { label: "Watch tier" }],
    });
    setCreatingBoard(false);
    if (!created) {
      setBoardError("The ranked board could not be saved. Try again; no local substitute was created.");
      return;
    }
    window.location.assign(`/board?id=${encodeURIComponent(created.object_id)}`);
  }

  const boardPin = () => artifact(
    `${boardTitle} ${blocks?.board?.season ?? ""}`,
    [boardOrderLabel.toLowerCase(), "player", "pos", "school · club", "gp", "pts", "reb", "ast", "ts%", "usg"],
    boardRows.map((row: DraftBoardRow) => [boardOrder(row), row.name, row.position ?? "", row.school ?? "", row.gp ?? "", row.pts ?? "", row.reb ?? "", row.ast ?? "", row.ts_pct != null ? fractionPct(row.ts_pct) : "", row.usg != null ? percentPoints(row.usg) : ""]),
    blocks?.board?.provenance);

  const agentsPin = () => artifact(
    "2027 free agents",
    ["player", "team", "type", "prior salary", "cap hold"],
    agentRows.map(row => [row.name, row.team, faTypeLabel(row.fa_type), money(row.prior_salary), money(row.cap_hold)]),
    blocks?.free_agents?.provenance);

  const roomPin = () => artifact(
    capRoomTitle,
    ["team", "committed", "options", "fa holds", "roster charges", "projected room"],
    roomRows.map(row => [row.team, money(row.committed), money(row.option_salary), money(row.fa_holds), money(row.roster_charges), money(row.projected_room)]),
    blocks?.cap_room?.provenance);

  const fitPin = () => artifact(
    `${shownTeam} fit targets`,
    ["player", "team", "type", "prior salary", "ppg", "rpg", "apg"],
    (fit?.targets ?? []).map(row => [row.name, row.team, faTypeLabel(row.fa_type), money(row.prior_salary), row.ppg ?? "", row.rpg ?? "", row.apg ?? ""]),
    fit?.provenance);

  const buildReport = (): BoardReport => {
    const report: ReportBlock[] = [];
    report.push({
      heading: boardTitle,
      meta: [`season ${blocks?.board?.season ?? "-"}`, boardIsMock ? "mock-draft picks" : boardKind === "big_board" ? "big-board ranks" : "board identity unavailable"],
      table: { columns: [boardOrderLabel, "Player", "Pos", "School · club", "PTS", "REB", "AST", "TS%"], rows: boardRows.map((row: DraftBoardRow) => [String(boardOrder(row)), row.name, row.position ?? "-", row.school ?? "-", row.pts != null ? String(row.pts) : "-", row.reb != null ? String(row.reb) : "-", row.ast != null ? String(row.ast) : "-", fractionPct(row.ts_pct)]) },
      lines: [boardSemantics, `${provenanceLine(blocks?.board?.provenance?.table, blocks?.board?.provenance?.as_of)}`],
    });
    report.push({
      heading: "2027 free agents",
      table: { columns: ["Player", "Team", "Type", "Prior salary", "Cap hold"], rows: agentRows.map(row => [row.name, row.team, faTypeLabel(row.fa_type), money(row.prior_salary), money(row.cap_hold)]) },
      lines: [`${provenanceLine(blocks?.free_agents?.provenance?.table, blocks?.free_agents?.provenance?.as_of)}`],
    });
    report.push({
      heading: capRoomTitle,
      table: { columns: ["Team", "Committed", "Options", "FA holds", "Charges", "Projected room"], rows: roomRows.map(row => [row.team, money(row.committed), money(row.option_salary), money(row.fa_holds), money(row.roster_charges), money(row.projected_room)]) },
      lines: [`${provenanceLine(blocks?.cap_room?.provenance?.table, blocks?.cap_room?.provenance?.as_of)}`],
    });
    if (fit) {
      const lines: string[] = [];
      if (fit.gaps.length) lines.push(`Gaps: ${fit.gaps.map(gap => `${gap.label}, ${gapEvidenceText(gap)}`).join(" · ")}`);
      if (fitCap) {
        lines.push(`Cap room equation${fitCapSeason ? ` for ${fitCapSeason}` : ""}: ${money(impliedCapCeiling(fitCap))} ceiling − ${money(fitCap.committed)} committed − ${money(fitCap.option_salary)} pending options − ${money(fitCap.roster_charges)} roster charges = ${money(fitCap.projected_room)} before active holds`);
        if (fitCap.fa_holds != null && fitCap.projected_room != null) lines.push(`Active free-agent holds: ${money(fitCap.fa_holds)} · room if retained: ${money(fitCap.projected_room - fitCap.fa_holds)}`);
      }
      lines.push(...fit.errors);
      report.push({
        heading: `${teamName} fit`,
        table: { columns: ["Player", "Team", "Type", "Prior salary", "PPG", "RPG", "APG"], rows: fit.targets.map(row => [row.name, row.team, faTypeLabel(row.fa_type), money(row.prior_salary), row.ppg != null ? String(row.ppg) : "-", row.rpg != null ? String(row.rpg) : "-", row.apg != null ? String(row.apg) : "-"]) },
        lines: [...lines, `${provenanceLine(fit.provenance?.table, fit.provenance?.as_of)}`],
      });
    }
    return { title: `Draft & free agency · ${teamName}`, subtitle: "Dime draft workspace", generated: new Date().toISOString(), blocks: report };
  };

  const exportReport = (pdf: boolean) => {
    setExporting(true);
    try {
      const report = buildReport();
      if (pdf) {
        const win = window.open("", "_blank");
        if (!win) { setError("Pop-up blocked. Allow pop-ups to export the PDF report."); return; }
        win.document.write(boardReportHtml(report));
        win.document.close();
        win.print();
      } else {
        const url = URL.createObjectURL(new Blob([boardReportMarkdown(report)], { type: "text/markdown;charset=utf-8;" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = `draft-${shownTeam.toLowerCase()}-report.md`;
        a.click();
        URL.revokeObjectURL(url);
      }
    } finally { setExporting(false); }
  };

  const askText = () => `Scout the ${teamName} draft and free agency: the prospect board, the 2027 free agent class against their cap room, and fit targets for their roster gaps.`;
  const leadGap = fitGrouping?.groups.find(group => group.rows.length && group.gap)?.gap ?? fit?.gaps?.[0] ?? null;
  const fitRankedTargetCount = fitGrouping?.groups.reduce((count, group) => count + group.rows.length, 0) ?? 0;
  const fitTargetSummary = fitRankedTargetCount
    ? `${fitRankedTargetCount} ranked target${fitRankedTargetCount === 1 ? "" : "s"}`
    : "No ranked targets";

  return (
    <div className="workspace-page workspace-page-compact draft-workspace">
      <style>{draftWorkspaceCss}</style>
      <header className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <h1 className="ds-page-title">Draft & free agency</h1>
        <span className="flex items-center gap-1.5">
          <TeamDot team={team} />
          <label htmlFor="draft-team" className="text-meta text-ink-3">Fit team</label>
          <Select id="draft-team" aria-label="Fit team" value={team} onValueChange={setTeam} options={teamOptions} className={fitTeamSelectClass} contentClassName="w-64" />
        </span>
        {classChoices.length > 1 && (
          <span className="flex items-center gap-1.5">
            <label htmlFor="draft-class" className="text-meta text-ink-3">Class</label>
            <Select id="draft-class" aria-label="Draft class" value={blocks?.board?.season ?? draftClass} onValueChange={setDraftClass} options={classChoices.map(option => ({ value: option, label: option }))} className="h-7 w-fit min-w-0 gap-1 rounded-md border-transparent bg-transparent px-1.5 py-0 text-meta font-semibold text-ink tabular-nums shadow-none hover:bg-inset" contentClassName="w-28 min-w-0" />
          </span>
        )}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
          {data && (
            <span className="flex items-center gap-1">
              <OverflowMenu label="Export report actions" trigger={<>Report<ChevronDown size={13} aria-hidden="true" className="text-ink-3" /></>}>
                <OverflowMenuItem disabled={exporting} onSelect={() => exportReport(false)}>Report (.md)</OverflowMenuItem>
                <OverflowMenuItem disabled={exporting} onSelect={() => exportReport(true)}>Report (PDF)</OverflowMenuItem>
              </OverflowMenu>
              <AskAction onAsk={onAsk} variant="quiet" className="h-8 text-ink-2" label="Scouting brief" text={askText()} context={{ kind: "draft_scout", summary: `${teamName} draft + free agency`, entities: { team: teamName } }} />
            </span>
          )}
        </div>
      </header>
      {boardError ? <p role="alert" className="mb-2 text-meta text-red">{boardError}</p> : null}

      {loading && !blocks && (
        <div role="status" aria-label="Loading the draft workspace" className="rounded-3xl bg-material-panel px-6 py-8 shadow-material-panel">
          <p className="font-head text-title font-semibold tracking-tight text-ink">Loading the draft workspace…</p>
          <p className="mt-2 text-ui text-ink-2">Board, fit and cap evidence for {teamName}.</p>
        </div>
      )}
      {((loading && blocks) || (error && blocks && !loading)) && (
        <div aria-live="polite" className="mb-2 text-meta">
          {loading && blocks && <span role="status" className="text-ink-3">Updating to {team}…</span>}
          {error && blocks && !loading && <span role="alert" className="text-red">{error}. Showing the last completed workspace; no sample data is substituted. <button type="button" className="ml-2 font-bold underline" onClick={() => setAttempt(current => current + 1)}>Try again</button></span>}
        </div>
      )}
      {error && !loading && !blocks && (
        <ErrorSurface
          compact
          level={2}
          title="The draft workspace couldn't be loaded"
          detail="Dime couldn't reach the board, fit and cap data for this workspace right now. Nothing was lost — retrying reloads the same workspace."
          onRetry={() => setAttempt(current => current + 1)}
        />
      )}

      {blocks && (
        <div className="grid items-start gap-x-12 gap-y-6 sm:grid-cols-2">
          <section aria-labelledby="draft-fit-headline" className="draft-section overflow-hidden rounded-3xl bg-material-panel shadow-material-panel sm:col-span-2 lg:flex lg:max-h-[calc(100dvh-8.5rem)] lg:min-h-[34rem] lg:flex-col">
            <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(19rem,30%)_minmax(0,1fr)]">
              <div className="flex min-h-0 min-w-0 flex-col px-5 py-6 sm:px-7 lg:px-8 lg:py-7">
                <p className="text-meta leading-4 text-ink-3">{teamName}{fitCapSeason ? ` · ${fitCapSeason} cap projection` : ""}</p>
                <h2 id="draft-fit-headline" className="mt-1.5 font-head text-lg font-semibold tracking-tight text-ink">Team fit</h2>
                {leadGap ? (
                  <p className="mt-1 text-ui leading-5 text-ink-2">
                    {leadGap.label} is the lead gap{formatGapValue(leadGap) ? ` · ${formatGapValue(leadGap)}` : ""} · bottom {gapBottomShare(leadGap)}%
                  </p>
                ) : null}
                <div className="mt-5">
                  <FitGapLedger gaps={fit?.gaps ?? []} />
                </div>
              </div>
              <div className="flex min-h-0 min-w-0 flex-col border-t border-line-soft bg-material-inset lg:border-l lg:border-t-0">
                <div className="flex items-start justify-between gap-4 px-5 pb-3 pt-5 sm:px-6">
                  <div className="min-w-0">
                    <h3 className="font-head text-title font-semibold tracking-tight text-ink">Target evidence</h3>
                    <p className="mt-1 text-meta leading-4 text-ink-3">{fitTargetSummary}</p>
                  </div>
                  {fit?.targets.length ? <span className="draft-pin-action shrink-0"><PinButton artifact={fitPin()} /></span> : null}
                </div>
                <div className="flex min-h-0 flex-1 flex-col px-5 pb-5 sm:px-6">
                  {!fit?.ok && !fit?.gaps.length && !fit?.targets.length ? <BlockError block={fit ?? {}} empty="No fit data." /> : null}
                  {fit?.targets.length && fitGrouping ? <FitTargets teamName={teamName} targets={fit.targets} grouping={fitGrouping} /> : null}
                </div>
                <div className="mt-auto border-t border-line-soft px-5 py-3 sm:px-6">
                  {Boolean(fit?.errors.length) && <p className="mb-1 text-meta leading-5 text-ink-3">{fit!.errors.join(" · ")}</p>}
                  <SourceLine table={fit?.provenance?.table} asOf={fit?.provenance?.as_of ? String(fit.provenance.as_of) : null} className="mt-0! pt-0!" />
                </div>
              </div>
            </div>
            {fitCap ? <div className="shrink-0 border-t border-line-soft px-5 py-4 sm:px-7 lg:px-8"><FitCapSummary cap={fitCap} capSeason={fitCapSeason} /></div> : null}
          </section>

          <Section
            title={`${boardTitle}${blocks.board?.season ? ` · ${blocks.board?.season}` : ""}`}
            cite={blocks.board?.provenance}
            pin={blocks.board?.ok && boardRows.length ? boardPin() : undefined}
            sourceDetail={prospectCoverageDetail(blocks.board?.rows ?? [], blocks.board?.coverage)}
            className="sm:col-span-2"
            actions={sortedBoardRows.length > 0 ? (
              <Button size="sm" variant="secondary" disabled={creatingBoard} onClick={() => void createRankedBoard()}>
                {creatingBoard ? "Creating board…" : "Create ranked board"}
              </Button>
            ) : undefined}
          >
            <DraftBoardPanel
              rows={blocks.board?.rows}
              season={blocks.board?.season ?? draftClass}
              availableSeasons={blocks.board?.available_seasons ?? []}
              boardKind={blocks.board?.board}
              orderSemantics={blocks.board?.order_semantics}
              error={blocks.board?.error}
              onSeasonChange={setDraftClass}
              sort={boardSort}
              onSortChange={setBoardSort}
            />
          </Section>

          <Section title="2027 free agents" cite={blocks.free_agents?.provenance} pin={blocks.free_agents?.ok ? agentsPin() : undefined}>
            {agentRows.length ? (
              <div role="region" aria-label="2027 free agents" tabIndex={0} className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
                <table className="w-full text-left text-ui">
                  <thead className=" text-meta text-ink-3">
                    <tr>{[
                      { label: "Player" },
                      { label: "Team" },
                      { label: "Type" },
                      { label: "Prior salary", numeric: true },
                      { label: "Cap hold", numeric: true },
                    ].map(column => <EvidenceTh numeric={column.numeric} key={column.label} className="pb-2 pr-3 font-normal">{column.label}</EvidenceTh>)}</tr>
                  </thead>
                  <tbody className="">
                    {agentRows.map(row => (
                      <tr key={`${row.name}-${row.team}`} className="group transition-colors duration-150 hover:bg-inset/70">
                        <EvidenceTd className="py-2 pr-3 font-medium text-ink">{row.name}</EvidenceTd>
                        <EvidenceTd className="py-2 pr-3 text-ink-2"><TeamDot team={row.team} className="mr-1.5" />{row.team}</EvidenceTd>
                        <EvidenceTd className="py-2 pr-3 text-ink-2">{faTypeLabel(row.fa_type)}</EvidenceTd>
                        <EvidenceTd numeric className="py-2 pr-3"><BarCell value={row.prior_salary} domain={salaryDomain}>{money(row.prior_salary)}</BarCell></EvidenceTd>
                        <EvidenceTd numeric className="py-2 pr-3 tabular-nums">{money(row.cap_hold)}</EvidenceTd>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <BlockError block={blocks.free_agents} empty="No free agent rows." />}
          </Section>

          <Section title={capRoomTitle} cite={blocks.cap_room?.provenance} pin={blocks.cap_room?.ok ? roomPin() : undefined}>
            {roomRows.length ? (
              <div role="region" aria-label={capRoomTitle} tabIndex={0} className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
                <table className="w-full text-left text-ui">
                  <thead className=" text-meta text-ink-3">
                    <tr>{[
                      { label: "Team" },
                      { label: "Committed", numeric: true },
                      { label: "Options", numeric: true },
                      { label: "Holds", numeric: true },
                      { label: "Charges", numeric: true },
                      { label: "Room", numeric: true },
                    ].map(column => <EvidenceTh numeric={column.numeric} key={column.label} className="pb-2 pr-3 font-normal">{column.label}</EvidenceTh>)}</tr>
                  </thead>
                  <tbody className="">
                    {roomRows.map(row => (
                      <tr key={row.team} className={`group transition-colors duration-150 hover:bg-inset/70 ${row.team === shownTeam ? "bg-inset" : ""}`}>
                        <EvidenceTd className="py-2 pr-3 font-medium text-ink"><TeamDot team={row.team} className="mr-1.5" />{row.team}</EvidenceTd>
                        <EvidenceTd numeric className="py-2 pr-3 tabular-nums">{money(row.committed)}</EvidenceTd>
                        <EvidenceTd numeric className="py-2 pr-3 tabular-nums">{money(row.option_salary)}</EvidenceTd>
                        <EvidenceTd numeric className="py-2 pr-3 tabular-nums">{money(row.fa_holds)}</EvidenceTd>
                        <EvidenceTd numeric className="py-2 pr-3 tabular-nums">{money(row.roster_charges)}</EvidenceTd>
                        <EvidenceTd numeric className={`py-2 pr-3 ${row.projected_room != null && row.projected_room < 0 ? "text-red" : ""}`}><BarCell value={row.projected_room} domain={roomDomain}>{money(row.projected_room)}</BarCell></EvidenceTd>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <BlockError block={blocks.cap_room} empty="No cap room rows." />}
          </Section>
        </div>
      )}
    </div>
  );
}
