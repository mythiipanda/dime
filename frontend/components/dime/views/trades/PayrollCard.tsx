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
    <div className="rounded-card border border-line-soft bg-surface px-3 py-2 text-meta">
      <div className="flex items-baseline justify-between gap-2">
        <span className=" text-meta tracking-wider text-ink-3">
          payroll
        </span>
        <span className="">
          {money(payroll.before)} → {money(payroll.after)}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-meta text-ink-3">
        <span>out {money(payroll.out)}</span>
        <span>allowed in {money(payroll.allowed)}</span>
        {payroll.apron1 && (
          <span className="text-orange">over apron 1</span>
        )}
        {payroll.apron2 && <span className="text-red">over apron 2</span>}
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
