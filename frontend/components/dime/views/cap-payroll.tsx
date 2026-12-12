"use client";

import { type ReactNode } from "react";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { exactMoney } from "@/lib/money";
import { deadMoneyBasisWords, type CapSheetResponse } from "@/lib/capsheet-fixture";
import type { ThresholdKey } from "@/components/ds/ThresholdAxis";

function deadMoneyHasUnknown(base: CapTotals | undefined): boolean {
  return (base?.dead_money_detail ?? []).some((row) => row.amount_unknown);
}

type CapTotals = CapSheetResponse["totals"][string];

export type YearTotals = {
  committed: number;
  rosterPayroll: number;
  pending: number;
  payroll: number;
  base: CapTotals;
};

type ComponentKey =
  "roster_payroll" | "dead_money" | "cap_holds" | "incomplete_roster_charges";

function componentStatus(
  base: CapTotals,
  key: ComponentKey,
): "counted" | "partial" | "undeclared" {
  const declared = base.component_availability?.[key];
  if (declared === true) return "counted";
  const detailCount =
    key === "dead_money" ? (base.dead_money_detail ?? []).length : 0;
  if (base[key] !== 0 || detailCount > 0) return "partial";
  return "undeclared";
}

export function committedPartial(totals: YearTotals | null | undefined): boolean {
  if (!totals) return false;
  return (
    componentStatus(totals.base, "roster_payroll") !== "counted" ||
    componentStatus(totals.base, "dead_money") !== "counted"
  );
}

export function payrollPartial(totals: YearTotals | null | undefined): boolean {
  if (!totals) return false;
  return (
    [
      "roster_payroll",
      "dead_money",
      "cap_holds",
      "incomplete_roster_charges",
    ] as ComponentKey[]
  ).some((key) => componentStatus(totals.base, key) !== "counted");
}

const THREATENED_MARGIN_RATIO = 0.05;

export function thresholdStateColor(
  key: ThresholdKey,
  threshold: number,
  payroll: number,
): string {
  if (key === "cap") return "var(--ink-3)";
  const margin = threshold - payroll;
  if (margin < 0) return "var(--red)";
  if (margin <= threshold * THREATENED_MARGIN_RATIO) return "var(--orange)";
  return "var(--ink-3)";
}

type BreakdownRow = {
  label: string;
  amount: number | null;
  status: "counted" | "partial" | "excluded" | "undeclared";
};

function payrollBreakdownRows(
  totals: YearTotals,
  includePending: boolean,
): BreakdownRow[] {
  const rows: BreakdownRow[] = [
    {
      label: "Roster payroll",
      amount: totals.rosterPayroll,
      status: componentStatus(totals.base, "roster_payroll"),
    },
    {
      label: "Dead money",
      amount: totals.base.dead_money,
      status: componentStatus(totals.base, "dead_money"),
    },
    {
      label: "Cap holds",
      amount: totals.base.cap_holds,
      status: componentStatus(totals.base, "cap_holds"),
    },
    {
      label: "Minimum-roster charges",
      amount: totals.base.incomplete_roster_charges,
      status: componentStatus(totals.base, "incomplete_roster_charges"),
    },
    {
      label: "Team-option salary",
      amount: totals.pending,
      status: includePending ? "counted" : "excluded",
    },
  ];
  return rows.map((row) =>
    row.status === "undeclared" ? { ...row, amount: null } : row,
  );
}

function BreakdownRows({
  rows,
  muted = false,
  afterDeadMoney,
}: {
  rows: BreakdownRow[];
  muted?: boolean;
  afterDeadMoney?: ReactNode;
}) {
  return (
    <div className="mt-1.5 space-y-1">
      {rows.map((row) => (
        <div key={row.label}>
          <div className="flex items-baseline justify-between gap-4 text-meta">
            <span className="text-ink-2">{row.label}</span>
            <span
              className={`shrink-0 tabular-nums ${muted ? "text-ink-3" : "text-ink"}`}
            >
              {exactMoney(row.amount)}
              {row.status === "partial" && (
                <span className="ml-1 font-sans text-meta normal-case text-ink-3">
                  partial
                </span>
              )}
              {row.status === "undeclared" && (
                <span className="ml-1 font-sans text-meta normal-case text-ink-3">
                  not declared
                </span>
              )}
            </span>
          </div>
          {row.label === "Dead money" && afterDeadMoney}
        </div>
      ))}
    </div>
  );
}

function PayrollRoomMath({
  lines,
  capRoom,
  apronRoom,
}: {
  lines: CapSheetResponse["lines"][string];
  capRoom: number | null;
  apronRoom: number | null;
}) {
  return (
    <div className=" pt-2">
      <p className="text-meta font-bold text-ink-3">Room math</p>
      <div className="mt-1.5 space-y-1 text-meta">
        <div className="flex items-baseline justify-between gap-4">
          <span className="text-ink-2">Salary cap</span>
          <span className="shrink-0 tabular-nums text-ink">
            {exactMoney(lines.cap)}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-4">
          <span className="text-ink-2">Cap room estimate</span>
          <span className="shrink-0 tabular-nums text-ink">
            {exactMoney(capRoom)}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-4">
          <span className="text-ink-2">Room under second apron</span>
          <span className="shrink-0 tabular-nums text-ink">
            {exactMoney(apronRoom)}
          </span>
        </div>
      </div>
    </div>
  );
}

function PayrollMathContent({
  team,
  season,
  totals,
  lines,
  includePending,
}: {
  team: string;
  season: string;
  totals: YearTotals;
  lines: CapSheetResponse["lines"][string] | undefined;
  includePending: boolean;
}) {
  const rows = payrollBreakdownRows(totals, includePending);
  const counted = rows.filter(
    (row) =>
      (row.status === "counted" || row.status === "partial") &&
      row.label !== "Team-option salary",
  );
  const committedRows = counted.filter(
    (row) => row.label === "Roster payroll" || row.label === "Dead money",
  );
  const payrollAdditionRows = counted.filter(
    (row) =>
      row.label === "Cap holds" || row.label === "Minimum-roster charges",
  );
  const optionRows = rows.filter((row) => row.label === "Team-option salary");
  const excluded = rows.filter((row) => row.status === "excluded");
  const undeclared = rows.filter((row) => row.status === "undeclared");
  const capRoom = lines ? lines.cap - totals.payroll : null;
  const apronRoom = lines ? lines.apron2 - totals.payroll : null;
  return (
    <>
        <PopoverTitle>
          {team} payroll · {season}
        </PopoverTitle>
        <PopoverDescription className="text-meta leading-5">
          Exact US dollars for declared rows. Committed salary is roster payroll
          plus dead money; payroll adds cap holds and minimum-roster charges.
          Partial amounts are known sums, not exact totals; unavailable
          components are not shown as zero.
        </PopoverDescription>
        <div className=" pt-2">
          <p className="text-meta font-bold text-ink-3">
            Counted in payroll
          </p>
          <BreakdownRows
            rows={committedRows}
            afterDeadMoney={
              (totals.base.dead_money_detail ?? []).length > 0 && (
            <div className="mt-1 space-y-1 pl-2">
              {(totals.base.dead_money_detail ?? []).map((row) => (
                    <div
                      key={`${row.player}-${row.salary}`}
                      className="flex items-baseline justify-between gap-4 text-meta"
                    >
                      <span
                        className="min-w-0 text-ink-3"
                        title={
                          row.amount_unknown
                            ? deadMoneyBasisWords(row.basis)
                            : undefined
                        }
                      >
                        {row.player}
                      </span>
                  {row.amount_unknown ? (
                        <span
                          className="shrink-0 text-ink-3"
                          title={deadMoneyBasisWords(row.basis)}
                        >
                          amount unknown
                        </span>
                  ) : (
                        <span className="shrink-0 tabular-nums text-ink-3">
                          {exactMoney(row.salary)}
                        </span>
                  )}
                </div>
              ))}
                  {(totals.base.dead_money_detail ?? []).some(
                    (row) => row.amount_unknown,
                  ) && (
                <p className="pt-1 text-meta leading-snug text-ink-3">
                      dead money excludes{" "}
                      {
                        (totals.base.dead_money_detail ?? []).filter(
                          (row) => row.amount_unknown,
                        ).length
                      }{" "}
                      obligations of unknown amount; totals are a floor, not an
                      exact figure
                </p>
              )}
            </div>
              )
            }
          />
          <div className="mt-2 flex items-baseline justify-between gap-4 pt-2 text-meta">
            <span className="text-ink-2">Committed salary subtotal</span>
            <span className="shrink-0 tabular-nums text-ink">
              {exactMoney(totals.committed)}
              {deadMoneyHasUnknown(totals.base) ? "+" : ""}
            </span>
          </div>
          <BreakdownRows rows={payrollAdditionRows} />
          {includePending && <BreakdownRows rows={optionRows} />}
          <div className="mt-2 flex items-baseline justify-between gap-4 pt-2 text-ui">
            <span className="font-bold text-ink">Payroll estimate</span>
            <span className="shrink-0 font-bold tabular-nums text-ink">
              {exactMoney(totals.payroll)}
              {deadMoneyHasUnknown(totals.base) ? "+" : ""}
            </span>
          </div>
        </div>
        {excluded.length > 0 && (
          <div className=" pt-2">
            <p className="text-meta font-bold text-ink-3">
              Outside this estimate
            </p>
            <BreakdownRows rows={excluded} muted />
          </div>
        )}
        {undeclared.length > 0 && (
          <div className=" pt-2">
            <p className="text-meta font-bold text-ink-3">Not available</p>
            <BreakdownRows rows={undeclared} muted />
          </div>
        )}
        {lines && (
          <PayrollRoomMath lines={lines} capRoom={capRoom} apronRoom={apronRoom} />
        )}
    </>
  );
}

export function PayrollMathPopover({
  team,
  season,
  totals,
  lines,
  includePending,
  children,
}: {
  team: string;
  season: string;
  totals: YearTotals;
  lines: CapSheetResponse["lines"][string] | undefined;
  includePending: boolean;
  children: ReactNode;
}) {
  return (
    <Popover>
      <PopoverTrigger
        aria-label={`Payroll math for ${season}`}
        className="w-full cursor-pointer touch-manipulation rounded-full text-right font-bold tabular-nums text-current underline decoration-line decoration-dotted underline-offset-4 transition-colors hover:text-ink active:text-ink [-webkit-tap-highlight-color:transparent]"
      >
        {children}
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        aria-label={`Payroll components for ${season}`}
        className="scrollcue w-80 bg-surface text-ink"
      >
        <PayrollMathContent
          team={team}
          season={season}
          totals={totals}
          lines={lines}
          includePending={includePending}
        />
      </PopoverContent>
    </Popover>
  );
}
