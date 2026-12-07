import type { Dispatch, SetStateAction } from "react";
import type { LegTeamRows, TpeRow } from "./trade-types";
import { money } from "./trade-utils";

type LegMatchingCardProps = {
  abbr: string;
  leg: LegTeamRows;
  setInventory: Dispatch<SetStateAction<TpeRow[]>>;
};

export function LegMatchingCard({
  abbr,
  leg,
  setInventory,
}: LegMatchingCardProps) {
  return (
    <div className="rounded-card border border-line bg-surface px-3 py-2 text-meta shadow-hairline">
      <div className="flex items-baseline justify-between gap-2">
        <span className=" text-meta tracking-wider text-ink-3">
          matching
        </span>
        <span
          className={` text-meta ${leg.matching_ok === false ? "text-red" : leg.matching_ok === true ? "text-green" : "text-ink-3"}`}
        >
          {leg.matching_ok === false
            ? "fails"
            : leg.matching_ok === true
              ? "passes"
              : "unknown"}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-meta text-ink-3">
        {leg.outgoing != null && (
          <span>out {money(leg.outgoing / 1_000_000)}</span>
        )}
        {leg.incoming != null && (
          <span>in {money(leg.incoming / 1_000_000)}</span>
        )}
        {leg.over_apron1 && (
          <span className="text-orange">over apron 1</span>
        )}
        {leg.over_apron2 && (
          <span className="text-red">over apron 2</span>
        )}
        {leg.hard_cap && (
          <span className="text-red">hard-capped at {leg.hard_cap}</span>
        )}
      </div>
      {leg.match_rule && (
        <div className="mt-0.5 text-meta text-ink-2">
          {leg.match_rule}
        </div>
      )}
      {leg.tpe_creation && (
        <div className="mt-1 rounded-md border border-line bg-field px-2 py-1 text-meta leading-snug text-ink-2">
          <span className=" text-meta tracking-wider text-ink-3">
            trade exception
          </span>{" "}
          {leg.tpe_creation.copy}{" "}
          <button
            className=" text-meta text-accent underline underline-offset-2 hover:text-ink"
            onClick={() =>
              setInventory((rows) => [
                ...rows,
                {
                  team: abbr,
                  amount: leg.tpe_creation!.amount,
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
