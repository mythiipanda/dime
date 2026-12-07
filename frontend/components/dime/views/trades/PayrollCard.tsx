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
  return (
    <div className="rounded-card border border-line-soft bg-surface px-3 py-1.5 text-meta">
      <div className="flex flex-wrap items-end gap-x-5 gap-y-1">
        <div className="flex flex-col">
          <span className="text-meta tracking-wider text-ink-3">payroll</span>
          <span className="text-body font-bold tabular-nums text-ink">
            {money(payroll.before)} → {money(payroll.after)}
          </span>
        </div>
        <div className="flex flex-col">
          <span className="text-meta tracking-wider text-ink-3">out</span>
          <span className="text-ui font-medium tabular-nums text-ink-2">
            {money(payroll.out)}
          </span>
        </div>
        <div className="flex flex-col">
          <span className="text-meta tracking-wider text-ink-3">allowed in</span>
          <span className="text-ui font-medium tabular-nums text-ink-2">
            {money(payroll.allowed)}
          </span>
        </div>
      </div>
      <div className="mt-0.5 text-meta text-ink-2">{payroll.rule}</div>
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
