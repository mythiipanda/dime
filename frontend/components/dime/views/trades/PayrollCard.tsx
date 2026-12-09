import type { Dispatch, SetStateAction } from "react";
import type { PayrollReadout, TpeRow } from "./trade-types";
import { money } from "./trade-utils";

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
    <div className="border-t border-line-soft px-1 pt-3 pb-2 text-meta">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-title font-bold tabular-nums text-ink">
            {amount(payroll.before, payroll.beforeFloor)} →{" "}
            {amount(payroll.after, payroll.afterFloor)}
          </span>
          <span className="text-meta tracking-wider text-ink-3">
            {floor ? "payroll floor" : "payroll"}
          </span>
        </div>
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-body">
          <span className="tabular-nums text-ink-2">
            out{" "}
            <span className="font-semibold text-ink">
              {money(payroll.out)}
            </span>
          </span>
          <span className="tabular-nums text-ink-2">
            allowed in{" "}
            <span className="font-semibold text-ink">
              {money(payroll.allowed)}
            </span>
          </span>
        </div>
      </div>
      <div className="mt-1.5 text-meta text-ink-3">{payroll.rule}</div>
      {payroll.tpeCreation && (
        <div className="mt-1 rounded-md border border-line bg-field px-2 py-1 text-meta leading-snug text-ink-2">
          <span className=" text-meta tracking-wider text-ink-3">
            trade exception
          </span>{" "}
          {payroll.tpeCreation.copy}{" "}
          <button
            className=" text-meta text-accent underline underline-offset-2 hover:text-ink"
            onClick={() =>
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
          >
            Add to exception inventory
          </button>
        </div>
      )}
    </div>
  );
}
