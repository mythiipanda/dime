"use client";

import { useCallback, useEffect, useRef } from "react";
import { ArrowRight, Info } from "lucide-react";
import { formatMoneyCompact } from "@/lib/money";
import { contractLabel } from "@/lib/contract-labels";
import { humanDate, humanizeMachineIdentifier, humanizeSourceName } from "@/lib/provenance";
import { ContinuationFade, useScrollContinuation } from "@/components/dime/scroll-continuation";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ds/Button";
import { OverflowMenu, OverflowMenuItem } from "@/components/ds/OverflowMenu";
import { THRESHOLD_LINES, thresholdColor } from "@/components/ds/ThresholdAxis";
import type { CapPlayer, CapSheetResponse, ScenarioMove } from "@/lib/capsheet-fixture";
import { PayrollMathPopover, committedPartial, payrollPartial, type YearTotals } from "./cap-payroll";

const stickyPlayerCell =
  "sticky left-0 z-20 border-r border-line-strong bg-page px-3 text-left transition-colors group-hover:bg-inset";
const currentSeasonTint = "bg-[color-mix(in_srgb,var(--field)_55%,var(--page))]";

function contractTypeLine(tag: string | null | undefined): string | null {
  const label = contractLabel(tag);
  return label === "type unavailable" ? null : label;
}

function compactContractType(tag: string | null | undefined): string | null {
  const line = contractTypeLine(tag);
  if (!line) return null;
  return line.replace("extension", "ext.").replace(" contract", "");
}


function ExcludedTag() {
  return (
    <span
      aria-hidden="true"
      className="rounded border border-line-strong px-0.5 font-bold leading-3 text-ink-3"
    >
      excl.
    </span>
  );
}

function OptionMark({
  letter,
  active = false,
  interactive = false,
  title,
}: {
  letter: string;
  active?: boolean;
  interactive?: boolean;
  title?: string;
}) {
  return (
    <span
      aria-hidden="true"
      title={title}
      className={`flex size-4 items-center justify-center rounded text-meta font-semibold uppercase leading-none transition-colors ${
        active
          ? "border border-accent/60 bg-accent-tint text-accent-ink"
          : interactive
            ? "border border-accent/50 text-accent-ink group-hover/cell:bg-accent-tint group-focus-visible/cell:bg-accent-tint"
            : "text-ink-3"
      }`}
    >
      {letter}
    </span>
  );
}

function MoneyWithOption({
  salary,
  option,
  guaranteeCaveat = false,
  excluded = false,
  active = false,
  interactive = false,
  titlePrefix,
}: {
  salary: number | null | undefined;
  option?: string | null;
  guaranteeCaveat?: boolean;
  excluded?: boolean;
  active?: boolean;
  interactive?: boolean;
  titlePrefix?: string;
}) {
  if (salary == null) {
    return (
      <span className="relative z-10 flex w-full items-center justify-end leading-4">
        <span aria-hidden="true" className="text-ink-3">
          —
        </span>
        <span className="sr-only">not under contract</span>
      </span>
    );
  }
  const letter = option?.[0] ?? "";
  return (
    <span className="relative z-10 flex w-full items-center justify-end whitespace-nowrap leading-4">
      <span className="min-w-0 flex-1 text-right">
        {formatMoneyCompact(salary)}
        {guaranteeCaveat ? (
          <sup
            aria-hidden="true"
            className="ml-px text-[0.7em] font-bold leading-none text-ink-3"
          >
            *
          </sup>
        ) : null}
      </span>
      {guaranteeCaveat ? (
        <span className="sr-only">salary not fully guaranteed or undeclared</span>
      ) : null}
      <span
        className={`ml-1 flex shrink-0 items-center justify-center ${excluded ? "h-4" : "size-4"}`}
      >
        {excluded ? (
          <ExcludedTag />
        ) : letter ? (
          <OptionMark
            letter={letter}
            active={active}
            interactive={interactive}
            title={titlePrefix ? `${option} option — ${titlePrefix}` : `${option} option`}
          />
        ) : null}
      </span>
      {letter ? <span className="sr-only">{option} option</span> : null}
      {excluded ? (
        <span className="sr-only">excluded from roster payroll</span>
      ) : null}
    </span>
  );
}

function guaranteeNote(
  year: CapPlayer["years"][number],
): string | null {
  if (year.salary == null || year.guaranteed === true) return null;
  return year.guaranteed === false
    ? "The source marks this salary as not fully guaranteed"
    : "The source does not declare whether this salary is guaranteed";
}

function ColumnGroup({
  sheet,
  seasons,
}: {
  sheet: CapSheetResponse;
  seasons: string[];
}) {
  return (
    <colgroup>
      <col className="w-[224px] sm:w-[248px]" />
      {seasons.map((season) => (
        <col
          key={season}
          className={
            season === sheet.season
              ? `${currentSeasonTint} border-x border-line-strong`
              : undefined
          }
        />
      ))}
    </colgroup>
  );
}

function SeasonHeader({ sheet, seasons }: { sheet: CapSheetResponse; seasons: string[] }) {
  return (
    <thead>
      <tr>
        <th
          scope="col"
          className="sticky left-0 top-0 z-40 border-b border-r border-line-strong bg-page px-3 pb-1.5 pt-2 text-left align-bottom text-meta font-bold text-ink-3"
        >
          <span className="block text-ui font-bold leading-4 text-ink-2">
            Player
          </span>
          <span className="mt-0.5 block min-h-3 whitespace-nowrap text-meta font-normal leading-3 text-ink-3">
            {sheet.players.length} players
          </span>
        </th>
        {seasons.map((season) => (
          <th
            key={season}
            scope="col"
            className={`sticky top-0 z-30 whitespace-nowrap pl-2 pr-7 pb-1.5 pt-2 text-right align-bottom ${season === sheet.season ? `${currentSeasonTint} border-b-2 border-accent` : "border-b border-line-strong bg-page"}`}
          >
            <span
              className={`block text-ui font-bold leading-4 ${season === sheet.season ? "text-ink" : "text-ink-2"}`}
            >
              {season}
            </span>
            {sheet.lines[season]?.projected ? (
              <span className="mt-0.5 block min-h-3 text-meta font-normal leading-3 text-ink-3">
                projected
              </span>
            ) : season === sheet.season ? (
              <span className="mt-0.5 block min-h-3 text-meta font-semibold leading-3 text-accent-ink">
                current
              </span>
            ) : (
              <span className="mt-0.5 block min-h-3 text-meta font-normal leading-3 text-ink-3" />
            )}
          </th>
        ))}
      </tr>
    </thead>
  );
}

function PlayerSeasonCell({
  player,
  season,
  optionDecision,
  optionToggled,
  removedFromSeason,
}: {
  player: CapPlayer;
  season: string;
  optionDecision: (player: CapPlayer, season: string) => ScenarioMove | undefined;
  optionToggled: (player: CapPlayer, season: string) => void;
  removedFromSeason: (player: CapPlayer) => string | null;
}) {
  const year = player.years.find((y) => y.season === season);
  if (!year)
    return (
      <td className="border-b border-line-soft px-2 py-1 text-right align-middle tabular-nums text-ink-3 transition-colors group-hover:bg-inset">
        <MoneyWithOption salary={null} />
      </td>
    );
  const decision = optionDecision(player, year.season);
  const decided = decision != null;
  const declined = decided && decision.exercise !== true;
  const actionCopy = !decision
    ? "mark declined in the scenario"
    : decision.exercise === true
      ? "clear the exercise from the scenario"
      : "clear the decline from the scenario";
  const removal = removedFromSeason(player);
  const removed = removal != null && year.season >= removal;
  const nonStandard = year.counts_as_standard === false;
  const clickable =
    !!year.option && year.salary != null && !removed && !nonStandard;
  const inactive = declined || removed;
  const guaranteeCaveat =
    year.guaranteed !== true && year.salary != null && !inactive;
  const guarantee = guaranteeNote(year);
  const cellNotes = removed
    ? [`${player.player} is removed by a scenario move in ${removal}; this season and forward are struck`]
    : [
        nonStandard
          ? `${player.player} does not count as a standard roster contract in ${year.season}; this amount is excluded from roster payroll`
          : null,
        guarantee,
      ].filter((note): note is string => note != null);
  const optionCopy = `${year.option} option for ${player.player} in ${year.season}: ${actionCopy}`;
  const optionTitle = guarantee ? `${optionCopy}. ${guarantee}` : optionCopy;
  return (
    <td
      className={`relative border-b border-line-soft text-right align-middle tabular-nums text-ink transition-colors group-hover:bg-inset ${
        clickable ? "p-0" : "px-2 py-1"
      } ${inactive ? "text-red line-through opacity-60 decoration-red" : ""}`}
      title={cellNotes.length > 0 ? cellNotes.join("; ") : undefined}
    >
      {clickable ? (
        <button
          type="button"
          className="group/cell relative z-10 block min-h-8 w-full cursor-pointer touch-manipulation px-2 py-1 text-right max-md:min-h-11 max-md:py-2 tabular-nums transition-colors hover:bg-field hover:ring-1 hover:ring-inset hover:ring-accent/40 active:bg-inset focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent-ink [-webkit-tap-highlight-color:transparent]"
          title={optionTitle}
          aria-label={optionTitle}
          aria-pressed={decided}
          onClick={() => optionToggled(player, year.season)}
        >
          <MoneyWithOption
            salary={year.salary}
            option={year.option}
            guaranteeCaveat={guaranteeCaveat}
            active={decision?.exercise === true}
            interactive
            titlePrefix="click the cell to exercise or decline it in the scenario"
          />
        </button>
      ) : (
        <MoneyWithOption
          salary={year.salary}
          option={year.option && year.salary != null ? year.option : null}
          guaranteeCaveat={guaranteeCaveat}
          excluded={nonStandard && !inactive}
        />
      )}
    </td>
  );
}

function PlayerRow({
  player,
  seasons,
  optionDecision,
  optionToggled,
  removedFromSeason,
  moveAdded,
}: {
  player: CapPlayer;
  seasons: string[];
  optionDecision: (player: CapPlayer, season: string) => ScenarioMove | undefined;
  optionToggled: (player: CapPlayer, season: string) => void;
  removedFromSeason: (player: CapPlayer) => string | null;
  moveAdded: (move: ScenarioMove) => void;
}) {
  const currentSeason = seasons[0];
  const underContract = player.years.some(
    (year) => year.season === currentSeason && year.salary != null,
  );
  return (
    <tr className="group">
      <td className={`${stickyPlayerCell} border-b border-line-soft py-0.5 align-middle`}>
        <span className="relative block min-w-0 pr-8 any-pointer-coarse:pr-12">
          <span className="block truncate text-ui font-medium leading-4 text-ink">
            {player.player}
          </span>
          <span className="block min-h-3 truncate text-meta leading-3 text-ink-3">
            {compactContractType(player.contract_type)}
          </span>
          {underContract && (
            <span className="absolute right-0 top-1/2 flex -translate-y-1/2 items-center rounded bg-page pointer-events-none any-pointer-coarse:pointer-events-auto group-hover:bg-inset opacity-0 any-pointer-coarse:opacity-100 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 has-[[data-state=open]]:pointer-events-auto has-[[data-state=open]]:opacity-100 motion-reduce:transition-none">
              <OverflowMenu label={`Actions for ${player.player}`} align="start">
                <OverflowMenuItem onSelect={() => moveAdded({ kind: "waive", player: player.player })}>Waive</OverflowMenuItem>
                <OverflowMenuItem onSelect={() => moveAdded({ kind: "waive", player: player.player, stretch: true })}>Stretch waive</OverflowMenuItem>
                <OverflowMenuItem onSelect={() => moveAdded({ kind: "trade_out", player: player.player })}>Trade out</OverflowMenuItem>
              </OverflowMenu>
            </span>
          )}
        </span>
      </td>
      {seasons.map((season) => (
        <PlayerSeasonCell
          key={season}
          player={player}
          season={season}
          optionDecision={optionDecision}
          optionToggled={optionToggled}
          removedFromSeason={removedFromSeason}
        />
      ))}
    </tr>
  );
}

function PayrollTotalCell({
  row,
  season,
  sheet,
  yearTotals,
  includePending,
}: {
  row: "committed" | "payroll";
  season: string;
  sheet: CapSheetResponse;
  yearTotals: (season: string) => YearTotals | null;
  includePending: boolean;
}) {
  const totals = yearTotals(season);
  const value = row === "payroll" ? totals?.payroll : totals?.committed;
  const lines = sheet.lines[season];
  const over =
    row === "payroll" && value != null && lines && value > lines.apron2;
  const amount = (
    <span className="flex items-baseline justify-end whitespace-nowrap leading-4">
      <span>{formatMoneyCompact(value)}</span>
    </span>
  );
  return (
    <td
      className={`pl-2 pr-7 py-1 text-right align-middle leading-4 tabular-nums ${row === "payroll" ? "border-t border-line-strong" : "border-t border-line-soft"} ${row === "payroll" ? "text-ui font-bold text-ink" : "text-meta text-ink-2"} ${over ? "text-red" : ""}`}
    >
      {row === "payroll" && totals ? (
        <PayrollMathPopover
          team={sheet.team}
          season={season}
          totals={totals}
          lines={lines}
          includePending={includePending}
        >
          {amount}
        </PayrollMathPopover>
      ) : (
        amount
      )}
    </td>
  );
}

function PayrollTotalsRows({
  sheet,
  seasons,
  yearTotals,
  includePending,
}: {
  sheet: CapSheetResponse;
  seasons: string[];
  yearTotals: (season: string) => YearTotals | null;
  includePending: boolean;
}) {
  return (
    <>
      {(["payroll", "committed"] as const).map((row) => {
        const partial = seasons.some((season) => {
          const totals = yearTotals(season);
          return row === "payroll"
            ? payrollPartial(totals)
            : committedPartial(totals);
        });
        return (
          <tr key={row}>
            <td
              className={`sticky left-0 z-20 border-r border-line-strong bg-page px-3 py-1 leading-4 ${row === "payroll" ? "border-t border-line-strong text-ui font-bold text-ink" : "border-t border-line-soft text-meta text-ink-2"}`}
              title={
                partial
                  ? "Includes a partial known sum; incomplete or unknown salary components make these totals a floor, not exact apron team salary"
                  : undefined
              }
            >
              <span className="flex items-center gap-1.5 whitespace-nowrap">
                <span>{row === "payroll" ? "Payroll estimate" : "Committed salary"}</span>
                {partial && (
                  <span className="text-meta font-normal leading-3 text-ink-3">
                    (partial)
                  </span>
                )}
              </span>
            </td>
            {seasons.map((season) => (
              <PayrollTotalCell
                key={season}
                row={row}
                season={season}
                sheet={sheet}
                yearTotals={yearTotals}
                includePending={includePending}
              />
            ))}
          </tr>
        );
      })}
    </>
  );
}

const thresholdLineKeys = ["cap", "tax", "apron1", "apron2"] as const;

function thresholdLineLabel(line: (typeof thresholdLineKeys)[number]): string {
  const fullName = THRESHOLD_LINES.find((entry) => entry.key === line)?.fullName ?? line;
  return fullName.charAt(0).toUpperCase() + fullName.slice(1);
}

function ThresholdValueCell({
  line,
  sheet,
  season,
  yearTotals,
  first,
}: {
  line: (typeof thresholdLineKeys)[number];
  sheet: CapSheetResponse;
  season: string;
  yearTotals: (season: string) => YearTotals | null;
  first: boolean;
}) {
  const threshold = sheet.lines[season]?.[line];
  const totals = yearTotals(season);
  const breached =
    line !== "cap" &&
    threshold != null &&
    totals != null &&
    totals.payroll > threshold;
  return (
    <td
      className={`pl-2 pr-7 py-0.5 text-right align-middle text-meta leading-4 tabular-nums ${first ? "border-t border-line-soft" : ""} ${breached ? "font-semibold" : "text-ink-2"}`}
      style={breached ? { color: thresholdColor(line) } : undefined}
    >
      {formatMoneyCompact(threshold)}
    </td>
  );
}

function ThresholdRows({
  sheet,
  seasons,
  yearTotals,
}: {
  sheet: CapSheetResponse;
  seasons: string[];
  yearTotals: (season: string) => YearTotals | null;
}) {
  return (
    <>
      {thresholdLineKeys.map((line, index) => (
        <tr key={line}>
          <td
            className={`sticky left-0 z-20 border-r border-line-strong bg-page px-3 py-0.5 leading-4 ${index === 0 ? "border-t border-t-line-soft" : ""}`}
          >
            <span className="whitespace-nowrap text-meta text-ink-3">
              {thresholdLineLabel(line)}
            </span>
          </td>
          {seasons.map((season) => (
            <ThresholdValueCell
              key={season}
              line={line}
              sheet={sheet}
              season={season}
              yearTotals={yearTotals}
              first={index === 0}
            />
          ))}
        </tr>
      ))}
    </>
  );
}

const gridTableWidth = "w-full min-w-[50rem] table-fixed border-collapse text-meta";

function TotalsFooter({
  sheet,
  seasons,
  yearTotals,
  includePending,
}: {
  sheet: CapSheetResponse;
  seasons: string[];
  yearTotals: (season: string) => YearTotals | null;
  includePending: boolean;
}) {
  return (
    <table className={gridTableWidth}>
      <ColumnGroup sheet={sheet} seasons={seasons} />
      <tbody>
        <PayrollTotalsRows
          sheet={sheet}
          seasons={seasons}
          yearTotals={yearTotals}
          includePending={includePending}
        />
        <ThresholdRows sheet={sheet} seasons={seasons} yearTotals={yearTotals} />
      </tbody>
    </table>
  );
}

function displaySource(raw: string): string {
  return humanizeSourceName(raw).replace(/\bbasketball reference\b/i, "Basketball Reference");
}

function salaryDate(raw: string): string {
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!dateOnly) return humanDate(raw);
  const date = new Date(
    Number(dateOnly[1]),
    Number(dateOnly[2]) - 1,
    Number(dateOnly[3]),
  );
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function basketballReferenceParts(sheet: CapSheetResponse): string[] | null {
  const raw = sheet.meta.source;
  if (!/basketball[- ]reference/i.test(raw)) return null;
  const seasonMatch = /\((\d{4})[-–— ](\d{2}) salaries/.exec(raw);
  const fetchedMatch = /fetched (\d{4}-\d{2}-\d{2})/.exec(raw);
  const parts = ["Basketball Reference contract data"];
  const season = seasonMatch ? `${seasonMatch[1]}-${seasonMatch[2]}` : sheet.meta.season;
  if (season) parts.push(`salaries through ${season}`);
  const fetched = salaryDate(fetchedMatch?.[1] ?? sheet.meta.salary_date);
  if (fetched) parts.push(`fetched ${fetched}`);
  return parts;
}

function provenanceParts(sheet: CapSheetResponse): string[] {
  const curated = basketballReferenceParts(sheet);
  if (curated) return curated;
  const parts = [displaySource(sheet.meta.source)];
  const updated = salaryDate(sheet.meta.salary_date);
  if (updated) parts.push(`updated ${updated}`);
  return parts;
}

function provenanceSummary(sheet: CapSheetResponse): string {
  return provenanceParts(sheet).join(" · ");
}

function missingInputLabel(input: string): string {
  const label = humanizeMachineIdentifier(input);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function ProvenanceDetail({
  sheet,
  partialData,
  unavailableTypeCount,
}: {
  sheet: CapSheetResponse;
  partialData: boolean;
  unavailableTypeCount: number;
}) {
  const missingInputs = sheet.meta.ats_missing_inputs ?? [];
  return (
    <>
      <PopoverTitle>Methodology and provenance</PopoverTitle>
      <PopoverDescription className="text-meta leading-5">
        Payroll combines declared roster salaries, dead money, cap holds and
        minimum-roster charges. It is a screening estimate, not exact apron
        team salary.
      </PopoverDescription>
      <div className="space-y-2 text-meta leading-5 text-ink-2">
        <p>
          <span className="font-bold text-ink">Source:</span>{" "}
          {provenanceSummary(sheet)}.
        </p>
        {/missing or estimated/i.test(sheet.meta.source) && (
          <p>
            Some players are missing or estimated in the source salary data.
          </p>
        )}
        {partialData && (
          <p>
            Rows marked partial use the declared salary ledger; incomplete or
            unknown components make those totals a floor rather than exact
            apron team salary.
          </p>
        )}
        {(sheet.meta.salary_basis || sheet.meta.ats_exact === false || partialData) && (
          <p>
            Screening estimate from the salary ledger, not exact apron team
            salary or a final CBA legality determination.
          </p>
        )}
        <div>
          <p className="font-bold text-ink">Reading the grid</p>
          <ul className="mt-1 space-y-1">
            <li className="flex items-center gap-2">
              <span aria-hidden="true" className="w-5 shrink-0 text-center font-bold leading-none text-ink-3">*</span>
              <span>salary not fully guaranteed or undeclared</span>
            </li>
            <li className="flex items-center gap-2">
              <span aria-hidden="true" className="flex w-5 shrink-0 justify-center">
                <OptionMark letter="P" interactive />
              </span>
              <span>player or team option (select the cell to exercise or decline it in the scenario)</span>
            </li>
            <li className="flex items-center gap-2">
              <span aria-hidden="true" className="flex w-5 shrink-0 justify-center">
                <ExcludedTag />
              </span>
              <span>excluded from roster payroll</span>
            </li>
            <li className="flex items-center gap-2">
              <span aria-hidden="true" className="w-5 shrink-0 text-center leading-none text-ink-3">—</span>
              <span>not under contract</span>
            </li>
          </ul>
        </div>
        {sheet.meta.payroll_proxy_disclosure && (
          <p>{sheet.meta.payroll_proxy_disclosure}</p>
        )}
        {missingInputs.length > 0 && (
          <div>
            <p className="font-bold text-ink">
              Missing inputs for exact apron team salary
            </p>
            <ul className="mt-1 list-disc pl-4">
              {missingInputs.map((input) => (
                <li key={input}>{missingInputLabel(input)}</li>
              ))}
            </ul>
          </div>
        )}
        {unavailableTypeCount > 0 && (
          <p>
            Contract type unavailable for {unavailableTypeCount}{" "}
            {unavailableTypeCount === 1 ? "player" : "players"}.
          </p>
        )}
      </div>
    </>
  );
}

function ProvenanceLine({
  sheet,
  partialData,
  unavailableTypeCount,
}: {
  sheet: CapSheetResponse;
  partialData: boolean;
  unavailableTypeCount: number;
}) {
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
      <span className="min-w-0">{provenanceSummary(sheet)}</span>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            size="xs"
            variant="quiet"
            aria-label="Cap sheet methodology and provenance"
            className="-my-1 gap-1 px-1.5 text-ink-2"
          >
            <Info aria-hidden="true" className="size-3" />
            Methodology
          </Button>
        </PopoverTrigger>
        <PopoverContent
          side="top"
          align="start"
          className="w-80 text-meta"
          aria-label="Cap sheet methodology and provenance"
        >
          <ProvenanceDetail
            sheet={sheet}
            partialData={partialData}
            unavailableTypeCount={unavailableTypeCount}
          />
        </PopoverContent>
      </Popover>
    </span>
  );
}

export function CapProvenance({
  sheet,
  seasons,
  yearTotals,
  className = "",
}: {
  sheet: CapSheetResponse;
  seasons: string[];
  yearTotals: (season: string) => YearTotals | null;
  className?: string;
}) {
  const partialData = seasons.some((season) => {
    const totals = yearTotals(season);
    return payrollPartial(totals) || committedPartial(totals);
  });
  const unavailableTypeCount = sheet.players.filter(
    (player) => contractTypeLine(player.contract_type) === null,
  ).length;
  return (
    <div className={className}>
      <ProvenanceLine
        sheet={sheet}
        partialData={partialData}
        unavailableTypeCount={unavailableTypeCount}
      />
    </div>
  );
}

export function CapGrid({
  sheet,
  seasons,
  includePending,
  yearTotals,
  optionDecision,
  optionToggled,
  removedFromSeason,
  moveAdded,
}: {
  sheet: CapSheetResponse;
  seasons: string[];
  includePending: boolean;
  yearTotals: (season: string) => YearTotals | null;
  optionDecision: (player: CapPlayer, season: string) => ScenarioMove | undefined;
  optionToggled: (player: CapPlayer, season: string) => void;
  removedFromSeason: (player: CapPlayer) => string | null;
  moveAdded: (move: ScenarioMove) => void;
}) {
  const gridContinuation = useScrollContinuation();
  const gridScrollNode = useRef<HTMLDivElement | null>(null);
  const footerScrollNode = useRef<HTMLDivElement | null>(null);
  const syncFooterScroll = useCallback(() => {
    const node = gridScrollNode.current;
    const footer = footerScrollNode.current;
    if (!node || !footer) return;
    if (footer.scrollLeft !== node.scrollLeft) footer.scrollLeft = node.scrollLeft;
    const gutter = `${node.offsetWidth - node.clientWidth}px`;
    if (footer.style.paddingRight !== gutter) footer.style.paddingRight = gutter;
    const section = node.closest("section");
    if (section instanceof HTMLElement && section.style.getPropertyValue("--cap-grid-gutter") !== gutter)
      section.style.setProperty("--cap-grid-gutter", gutter);
  }, []);
  const syncGridScroll = useCallback(() => {
    const node = gridScrollNode.current;
    const footer = footerScrollNode.current;
    if (!node || !footer) return;
    if (node.scrollLeft !== footer.scrollLeft) node.scrollLeft = footer.scrollLeft;
  }, []);
  const setGridScrollRef = useCallback(
    (node: HTMLDivElement | null) => {
      gridScrollNode.current = node;
      gridContinuation.ref(node);
    },
    [gridContinuation.ref],
  );
  useEffect(() => {
    const fitGridToViewport = () => {
      const node = gridScrollNode.current;
      if (!node) return;
      const footer = footerScrollNode.current;
      const footerHeight = footer ? footer.offsetHeight : 0;
      const available =
        window.innerHeight -
        node.getBoundingClientRect().top -
        footerHeight -
        16;
      const headerHeight =
        node.querySelector<HTMLElement>("thead")?.offsetHeight ?? 0;
      const horizontalScrollbar = node.offsetHeight - node.clientHeight;
      const rowNodes = Array.from(
        node.querySelectorAll<HTMLElement>("tbody tr"),
      );
      let used = headerHeight + horizontalScrollbar;
      let counted = 0;
      for (const row of rowNodes) {
        const height = row.offsetHeight || 34;
        if (counted >= 5 && used + height > available) break;
        used += height;
        counted += 1;
      }
      const next = `${Math.floor(used) + 1}px`;
      if (node.style.maxHeight !== next) node.style.maxHeight = next;
      syncFooterScroll();
    };
    fitGridToViewport();
    window.addEventListener("resize", fitGridToViewport);
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fitGridToViewport);
    if (footerScrollNode.current) observer?.observe(footerScrollNode.current);
    return () => {
      window.removeEventListener("resize", fitGridToViewport);
      observer?.disconnect();
    };
  });

  return (
    <>
      <div
        id="cap-grid-scroll-hint"
        className="mt-3 flex min-h-8 items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-1.5 text-meta text-ink-2 sm:hidden"
      >
        <span>Swipe sideways for all seasons</span>
        <ArrowRight aria-hidden="true" className="size-4 text-ink" />
      </div>
      <div className="relative">
      <div className="relative">
      <div ref={setGridScrollRef} onScroll={syncFooterScroll} className="mt-1 max-h-[max(18rem,calc(100dvh-23rem))] overflow-auto overscroll-x-contain [scrollbar-width:thin] [scrollbar-color:var(--line-strong)_transparent] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent-ink" role="region" aria-label="Cap sheet season grid" aria-describedby="cap-grid-scroll-hint" tabIndex={0}>
        <table className={gridTableWidth}>
          <ColumnGroup sheet={sheet} seasons={seasons} />
          <SeasonHeader sheet={sheet} seasons={seasons} />
          <tbody>
            {sheet.players.map((player) => (
              <PlayerRow
                key={player.player_id ?? `unsigned-${player.player}`}
                player={player}
                seasons={seasons}
                optionDecision={optionDecision}
                optionToggled={optionToggled}
                removedFromSeason={removedFromSeason}
                moveAdded={moveAdded}
              />
            ))}
          </tbody>
        </table>
      </div>
      <ContinuationFade edge="right" visible={gridContinuation.edges.right} tone="page" />
      <ContinuationFade edge="down" visible={gridContinuation.edges.down} tone="page" />
      </div>
      <div
        ref={footerScrollNode}
        onScroll={syncGridScroll}
        className="relative overflow-hidden"
      >
        <TotalsFooter
          sheet={sheet}
          seasons={seasons}
          yearTotals={yearTotals}
          includePending={includePending}
        />
      </div>
      </div>
    </>
  );
}
