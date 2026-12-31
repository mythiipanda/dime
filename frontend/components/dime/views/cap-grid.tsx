"use client";

import { memo, useCallback, useEffect, useRef, type CSSProperties } from "react";
import { ArrowRightIcon, InfoIcon } from "@phosphor-icons/react";
import { formatMoneyCompact } from "@/lib/money";
import { contractLabel, contractNounLabel } from "@/lib/contract-labels";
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
import { THRESHOLD_LINES } from "@/components/ds/ThresholdAxis";
import type { CapPlayer, CapSheetResponse, ScenarioMove } from "@/lib/capsheet-fixture";
import { PayrollMathPopover, committedPartial, payrollPartial, type YearTotals } from "./cap-payroll";
import { thresholdPresentationState, thresholdStateColor } from "./cap-panels";

const stickyPlayerCell =
  "sticky left-0 z-20 border-r border-line-strong bg-page px-3 text-left transition-colors group-hover:bg-inset";
const currentSeasonTint = "bg-[color-mix(in_srgb,var(--field)_55%,var(--page))]";
const seasonCellBox =
  "block min-h-9 w-full px-[var(--table-cell-x)] py-1 text-right max-md:min-h-11 max-md:py-2";

function contractTypeLine(tag: string | null | undefined): string | null {
  const label = contractLabel(tag);
  return label === "type unavailable" ? null : label;
}

function optionStatus(option: string | null | undefined): string | null {
  if (option === "player") return "player option";
  if (option === "team") return "team option";
  return null;
}

function MoneyWithOption({
  salary,
  option,
  guarantee = null,
  guaranteeUndeclared = false,
  excluded = false,
  active = false,
  interactive = false,
}: {
  salary: number | null | undefined;
  option?: string | null;
  guarantee?: string | null;
  guaranteeUndeclared?: boolean;
  excluded?: boolean;
  active?: boolean;
  interactive?: boolean;
}) {
  if (salary == null) {
    return (
      <span className="relative z-10 flex w-full flex-col items-end whitespace-nowrap">
        <span className="flex items-baseline leading-4">
          <span aria-hidden="true" className="text-ink-3/45">
            &ndash;
          </span>
          <span className="sr-only">not under contract</span>
        </span>
        <span aria-hidden="true" className="block h-3" />
      </span>
    );
  }
  const statusText = excluded ? "excluded" : optionStatus(option);
  const statusTone = active
    ? "text-accent-ink"
    : interactive
      ? "text-ink-3 group-hover/cell:text-accent-ink group-focus-visible/cell:text-accent-ink"
      : "text-ink-3";
  return (
    <span className="relative z-10 flex w-full flex-col items-end whitespace-nowrap">
      <span className="flex items-baseline leading-4">
        <span className="relative">
          <span>{formatMoneyCompact(salary)}</span>
          {guarantee && (
            <span
              aria-hidden="true"
              className={`absolute left-full top-[-0.08em]  text-[0.72em] font-bold leading-none transition-colors ${statusTone}`}
            >
              {guaranteeUndeclared ? "‡" : "†"}
            </span>
          )}
        </span>
        {guarantee && <span className="sr-only">{guarantee}</span>}
      </span>
      <span
        aria-hidden={statusText == null ? true : undefined}
        className={`block h-3 max-w-full truncate text-[0.6875rem] font-normal leading-3 transition-colors ${statusTone}`}
      >
        {statusText && ` ${statusText}`}
      </span>
    </span>
  );
}

function guaranteeNote(
  year: CapPlayer["years"][number],
): string | null {
  if (year.salary == null || year.guaranteed === true) return null;
  return year.guaranteed === false
    ? "The source marks this salary as not fully guaranteed."
    : "The source does not declare whether this salary is guaranteed.";
}

function guaranteeStatus(
  year: CapPlayer["years"][number],
): string | null {
  if (year.salary == null || year.guaranteed === true) return null;
  return year.guaranteed === false
    ? "not fully guaranteed"
    : "guarantee unknown";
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
      <col className="w-[170px] max-[360px]:w-[156px] sm:w-[248px]" />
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
          className="sticky left-0 top-0 z-40 border-b border-r border-line-strong bg-page px-3 pb-1 pt-2 text-left align-bottom text-meta font-bold text-ink-3"
        >
          <span className="block text-ui font-bold leading-4 text-ink-2">
            Player
          </span>
          <span className="mt-0 block min-h-3 whitespace-nowrap text-meta font-normal leading-3 text-ink-3">
            {sheet.players.length} players
          </span>
        </th>
        {seasons.map((season) => (
          <th
            key={season}
            scope="col"
            className={`sticky top-0 z-30 whitespace-nowrap border-b border-line-strong px-[var(--table-cell-x)] pb-1 pt-2 text-right align-bottom ${season === sheet.season ? currentSeasonTint : "bg-page"}`}
            style={season === sheet.season ? {
              backgroundImage: "linear-gradient(var(--accent), var(--accent))",
              backgroundSize: "100% 2px",
              backgroundPosition: "bottom left",
              backgroundRepeat: "no-repeat",
            } : undefined}
          >
            <span
              className={`block text-ui font-bold leading-4 ${season === sheet.season ? "text-ink" : "text-ink-2"}`}
            >
              {season}
            </span>
            {sheet.lines[season]?.projected ? (
              <span className="mt-0 block min-h-3 text-meta font-normal leading-3 text-ink-3">
                projected
              </span>
            ) : season === sheet.season ? (
              <span className="mt-0 block min-h-3 text-meta font-normal leading-3 text-ink-3">
                current
              </span>
            ) : (
              <span className="mt-0 block min-h-3 text-meta font-normal leading-3 text-ink-3" />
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
      <td className="p-0 text-right align-middle ds-data-cell text-ink-3 transition-colors group-hover:bg-inset">
        <span className={seasonCellBox}>
          <MoneyWithOption salary={null} />
        </span>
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
  const guarantee = guaranteeNote(year);
  const visibleGuarantee = inactive ? null : guaranteeStatus(year);
  const cellNotes = removed
    ? [`${player.player} is removed by a scenario move in ${removal}. This and later seasons are struck.`]
    : [
        nonStandard
          ? `${player.player} does not count as a standard roster contract in ${year.season}. This amount is excluded from roster payroll.`
          : null,
        guarantee,
      ].filter((note): note is string => note != null);
  const optionCopy = `${year.option} option for ${player.player} in ${year.season}: ${actionCopy}`;
  const optionTitle = guarantee ? `${optionCopy}. ${guarantee}` : optionCopy;
  return (
    <td
      className={`relative p-0 text-right align-middle ds-data-cell text-ink transition-colors group-hover:bg-inset ${
        inactive ? "text-red line-through opacity-60 decoration-red" : ""
      }`}
      title={cellNotes.length > 0 ? cellNotes.join(" ") : undefined}
    >
      {clickable ? (
        <button
          type="button"
          className={`group/cell relative z-10 cursor-pointer touch-manipulation ds-data-cell [font:inherit] text-inherit transition-colors hover:bg-field hover:ring-1 hover:ring-inset hover:ring-accent/40 active:bg-inset focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent-ink [-webkit-tap-highlight-color:transparent] ${seasonCellBox}`}
          title={optionTitle}
          aria-label={`${formatMoneyCompact(year.salary)} ${optionTitle}`}
          aria-pressed={decided}
          onClick={() => optionToggled(player, year.season)}
        >
          <MoneyWithOption
            salary={year.salary}
            option={year.option}
            guarantee={visibleGuarantee}
            guaranteeUndeclared={year.guaranteed == null}
            active={decision != null}
            interactive
          />
        </button>
      ) : (
        <span className={seasonCellBox}>
          <MoneyWithOption
            salary={year.salary}
            option={year.option && year.salary != null ? year.option : null}
            guarantee={visibleGuarantee}
            guaranteeUndeclared={year.guaranteed == null}
            excluded={nonStandard && !inactive}
          />
        </span>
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
  const contractType = contractNounLabel(player.contract_type, { underContract });
  return (
    <tr className="group border-b border-line last:border-b-0">
      <td className={`${stickyPlayerCell} py-1 align-middle`}>
        <span className="relative block min-w-0 pr-8 any-pointer-coarse:pr-12">
          <span className="block text-ui font-medium leading-tight wrap-anywhere text-ink">
            {player.player}
          </span>
          <span className="block text-meta leading-tight text-ink-3">
            {contractType}
          </span>
          {underContract && (
            <span className="absolute right-0 top-1/2 flex -translate-y-1/2 items-center rounded bg-page opacity-0 transition-opacity duration-150 group-hover:bg-inset group-hover:opacity-100 group-focus-within:opacity-100 has-[[data-state=open]]:opacity-100 any-pointer-coarse:opacity-100 motion-reduce:transition-none">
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
      className={`px-[var(--table-cell-x)] ${row === "payroll" ? "pb-1 pt-3" : "py-1"} text-right align-middle leading-4 ds-data-cell ${row === "payroll" ? "text-data font-bold text-ink" : "text-data-sm text-ink-2"} ${over ? "text-red" : ""}`}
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
              className={`sticky left-0 z-20 border-r border-line-strong bg-page px-3 leading-4 ${row === "payroll" ? "pb-1 pt-3 text-ui font-bold text-ink" : "py-1 text-meta text-ink-2"}`}
              title={
                partial
                  ? "Includes a partial known sum; incomplete or unknown salary components make these totals a floor, not exact apron team salary"
                  : undefined
              }
            >
              <span className="flex items-center gap-2 whitespace-nowrap">
                <span>{row === "payroll" ? "Payroll" : "Committed salary"}</span>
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
  const risk = thresholdPresentationState(
    { key: line, value: threshold },
    totals?.payroll,
    season === sheet.season ? sheet.state : null,
  );
  const emphasized = risk === "breached" || risk === "threatened";
  return (
    <td
      className={`px-[var(--table-cell-x)] ${first ? "pb-1 pt-2" : "py-1"} text-right align-middle leading-4 ds-data-cell text-data-sm ${emphasized ? "" : "text-ink-2"}`}
      style={emphasized ? { color: thresholdStateColor(risk) } : undefined}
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
            className={`sticky left-0 z-20 border-r border-line-strong bg-page px-3 leading-4 ${index === 0 ? "pb-1 pt-2" : "py-0"}`}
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

const gridTableWidth = "cap-grid-table table-fixed border-collapse text-meta";

function gridWidthStyle(seasons: string[]): CSSProperties {
  return { "--cap-grid-seasons-width": `${seasons.length * 124}px` } as CSSProperties;
}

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
    <table className={`${gridTableWidth} border-t-2 border-line-strong`} style={gridWidthStyle(seasons)}>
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

function basketballReferenceParts(sheet: CapSheetResponse): string[] | null {
  const raw = sheet.meta.source;
  if (!/basketball[- ]reference/i.test(raw)) return null;
  const seasonMatch = /\((\d{4})[-–— ](\d{2}) salaries/.exec(raw);
  const fetchedMatch = /fetched (\d{4}-\d{2}-\d{2})/.exec(raw);
  const parts = ["Basketball Reference contract data"];
  const season = seasonMatch ? `${seasonMatch[1]}-${seasonMatch[2]}` : sheet.meta.season;
  if (season) parts.push(`salaries through ${season}`);
  const fetched = humanDate(fetchedMatch?.[1] ?? sheet.meta.salary_date);
  if (fetched) parts.push(`fetched ${fetched}`);
  return parts;
}

function provenanceParts(sheet: CapSheetResponse): string[] {
  const curated = basketballReferenceParts(sheet);
  if (curated) return curated;
  const parts = [displaySource(sheet.meta.source)];
  const updated = humanDate(sheet.meta.salary_date);
  if (updated) parts.push(`updated ${updated}`);
  return parts;
}

function provenanceSummary(sheet: CapSheetResponse): string {
  return provenanceParts(sheet).join(", ");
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
            Totals marked floor use the declared salary ledger. Incomplete or unknown
            components make those totals a floor rather than exact apron team
            salary.
          </p>
        )}
        <p>
          Amber marks a payroll estimate within $10M of a threshold. Red marks
          a breach.
        </p>
        {(sheet.meta.salary_basis || sheet.meta.ats_exact === false || partialData) && (
          <p>
            Screening estimate from the salary ledger, not exact apron team
            salary or a final CBA legality determination.
          </p>
        )}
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

function guaranteeCaveatsVisible(
  sheet: CapSheetResponse,
  seasons: string[],
): { notFull: boolean; undeclared: boolean } {
  const visibleSeasons = new Set(seasons);
  const visible = { notFull: false, undeclared: false };
  for (const player of sheet.players) {
    for (const year of player.years) {
      if (!visibleSeasons.has(year.season) || year.salary == null) continue;
      if (year.guaranteed === false) visible.notFull = true;
      if (year.guaranteed == null) visible.undeclared = true;
    }
  }
  return visible;
}

function GuaranteeKey({
  caveats,
}: {
  caveats: { notFull: boolean; undeclared: boolean };
}) {
  if (!caveats.notFull && !caveats.undeclared) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-meta leading-4 text-ink-3">
      {caveats.notFull && (
        <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
          <span aria-hidden="true" className="font-bold text-ink-2">†</span>
          <span>not fully guaranteed</span>
        </span>
      )}
      {caveats.undeclared && (
        <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
          <span aria-hidden="true" className="font-bold text-ink-2">‡</span>
          <span>guarantee unknown</span>
        </span>
      )}
    </div>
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
    <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <span className="min-w-0">{provenanceSummary(sheet)}</span>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            size="xs"
            variant="quiet"
            aria-label="Cap sheet methodology and provenance"
            className="-my-1 gap-1 px-2 text-ink-2"
          >
            <InfoIcon aria-hidden="true" className="size-4" />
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

function CapProvenance({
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
      <div className="text-ink-3">
        <ProvenanceLine
          sheet={sheet}
          partialData={partialData}
          unavailableTypeCount={unavailableTypeCount}
        />
      </div>
    </div>
  );
}

function useCapGridScroll() {
  const gridContinuation = useScrollContinuation();
  const gridScrollNode = useRef<HTMLDivElement | null>(null);
  const footerScrollNode = useRef<HTMLDivElement | null>(null);
  const provenanceNode = useRef<HTMLDivElement | null>(null);
  const syncFooterScroll = useCallback(() => {
    const node = gridScrollNode.current;
    const footer = footerScrollNode.current;
    if (!node || !footer) return;
    if (footer.scrollLeft !== node.scrollLeft) footer.scrollLeft = node.scrollLeft;
    const gutter = `${node.offsetWidth - node.clientWidth}px`;
    if (footer.style.paddingRight !== gutter) footer.style.paddingRight = gutter;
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
      const provenanceHeight = provenanceNode.current?.offsetHeight ?? 0;
      const available =
        window.innerHeight -
        node.getBoundingClientRect().top -
        footerHeight -
        provenanceHeight -
        16;
      const headerHeight =
        node.querySelector<HTMLElement>("thead")?.offsetHeight ?? 0;
      const playerWidth = node.querySelector<HTMLElement>("thead th")?.offsetWidth ?? 0;
      node.style.scrollPaddingTop = `${headerHeight + 4}px`;
      node.style.scrollPaddingLeft = `${playerWidth + 4}px`;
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
    if (provenanceNode.current) observer?.observe(provenanceNode.current);
    return () => {
      window.removeEventListener("resize", fitGridToViewport);
      observer?.disconnect();
    };
  });
  return { gridContinuation, setGridScrollRef, syncFooterScroll, footerScrollNode, syncGridScroll, provenanceNode };
}

function CapGridImpl({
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
  const { gridContinuation, setGridScrollRef, syncFooterScroll, footerScrollNode, syncGridScroll, provenanceNode } = useCapGridScroll();
  const guaranteeCaveats = guaranteeCaveatsVisible(sheet, seasons);
  return (
    <>
      <div
        id="cap-grid-scroll-hint"
        className="mt-3 flex min-h-8 items-center justify-between gap-3 rounded-control border border-line bg-surface px-3 py-1 text-meta text-ink-2 sm:hidden"
      >
        <span>Swipe sideways for all seasons</span>
        <ArrowRightIcon aria-hidden="true" className="size-4 text-ink" />
      </div>
      <GuaranteeKey caveats={guaranteeCaveats} />
      <div className="relative max-[360px]:-mx-3">
      <div className="relative">
      <div
        ref={setGridScrollRef}
        onScroll={syncFooterScroll}
        onFocus={({ target, currentTarget }) => {
          if (target !== currentTarget && currentTarget.contains(target) && target.matches(":focus-visible"))
            target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
        }}
        className="mt-1 max-h-[max(18rem,calc(100dvh-23rem))] overflow-auto overscroll-x-contain focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent-ink"
        role="region"
        aria-label="Cap sheet season grid"
        aria-describedby="cap-grid-scroll-hint"
        tabIndex={0}
      >
        <table className={gridTableWidth} style={gridWidthStyle(seasons)}>
          <ColumnGroup sheet={sheet} seasons={seasons} />
          <SeasonHeader sheet={sheet} seasons={seasons} />
          <tbody>
            {sheet.players.map((player, playerIndex) => (
              <PlayerRow
                key={player.player_id ?? `unsigned-${playerIndex}-${player.player}`}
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
      <div ref={provenanceNode} className="max-[360px]:px-3">
        <CapProvenance
          sheet={sheet}
          seasons={seasons}
          yearTotals={yearTotals}
          className="mt-2 text-meta leading-4 text-ink-3"
        />
      </div>
      </div>
    </>
  );
}

export const CapGrid = memo(CapGridImpl);
