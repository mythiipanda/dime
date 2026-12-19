"use client";

import { SourceLine } from "@/components/ds/SourceLine";
import { CaretDownIcon } from "@phosphor-icons/react";
import { ErrorSurface } from "@/components/shell/ErrorSurface";
import { useEffect, useMemo, useState } from "react";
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
import { ContinuationFade, useScrollContinuation } from "../scroll-continuation";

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
const teamOptions = nbaTeams.map(item => ({ value: item.abbr, label: `${item.abbr}, ${item.name}` }));
const fitTeamSelectClass = "h-7 w-fit min-w-0 gap-1.5 rounded-control border-transparent bg-transparent px-2 py-0 text-meta font-semibold text-ink shadow-none hover:bg-inset any-pointer-coarse:h-11";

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

function gapValueParts(gap: Gap) {
  const measure = GAP_MEASURES[gap.factor];
  if (!measure || !Number.isFinite(gap.value)) return null;
  const scaled = measure.percent ? gap.value * 100 : gap.value;
  return { numeral: scaled.toFixed(1), unit: measure.unit };
}

function formatGapValue(gap: Gap) {
  const parts = gapValueParts(gap);
  return parts ? `${parts.numeral} ${parts.unit}` : null;
}

const RATINGS_POOL_TEAM_SEASONS = 360;
const RATINGS_POOL_SPAN = "2015-16–2026-27";

function gapPoolDescription(count: number) {
  return count === RATINGS_POOL_TEAM_SEASONS
    ? `${count} team-seasons, ${RATINGS_POOL_SPAN}`
    : `${count} team-seasons`;
}

function gapEvidenceText(gap: Gap) {
  const value = formatGapValue(gap);
  const standing = `${ordinal(Math.max(1, gap.rank))} among ${gapPoolDescription(gap.of)}`;
  return [gap.season ?? null, value, standing].filter(Boolean).join(", ");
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

function CapTerm({ operator = "", label, note, value, final = false }: { operator?: string; label: string; note?: string; value: number | null; final?: boolean }) {
  const negative = final && value != null && value < 0;
  return (
    <div className={`grid grid-cols-[1.1rem_minmax(0,1fr)_auto] items-baseline gap-x-2.5 border-t ${final ? "border-line py-2.5" : "border-line-soft py-1.5"}`}>
      <span aria-hidden="true" className={`leading-none text-ink-3 ${final ? "font-head text-lg font-semibold" : "text-ui"}`}>{operator}</span>
      <span className={`min-w-0 text-ui leading-5 ${final ? "font-semibold text-ink" : "text-ink-3"}`}>{label}{note ? <span className="text-meta">{", "}{note}</span> : null}</span>
      <span
        className={final
          ? `whitespace-nowrap font-head text-xl font-semibold tabular-nums leading-none tracking-tight ${negative ? "text-red" : "text-ink"}`
          : "whitespace-nowrap text-ui tabular-nums leading-5 text-ink-2"}
      >{money(value)}</span>
    </div>
  );
}

function capHoldsOf(cap: FitCap) {
  return cap.fa_holds != null && cap.fa_holds !== 0 ? cap.fa_holds : null;
}

function FitCapSummary({ cap, capSeason }: { cap: FitCap | null | undefined; capSeason: string | null }) {
  if (!cap) return null;
  const ceiling = impliedCapCeiling(cap);
  const holds = capHoldsOf(cap);
  const retainedRoom = cap.projected_room != null && holds != null ? cap.projected_room - holds : null;
  const zeroTerm = (value: number | null | undefined) => value === 0;
  return (
    <div className="min-w-0">
      <h3 className="text-ui font-medium leading-5 text-ink">Cap room equation{capSeason ? <span className="whitespace-nowrap text-ink-3">{", "}{capSeason}</span> : null}</h3>
      <div role="group" aria-label={`Cap room equation${capSeason ? ` for ${capSeason}` : ""}`} className="mt-2 border-b border-line-soft">
        <CapTerm label="Cap ceiling" value={ceiling} />
        {!zeroTerm(cap.committed) ? <CapTerm operator="−" label="Committed salary" value={cap.committed} /> : null}
        {!zeroTerm(cap.option_salary) ? <CapTerm operator="−" label="Pending options" note="counted as exercised" value={cap.option_salary} /> : null}
        {!zeroTerm(cap.roster_charges ?? null) ? <CapTerm operator="−" label="Roster charges" value={cap.roster_charges ?? null} /> : null}
        <CapTerm operator="=" label="Projected room" value={cap.projected_room} final={retainedRoom == null} />
        {retainedRoom != null ? <CapTerm operator="−" label="Active holds" value={holds} /> : null}
        {retainedRoom != null ? <CapTerm operator="=" label="Room after holds" value={retainedRoom} final /> : null}
      </div>
      {cap.option_salary != null && cap.option_salary > 0 ? (
        <p className="mt-2 text-meta leading-4 text-ink-3">If the options are declined, up to {money(cap.option_salary)} in relief is offset by recalculated roster charges.</p>
      ) : null}
    </div>
  );
}

function gapSeverity(gap: Gap) {
  const of = Math.max(1, gap.of);
  const rank = Math.min(Math.max(1, gap.rank), of);
  return rank / of;
}

function gapsBySeverity(gaps: Gap[]) {
  return [...gaps].sort((a, b) => gapSeverity(b) - gapSeverity(a));
}

function GapPoolLabel({ count }: { count: number }) {
  if (count !== RATINGS_POOL_TEAM_SEASONS) return <>Ranked across {count} team-seasons</>;
  return <>Ranked across {count} team-seasons, <span className="whitespace-nowrap">{RATINGS_POOL_SPAN}</span></>;
}

function ordinalParts(value: number) {
  const text = ordinal(Math.max(1, value));
  return { numeral: text.replace(/[a-z]+$/, ""), suffix: text.replace(/^\d+/, "") };
}

function FitGapLedger({ gaps, unaddressed }: { gaps: Gap[]; unaddressed?: ReadonlySet<string> }) {
  if (!gaps.length) return null;
  const orderedGaps = gapsBySeverity(gaps);
  const uniformOf = orderedGaps.every(gap => gap.of === orderedGaps[0].of) ? orderedGaps[0].of : null;
  const uniformSeason = orderedGaps.every(gap => gap.season === orderedGaps[0].season) ? orderedGaps[0].season : null;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-ui font-medium leading-5 text-ink">Measured roster gaps</h3>
        {uniformSeason ? <p className="shrink-0 text-meta leading-4 text-ink-3">{uniformSeason}</p> : null}
      </div>
      {uniformOf ? <p className="mt-0.5 text-meta leading-4 text-ink-3"><GapPoolLabel count={uniformOf} /></p> : null}
      <div className="mt-3 border-b border-line-soft">
        {orderedGaps.map(gap => {
          const parts = gapValueParts(gap);
          const rank = ordinalParts(gap.rank);
          const measurement = parts ? `${parts.numeral} ${parts.unit}` : null;
          return (
            <div key={gap.factor} className="flex items-baseline gap-x-4 border-t border-line-soft py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-ui font-medium leading-5 text-ink">{gap.label}</p>
                {unaddressed?.has(gap.factor) ? <p className="mt-0.5 text-meta leading-4 text-ink-2">No viable targets</p> : null}
              </div>
              <div className="shrink-0 text-right">
                <p className="flex items-baseline justify-end gap-1 leading-none">
                  <span className="font-head text-lg font-semibold tracking-tight text-ink tabular-nums">{rank.numeral}<span className="text-meta font-normal tracking-normal text-ink-3">{rank.suffix}</span></span>
                  <span className="text-meta text-ink-3">of {gap.of}</span>
                </p>
                {measurement || (gap.season && gap.season !== uniformSeason) ? (
                  <p className="mt-1 whitespace-nowrap text-meta leading-4 text-ink-3">{[gap.season !== uniformSeason ? gap.season ?? null : null, measurement].filter(Boolean).join(", ")}</p>
                ) : null}
              </div>
            </div>
          );
        })}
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
  const usable = gapsBySeverity(gaps).filter(gap => GAP_KEY_STATS[gap.factor]);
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

type FitContextStat = { key: FitKeyStat; label: string; minSpread: number };

const FIT_CONTEXT_STATS: Record<FitKeyStat, FitContextStat[]> = {
  ppg: [
    { key: "fg3_pct", label: "3P", minSpread: 0.03 },
    { key: "apg", label: "APG", minSpread: 1.5 },
    { key: "rpg", label: "RPG", minSpread: 1.5 },
  ],
  stocks: [{ key: "rpg", label: "RPG", minSpread: 1.5 }],
  rpg: [{ key: "stocks", label: "STL + BLK", minSpread: 0.8 }],
  fg3_pct: [
    { key: "ppg", label: "PPG", minSpread: 3 },
    { key: "apg", label: "APG", minSpread: 1.5 },
  ],
  apg: [
    { key: "ppg", label: "PPG", minSpread: 3 },
    { key: "fg3_pct", label: "3P", minSpread: 0.03 },
  ],
};

function statSpread(rows: Target[], key: FitKeyStat) {
  const values = rows.map(row => fitKeyStatValue(row, key)).filter((value): value is number => value != null && Number.isFinite(value));
  if (values.length < 2) return 0;
  return Math.max(...values) - Math.min(...values);
}

function fitContextStats(rows: Target[], key: FitKeyStat) {
  const stats = FIT_CONTEXT_STATS[key];
  const discriminating = stats.filter(stat => statSpread(rows, stat.key) >= stat.minSpread);
  if (discriminating.length) return discriminating.slice(0, 2);
  if (rows.length !== 1) return [];
  return stats.filter(stat => rows.some(row => fitKeyStatValue(row, stat.key) != null)).slice(0, 2);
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

function targetContractLabel(row: Target, holdKind: ReturnType<typeof capHoldKind>) {
  const base = faTypeLabel(row.fa_type);
  if (holdKind === "option") return base.endsWith("option") ? `pending ${base}` : `${base}, pending option`;
  if (holdKind === "uncounted") return `${base}, uncounted hold`;
  if (holdKind === "unknown") return `${base}, unverified hold`;
  return base;
}

function adequateSample(row: Target) {
  return row.gp != null && row.gp >= FIT_TARGET_MIN_SAMPLE_GP;
}

function FitTargetRow({ row, group, contextStats, dimmed, capPath }: { row: Target; group: FitGroup; contextStats: FitContextStat[]; dimmed: boolean; capPath: string | null }) {
  const keyValue = fitKeyStatValue(row, group.key);
  const holdKind = capHoldKind(row);
  const contractLabel = targetContractLabel(row, holdKind);
  const statTone = dimmed ? "text-ink-3" : "text-ink-2";
  const rowEdge = dimmed ? "border-line-soft/60" : "border-line-soft";
  const rowPad = dimmed ? "py-1" : "py-1.5";
  const rowLeading = dimmed ? "leading-4" : "leading-5";
  return (
    <tr className={`group transition-colors duration-150 hover:bg-inset/70 ${dimmed ? "text-meta" : ""}`}>
      <EvidenceTd className={`draft-fit-player border-b ${rowEdge} ${rowPad} pr-2 align-middle`} title={row.name}>
        <span className={`flex items-baseline gap-x-2 ${rowLeading}`}>
          <span className={`min-w-0 truncate font-medium ${dimmed ? "text-ui text-ink-2" : "text-body text-ink"}`}>{row.name}</span>
          {row.team ? <span className="shrink-0 text-meta text-ink-3">{row.team}</span> : null}
        </span>
      </EvidenceTd>
      {contextStats.map(stat => (
        <EvidenceTd key={stat.key} numeric className={`draft-fit-ctx border-b ${rowEdge} ${rowPad} pl-4 pr-2 align-middle tabular-nums`}>
          <span className={`block ${rowLeading} ${statTone}`}>{formatFitStat(stat.key, fitKeyStatValue(row, stat.key))}</span>
        </EvidenceTd>
      ))}
      <EvidenceTd numeric className={`border-b ${rowEdge} ${rowPad} pl-4 pr-2 align-middle tabular-nums`}>
        <span className={`block ${rowLeading} ${dimmed ? "text-ink-3" : "font-semibold text-ink"}`}>{formatFitStat(group.key, keyValue)}</span>
      </EvidenceTd>
      <EvidenceTd numeric className={`border-b ${rowEdge} ${rowPad} pl-4 pr-2 align-middle tabular-nums`}>
        <span className={`block ${rowLeading} ${dimmed ? "text-ink-3" : "text-ink-2"}`}>{row.gp ?? "-"}</span>
      </EvidenceTd>
      <EvidenceTd className={`draft-fit-type border-b ${rowEdge} ${rowPad} pl-4 pr-2 align-middle`} title={contractLabel}>
        <span className={`block truncate text-meta ${rowLeading} ${dimmed ? "text-ink-3" : "text-ink-2"}`}>{contractLabel}</span>
      </EvidenceTd>
      <EvidenceTd numeric className={`draft-fit-prior border-b ${rowEdge} ${rowPad} pl-4 pr-2 align-middle tabular-nums`}>
        <span className={`block ${rowLeading} ${dimmed ? "text-ink-3" : "text-ink-2"}`}>{money(row.prior_salary)}</span>
      </EvidenceTd>
      <EvidenceTd numeric className={`border-b ${rowEdge} ${rowPad} pl-4 pr-2 align-middle tabular-nums`}>
        <span className={`block ${rowLeading} ${dimmed ? "text-ink-3" : "font-medium text-ink-2"}`}>{money(row.cap_hold)}</span>
        {capPath ? <span className="block whitespace-nowrap text-meta leading-4 text-ink-3">{capPath}</span> : null}
      </EvidenceTd>
    </tr>
  );
}

function fitRoomBottomLine(cap: FitCap | null | undefined) {
  if (!cap || cap.projected_room == null) return null;
  const holds = capHoldsOf(cap);
  const value = holds != null ? cap.projected_room - holds : cap.projected_room;
  return { value, label: holds != null ? "Room after holds" : "Projected room" };
}

function capFramingText(room: { value: number; label: string } | null, targets: Target[]) {
  if (!room) return null;
  const holds = targets.map(row => row.cap_hold).filter((value): value is number => value != null);
  if (!holds.length) return null;
  const fits = holds.filter(value => value <= room.value).length;
  if (fits === 0) return `${room.label} ${money(room.value)}: every target requires creating cap room.`;
  if (fits === holds.length) return `${room.label} ${money(room.value)}: every target's hold fits within room.`;
  return `${room.label} ${money(room.value)}: ${fits} of ${holds.length} targets fit within room.`;
}

type FitDisplayGroup = FitGroup & { totalCount: number; allRows: Target[]; rows: Target[] };

function FitGroupTable({ group, capPathFor }: { group: FitDisplayGroup; capPathFor: (row: Target) => string | null }) {
  const contextStats = fitContextStats(group.allRows, group.key);
  const adequate = group.rows.filter(adequateSample);
  const small = group.rows.filter(row => !adequateSample(row));
  const qualifiedPresent = adequate.length > 0;
  const watchlistLabel = `Small-sample watchlist, ${small.length} target${small.length === 1 ? "" : "s"}, under ${FIT_TARGET_MIN_SAMPLE_GP} games`;
  return (
    <table className="draft-fit-table text-left text-ui">
      <thead className="text-meta text-ink-3">
        <tr>
          <EvidenceTh className="draft-fit-player pb-2 pr-2 font-normal">Player</EvidenceTh>
          {contextStats.map(stat => (
            <EvidenceTh key={stat.key} numeric className="draft-fit-ctx whitespace-nowrap pb-2 pr-2 font-normal">{stat.label}</EvidenceTh>
          ))}
          <EvidenceTh numeric className="draft-fit-key whitespace-nowrap pb-2 pr-2 font-semibold text-ink-2">{group.keyLabel}</EvidenceTh>
          <EvidenceTh numeric className="whitespace-nowrap pb-2 pr-2 font-normal">GP</EvidenceTh>
          <EvidenceTh className="draft-fit-type whitespace-nowrap pb-2 pl-3 pr-2 font-normal">Type</EvidenceTh>
          <EvidenceTh numeric className="draft-fit-prior whitespace-nowrap pb-2 pr-2 font-normal">Prior salary</EvidenceTh>
          <EvidenceTh numeric className="draft-fit-hold whitespace-nowrap pb-2 font-normal">Cap hold</EvidenceTh>
        </tr>
      </thead>
      <tbody>
        {adequate.map((row, index) => (
          <FitTargetRow key={`adequate-${row.name}-${row.team}-${index}`} row={row} group={group} contextStats={contextStats} dimmed={false} capPath={capPathFor(row)} />
        ))}
        {small.length ? (
          <tr>
            <th scope="rowgroup" colSpan={contextStats.length + 6} className="border-b border-line pb-1.5 pt-3 text-left text-meta font-medium text-ink-2">
              {qualifiedPresent ? `${watchlistLabel}, not comparable to the rows above` : watchlistLabel}
            </th>
          </tr>
        ) : null}
        {small.map((row, index) => (
          <FitTargetRow key={`small-${row.name}-${row.team}-${index}`} row={row} group={group} contextStats={contextStats} dimmed capPath={capPathFor(row)} />
        ))}
      </tbody>
    </table>
  );
}

function FitTargets({ teamName, targets, grouping, room }: { teamName: string; targets: Target[]; grouping: FitGrouping; room: { value: number; label: string } | null }) {
  const { groups, omitted, keyLabels } = grouping;
  const poolHolds = targets.map(row => row.cap_hold).filter((value): value is number => value != null);
  const mixedAffordability = room != null && poolHolds.some(value => value <= room.value) && poolHolds.some(value => value > room.value);
  const capPathFor = (row: Target) => mixedAffordability && room && row.cap_hold != null && row.cap_hold > room.value ? "requires creating room" : null;
  const visibleGroups = groups.filter(group => group.rows.length);
  const [showAllTargets, setShowAllTargets] = useState(false);
  const previewLimit = visibleGroups.length > 1 ? FIT_TARGET_GROUP_PREVIEW_ROWS : FIT_TARGET_PREVIEW_ROWS;
  const totalRows = visibleGroups.reduce((sum, group) => sum + group.rows.length, 0);
  const displayGroups = visibleGroups.map(group => {
    const sampleOrdered = [...group.rows.filter(adequateSample), ...group.rows.filter(row => !adequateSample(row))];
    return {
      ...group,
      totalCount: group.rows.length,
      allRows: group.rows,
      rows: showAllTargets ? sampleOrdered : sampleOrdered.slice(0, previewLimit),
    };
  });
  const expandable = visibleGroups.some(group => group.rows.length > previewLimit);
  const fillSingleGroup = displayGroups.length === 1 && displayGroups[0].rows.length >= FIT_TARGET_PREVIEW_ROWS;
  const fitContinuation = useScrollContinuation();
  return (
    <div className={fillSingleGroup ? "flex min-h-0 flex-1 flex-col" : ""}>
      <div className={`relative ${fillSingleGroup ? "draft-fit-fill flex min-h-0 flex-1 flex-col" : ""}`}>
        <div ref={fitContinuation.ref} role="region" aria-label={`${teamName} fit targets`} tabIndex={0} className={`draft-fit-scroll w-full max-w-full overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${fillSingleGroup ? "flex-1" : ""}`}>
          {!displayGroups.length ? <p className="py-3 text-meta text-ink-3">No ranked targets.</p> : null}
          {displayGroups.length ? (
            <div className="draft-fit-groups">
              {displayGroups.map(group => (
                <article key={group.gap?.factor ?? "all-targets"} className="draft-fit-group flex min-w-0 max-w-full flex-col">
                  {displayGroups.length > 1 ? (
                    <header className="flex items-baseline justify-between gap-3 border-b border-line-soft pb-2.5 pt-1">
                      <h4 className="text-ui font-semibold leading-5 text-ink">{group.gap?.label ?? "Target pool"}</h4>
                      <p className="min-w-0 text-right text-meta leading-4 text-ink-3">{group.totalCount} target{group.totalCount === 1 ? "" : "s"}, ranked by {group.keyLabel}</p>
                    </header>
                  ) : null}
                  <FitGroupTable group={group} capPathFor={capPathFor} />
                </article>
              ))}
            </div>
          ) : null}
        </div>
        <ContinuationFade edge="right" visible={fitContinuation.edges.right} tone="surface" />
      </div>
      {expandable ? (
        <div className="mt-1 flex justify-end px-1">
          <button type="button" onClick={() => setShowAllTargets(current => !current)} className="min-h-11 px-2 text-meta font-semibold text-accent-ink underline-offset-2 transition-colors duration-150 hover:underline focus-visible:outline-2 focus-visible:outline-accent md:min-h-8">
            {showAllTargets ? "Show fewer targets" : `Show all ${totalRows} targets`}
          </button>
        </div>
      ) : null}
      {omitted.length ? <p className="mt-2 text-meta leading-5 text-ink-3">{omitted.length} target{omitted.length === 1 ? "" : "s"} can't be ranked: the ranking statistics ({keyLabels.join(", ")}) are unavailable.</p> : null}
    </div>
  );
}

function fitPanelHeading(grouping: FitGrouping) {
  const visible = grouping.groups.filter(group => group.rows.length);
  if (visible.length !== 1) return { title: "Target evidence", detail: null as string | null };
  const group = visible[0];
  const count = `${group.rows.length} target${group.rows.length === 1 ? "" : "s"}`;
  return {
    title: group.gap ? `${group.gap.label} targets` : "Target pool",
    detail: `${count}, ranked by ${group.keyLabel}`,
  };
}

function fitLeadText(gaps: Gap[], grouping: FitGrouping | null): { headline: string; detail: string | null; unaddressed: ReadonlySet<string> } | null {
  const ordered = gapsBySeverity(gaps);
  if (!ordered.length) return null;
  const rankedGroups = (grouping?.groups ?? []).filter(group => group.rows.length && group.gap);
  const rankedFactors = new Set(rankedGroups.map(group => group.gap!.factor));
  const lead = ordered.find(gap => rankedFactors.has(gap.factor));
  const unaddressed: ReadonlySet<string> = new Set(ordered.filter(gap => !rankedFactors.has(gap.factor)).map(gap => gap.factor));
  if (!lead) return { headline: "No viable targets for the measured gaps", detail: null, unaddressed };
  const leadIndex = ordered.indexOf(lead);
  const headline = leadIndex === 0 ? `${lead.label} is the deepest measured gap` : `${lead.label} is the deepest addressable gap`;
  const group = rankedGroups.find(candidate => candidate.gap!.factor === lead.factor)!;
  const provenRow = group.rows.find(row => row.gp != null && row.gp >= FIT_TARGET_MIN_SAMPLE_GP);
  const topValue = provenRow ? fitKeyStatValue(provenRow, group.key) : null;
  const unit = group.key === "fg3_pct" ? "3P" : group.keyLabel;
  const detail = provenRow && topValue != null ? `Top qualified target: ${provenRow.name}, ${formatFitStat(group.key, topValue)} ${unit}` : null;
  return { headline, detail, unaddressed };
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
import { reportProvenanceLine } from "./report-provenance";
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

const FIT_TARGET_PREVIEW_ROWS = 12;
const FIT_TARGET_GROUP_PREVIEW_ROWS = 6;
const FIT_TARGET_MIN_SAMPLE_GP = 20;

const draftWorkspaceCss = `
.tools-view > .draft-workspace {
  min-height: max-content;
  position: relative;
}
.draft-fit-groups {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 32rem), 1fr));
  align-items: stretch;
  gap: 28px 36px;
}
.draft-fit-table {
  width: 100%;
  table-layout: auto;
  border-collapse: collapse;
}
.draft-fit-table td.draft-fit-player,
.draft-fit-table th.draft-fit-player { max-width: 15rem; }
.draft-fit-table .draft-fit-type { max-width: 13rem; }
.draft-fit-player { position: sticky; left: 0; z-index: 1; border-right: 1px solid var(--material-line); background: var(--material-panel); }
@media (max-width: 640px) {
  .draft-fit-table td.draft-fit-player,
  .draft-fit-table th.draft-fit-player { max-width: 11rem; }
}
.draft-fit-fill .draft-fit-groups,
.draft-fit-fill .draft-fit-group {
  height: 100%;
}
.draft-fit-fill .draft-fit-table {
  height: 100%;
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
      <SourceLine subtle table={cite?.table} asOf={cite?.as_of ? String(cite.as_of) : null} extra={sourceDetail} className="mt-1.5! pt-0!" />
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
  const selectedTeamName = nbaTeams.find(item => item.abbr === team)?.name ?? team;
  const boardKind = blocks?.board?.board;
  const boardIsMock = boardKind === "mock_draft";
  const boardOrderSemantics = blocks?.board?.order_semantics ?? (boardIsMock ? "pick" : boardKind === "big_board" ? "rank" : undefined);
  const boardTitle = boardIsMock ? "Mock draft" : boardKind === "big_board" ? "Big board" : "Prospect board";
  const boardOrderLabel = boardOrderSemantics === "pick" ? "Pick" : boardOrderSemantics === "rank" ? "Rank" : "Order";
  const boardPopulation = boardIsMock ? "Mock-draft population" : boardKind === "big_board" ? "Big-board population" : "Board type unavailable";
  const boardOrderMeaning = boardOrderSemantics === "pick"
    ? "order is a projected team-placement pick."
    : boardOrderSemantics === "rank"
      ? "order is a talent rank, not team placement."
      : "the order meaning is unavailable.";
  const boardSemantics = boardKind ? `${boardPopulation}, ${boardOrderMeaning}` : `${boardPopulation}.`;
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
  const agentsContinuation = useScrollContinuation();
  const roomContinuation = useScrollContinuation();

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
      setBoardError("The ranked board could not be saved. Try again.");
      return;
    }
    window.location.assign(`/board?id=${encodeURIComponent(created.object_id)}`);
  }

  const boardPin = () => artifact(
    `${boardTitle} ${blocks?.board?.season ?? ""}`,
    [boardOrderLabel.toLowerCase(), "player", "pos", "school / club", "gp", "pts", "reb", "ast", "ts%", "usg"],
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
      table: { columns: [boardOrderLabel, "Player", "Pos", "School / club", "PTS", "REB", "AST", "TS%"], rows: boardRows.map((row: DraftBoardRow) => [String(boardOrder(row)), row.name, row.position ?? "-", row.school ?? "-", row.pts != null ? String(row.pts) : "-", row.reb != null ? String(row.reb) : "-", row.ast != null ? String(row.ast) : "-", fractionPct(row.ts_pct)]) },
      lines: [boardSemantics, `${reportProvenanceLine(blocks?.board?.provenance?.table, blocks?.board?.provenance?.as_of)}`],
    });
    report.push({
      heading: "2027 free agents",
      table: { columns: ["Player", "Team", "Type", "Prior salary", "Cap hold"], rows: agentRows.map(row => [row.name, row.team, faTypeLabel(row.fa_type), money(row.prior_salary), money(row.cap_hold)]) },
      lines: [`${reportProvenanceLine(blocks?.free_agents?.provenance?.table, blocks?.free_agents?.provenance?.as_of)}`],
    });
    report.push({
      heading: capRoomTitle,
      table: { columns: ["Team", "Committed", "Options", "FA holds", "Charges", "Projected room"], rows: roomRows.map(row => [row.team, money(row.committed), money(row.option_salary), money(row.fa_holds), money(row.roster_charges), money(row.projected_room)]) },
      lines: [`${reportProvenanceLine(blocks?.cap_room?.provenance?.table, blocks?.cap_room?.provenance?.as_of)}`],
    });
    if (fit) {
      const lines: string[] = [];
      if (fit.gaps.length) lines.push(`Gaps: ${fit.gaps.map(gap => `${gap.label}, ${gapEvidenceText(gap)}`).join(", ")}`);
      if (fitCap) {
        lines.push(`Cap room equation${fitCapSeason ? ` for ${fitCapSeason}` : ""}: ${money(impliedCapCeiling(fitCap))} ceiling − ${money(fitCap.committed)} committed − ${money(fitCap.option_salary)} pending options − ${money(fitCap.roster_charges)} roster charges = ${money(fitCap.projected_room)} before active holds`);
        if (fitCap.fa_holds != null && fitCap.projected_room != null) lines.push(`Active free-agent holds: ${money(fitCap.fa_holds)}, room if retained: ${money(fitCap.projected_room - fitCap.fa_holds)}`);
      }
      lines.push(...fit.errors);
      report.push({
        heading: `${teamName} fit`,
        table: { columns: ["Player", "Team", "Type", "Prior salary", "PPG", "RPG", "APG"], rows: fit.targets.map(row => [row.name, row.team, faTypeLabel(row.fa_type), money(row.prior_salary), row.ppg != null ? String(row.ppg) : "-", row.rpg != null ? String(row.rpg) : "-", row.apg != null ? String(row.apg) : "-"]) },
        lines: [...lines, `${reportProvenanceLine(fit.provenance?.table, fit.provenance?.as_of)}`],
      });
    }
    return { title: `Draft & free agency: ${teamName}`, subtitle: "Dime draft workspace", generated: new Date().toISOString(), blocks: report };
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
  const fitLead = fitLeadText(fit?.gaps ?? [], fitGrouping);
  const fitPanel = fitGrouping ? fitPanelHeading(fitGrouping) : null;
  const fitCapFraming = fit?.targets.length ? capFramingText(fitRoomBottomLine(fitCap), fit.targets) : null;
  const visibleFitGroups = fitGrouping?.groups.filter(group => group.rows.length) ?? [];
  const fillFitHero = visibleFitGroups.length === 1 && visibleFitGroups[0].rows.length >= FIT_TARGET_PREVIEW_ROWS;
  return (
    <div className="workspace-page workspace-page-compact draft-workspace">
      <style>{draftWorkspaceCss}</style>
      <header className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <h1 className="ds-page-title font-head">Draft & free agency</h1>
        <span className="flex items-center gap-1.5">
          <TeamDot team={team} />
          <label htmlFor="draft-team" className="text-meta text-ink-3">Fit team</label>
          <Select id="draft-team" aria-label="Fit team" value={team} onValueChange={setTeam} options={teamOptions} className={fitTeamSelectClass} contentClassName="w-64" />
        </span>
        {classChoices.length > 1 && (
          <span className="flex items-center gap-1.5">
            <label htmlFor="draft-class" className="text-meta text-ink-3">Class</label>
            <Select id="draft-class" aria-label="Draft class" value={blocks?.board?.season ?? draftClass} onValueChange={setDraftClass} options={classChoices.map(option => ({ value: option, label: option }))} className="h-7 w-fit min-w-0 gap-1 rounded-control border-transparent bg-transparent px-1.5 py-0 text-meta font-semibold text-ink tabular-nums shadow-none hover:bg-inset any-pointer-coarse:h-11" contentClassName="w-28 min-w-0" />
          </span>
        )}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
          {data && (
            <span className="flex items-center gap-1">
              <OverflowMenu label="Export report actions" triggerClassName="min-h-11 any-pointer-coarse:min-h-11 sm:min-h-8" trigger={<>Report<CaretDownIcon size={14} aria-hidden="true" className="text-ink-3" /></>}>
                <OverflowMenuItem disabled={exporting} onSelect={() => exportReport(false)}>Report (.md)</OverflowMenuItem>
                <OverflowMenuItem disabled={exporting} onSelect={() => exportReport(true)}>Report (PDF)</OverflowMenuItem>
              </OverflowMenu>
              <AskAction onAsk={onAsk} variant="quiet" className="min-h-11 text-ink-2 any-pointer-coarse:min-h-11 sm:h-8 sm:min-h-8" label="Scouting brief" text={askText()} context={{ kind: "draft_scout", summary: `${teamName} draft + free agency`, entities: { team: teamName } }} />
            </span>
          )}
        </div>
      </header>
      {boardError ? <p role="alert" className="mb-2 text-meta text-red">{boardError}</p> : null}

      {loading && !blocks && (
        <div role="status" aria-label="Loading the draft workspace" className="rounded-3xl bg-material-panel px-5 py-4 shadow-material-panel">
          <p className="text-ui font-medium text-ink">Loading {teamName} draft and free agency…</p>
        </div>
      )}
      {((loading && blocks) || (error && blocks && !loading)) && (
        <div aria-live="polite" className="mb-2 text-meta">
          {loading && blocks && <span role="status" className="text-ink-3">Updating to {selectedTeamName}…</span>}
          {error && blocks && !loading && <span role="alert" className="text-red">{error}. Showing the last completed workspace. <button type="button" className="ml-2 font-medium underline underline-offset-2" onClick={() => setAttempt(current => current + 1)}>Try again</button></span>}
        </div>
      )}
      {error && !loading && !blocks && (
        <ErrorSurface
          compact
          level={2}
          title="The draft workspace couldn't be loaded"
          detail="The board, fit and cap data did not load. Your workspace is unchanged."
          onRetry={() => setAttempt(current => current + 1)}
        />
      )}

      {blocks && (
        <div className="grid items-start gap-x-12 gap-y-6 sm:grid-cols-2">
          <section aria-labelledby="draft-fit-headline" className={`draft-section grid gap-5 sm:col-span-2 lg:grid-cols-[minmax(19rem,30%)_minmax(0,1fr)] ${fillFitHero ? "items-stretch" : "items-start"}`}>
            <div className="min-w-0 rounded-3xl bg-material-panel px-5 py-6 shadow-material-panel sm:px-7 lg:px-8 lg:py-7">
              <h2 id="draft-fit-headline" className="max-w-[26rem] font-head text-lg font-semibold leading-6 tracking-tight text-ink">{fitLead?.headline ?? "Team fit"}</h2>
              {fitLead?.detail ? <p className="mt-2 max-w-[26rem] text-ui leading-5 text-ink-2">{fitLead.detail}</p> : null}
              {!fitLead && !fitCap && fit ? <BlockError block={fit} empty="No fit coverage is available." /> : null}
              <div className="mt-6">
                <FitGapLedger gaps={fit?.gaps ?? []} unaddressed={fitLead?.unaddressed} />
              </div>
              {fitCap ? <div className="mt-8"><FitCapSummary cap={fitCap} capSeason={fitCapSeason} /></div> : null}
            </div>
            <div className="flex min-w-0 flex-col rounded-3xl bg-material-panel shadow-material-panel">
              <div className="flex items-start justify-between gap-4 px-5 pb-3 pt-5 sm:px-6">
                <div className="min-w-0">
                  <h3 className="font-head text-lg font-semibold tracking-tight text-ink">{fitPanel?.title ?? "Target evidence"}</h3>
                  {fitPanel?.detail ? <p className="mt-0.5 text-meta leading-4 text-ink-3">{fitPanel.detail}</p> : null}
                  {fitCapFraming ? <p className="mt-1 text-meta leading-4 text-ink-2">{fitCapFraming}</p> : null}
                </div>
                {fit?.targets.length ? <span className="draft-pin-action shrink-0"><PinButton artifact={fitPin()} /></span> : null}
              </div>
              <div className="flex min-h-0 flex-1 flex-col px-5 pb-5 sm:px-6">
                {!fit?.ok && !fit?.gaps.length && !fit?.targets.length ? <BlockError block={fit ?? {}} empty="No fit coverage is available." /> : null}
                {fit?.targets.length && fitGrouping ? <FitTargets key={fit.team} teamName={teamName} targets={fit.targets} grouping={fitGrouping} room={fitRoomBottomLine(fitCap)} /> : null}
              </div>
            </div>
            <div className="px-1 lg:col-span-2">
              {Boolean(fit?.errors.length) && <p className="mb-1 text-meta leading-5 text-ink-3">{fit!.errors.join(", ")}</p>}
              <SourceLine subtle table={fit?.provenance?.table} asOf={fit?.provenance?.as_of ? String(fit.provenance.as_of) : null} className="mt-0! pt-0!" />
            </div>
          </section>

          <Section
            title={`${boardTitle}${blocks.board?.season ? `, ${blocks.board?.season}` : ""}`}
            cite={blocks.board?.provenance}
            pin={blocks.board?.ok && boardRows.length ? boardPin() : undefined}
            sourceDetail={prospectCoverageDetail(blocks.board?.rows ?? [], blocks.board?.coverage)}
            className="sm:col-span-2"
            actions={sortedBoardRows.length > 0 ? (
              <Button size="sm" variant="secondary" disabled={creatingBoard} onClick={() => void createRankedBoard()} className="min-h-11 any-pointer-coarse:min-h-11 sm:min-h-8">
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
              <div className="relative">
                <div ref={agentsContinuation.ref} role="region" aria-label="2027 free agents" tabIndex={0} className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
                  <table className="w-full min-w-[34rem] table-fixed text-left text-ui sm:min-w-[38rem]">
                    <colgroup><col className="w-36 sm:w-48" /><col className="w-12" /><col className="w-24 sm:w-28" /><col className="w-36" /><col className="w-28" /></colgroup>
                    <thead className="text-meta text-ink-3">
                      <tr>{[
                        { label: "Player" }, { label: "Team" }, { label: "Type" }, { label: "Prior salary", numeric: true }, { label: "Cap hold", numeric: true },
                      ].map((column, columnIndex) => <EvidenceTh numeric={column.numeric} key={column.label} className={`pb-2 pr-3 font-normal ${columnIndex === 0 ? "sticky left-0 z-[2] border-r border-line-soft bg-page" : ""}`}>{column.label}</EvidenceTh>)}</tr>
                    </thead>
                    <tbody>
                      {agentRows.map((row, index) => (
                        <tr key={`${row.name}-${row.team}-${index}`} className="group transition-colors duration-150 hover:bg-inset/70">
                          <EvidenceTd className="sticky left-0 z-[1] border-r border-line-soft bg-page py-2 pr-3 font-medium text-ink group-hover:bg-inset" title={row.name}><span className="block max-w-40 truncate whitespace-nowrap sm:max-w-64">{row.name}</span></EvidenceTd>
                          <EvidenceTd className="whitespace-nowrap py-2 pr-3 text-ink-2">{row.team}</EvidenceTd>
                          <EvidenceTd className="whitespace-nowrap py-2 pr-3 text-ink-2" title={faTypeLabel(row.fa_type)}><span className="block truncate">{faTypeLabel(row.fa_type)}</span></EvidenceTd>
                          <EvidenceTd numeric className="whitespace-nowrap py-2 pr-3"><BarCell value={row.prior_salary} domain={salaryDomain}>{money(row.prior_salary)}</BarCell></EvidenceTd>
                          <EvidenceTd numeric className="whitespace-nowrap py-2 pr-3 tabular-nums">{money(row.cap_hold)}</EvidenceTd>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <ContinuationFade edge="right" visible={agentsContinuation.edges.right} tone="page" />
              </div>
            ) : <BlockError block={blocks.free_agents} empty="No free-agent coverage is available." />}
          </Section>

          <Section title={capRoomTitle} cite={blocks.cap_room?.provenance} pin={blocks.cap_room?.ok ? roomPin() : undefined}>
            {roomRows.length ? (
              <div className="relative">
                <div ref={roomContinuation.ref} role="region" aria-label={capRoomTitle} tabIndex={0} className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
                  <table className="w-full min-w-[35rem] text-left text-ui">
                    <thead className="text-meta text-ink-3">
                      <tr>{[
                        { label: "Team" }, { label: "Committed", numeric: true }, { label: "Options", numeric: true }, { label: "Holds", numeric: true }, { label: "Charges", numeric: true }, { label: "Room", numeric: true },
                      ].map((column, columnIndex) => <EvidenceTh numeric={column.numeric} key={column.label} className={`pb-2 pr-3 font-normal ${columnIndex === 0 ? "sticky left-0 z-[2] border-r border-line-soft bg-page" : ""}`}>{column.label}</EvidenceTh>)}</tr>
                    </thead>
                    <tbody>
                      {roomRows.map((row, index) => (
                        <tr key={`${row.team}-${index}`} className={`group transition-colors duration-150 hover:bg-inset/70 ${row.team === shownTeam ? "bg-inset" : ""}`}>
                          <EvidenceTd className={`sticky left-0 z-[1] whitespace-nowrap border-r border-line-soft py-2 pr-3 font-medium text-ink group-hover:bg-inset ${row.team === shownTeam ? "bg-inset" : "bg-page"}`}>{row.team}</EvidenceTd>
                          <EvidenceTd numeric className="whitespace-nowrap py-2 pr-3 tabular-nums">{money(row.committed)}</EvidenceTd>
                          <EvidenceTd numeric className="whitespace-nowrap py-2 pr-3 tabular-nums">{money(row.option_salary)}</EvidenceTd>
                          <EvidenceTd numeric className="whitespace-nowrap py-2 pr-3 tabular-nums">{money(row.fa_holds)}</EvidenceTd>
                          <EvidenceTd numeric className="whitespace-nowrap py-2 pr-3 tabular-nums">{money(row.roster_charges)}</EvidenceTd>
                          <EvidenceTd numeric className={`whitespace-nowrap py-2 pr-3 ${row.projected_room != null && row.projected_room < 0 ? "text-red" : ""}`}><BarCell value={row.projected_room} domain={roomDomain}>{money(row.projected_room)}</BarCell></EvidenceTd>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <ContinuationFade edge="right" visible={roomContinuation.edges.right} tone="page" />
              </div>
            ) : <BlockError block={blocks.cap_room} empty="No cap-room coverage is available." />}
          </Section>
        </div>
      )}
    </div>
  );
}
