import type { Dispatch, SetStateAction } from "react";
import type { PayrollReadout, TpeRow } from "./trade-types";
import { money } from "./trade-utils";
import { ExceptionCreation } from "./ExceptionCreation";

type PayrollCardProps = {
  abbr: string;
  payroll: PayrollReadout;
  setInventory: Dispatch<SetStateAction<TpeRow[]>>;
};

export function PayrollCard({
  abbr,
  payroll,
  setInventory,
}: PayrollCardProps) {
  const floor = payroll.beforeFloor || payroll.afterFloor;
  const amount = (value: number, isFloor: boolean) =>
    `${money(value)}${isFloor ? "+" : ""}`;
  return (
    <div className="px-4 py-2 text-meta">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="ds-data-lg text-ink">
          {amount(payroll.before, payroll.beforeFloor)} →{" "}
          {amount(payroll.after, payroll.afterFloor)}
        </span>
        <span className="text-meta text-ink-3">
          {floor ? "payroll floor" : "payroll"}
        </span>
        <span className="ds-data-sm text-ink-2">
          allowed in {money(payroll.allowed)}
        </span>
      </div>
      <div className="mt-0.5 text-meta text-ink-3">{payroll.rule}</div>
      {payroll.tpeCreation && (
        <ExceptionCreation
          copy={payroll.tpeCreation.copy}
          onAdd={() =>
            setInventory((rows) => [
              ...rows,
              {
                team: abbr,
                amount: payroll.tpeCreation!.amount,
                kind: "ordinary",
                exactness: "scenario_derived",
              },
            ])
          }
        />
      )}
    </div>
  );
}
