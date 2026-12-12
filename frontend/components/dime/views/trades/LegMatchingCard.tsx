import type { Dispatch, SetStateAction } from "react";
import type { LegTeamRows, TpeRow } from "./trade-types";
import { money } from "./trade-utils";
import { ExceptionCreation } from "./ExceptionCreation";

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
    <div className="px-4 py-2 text-meta">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span className="text-meta text-ink-3">matching</span>
        {leg.outgoing != null && (
          <span className="ds-data-sm text-ink-2">out {money(leg.outgoing / 1_000_000)}</span>
        )}
        {leg.incoming != null && (
          <span className="ds-data-sm text-ink-2">in {money(leg.incoming / 1_000_000)}</span>
        )}
        <span
          className={`ml-auto text-meta font-semibold ${leg.matching_ok === false ? "text-red" : leg.matching_ok === true ? "text-green" : "text-ink-3"}`}
        >
          {leg.matching_ok === false
            ? "fails"
            : leg.matching_ok === true
              ? "passes"
              : "unknown"}
        </span>
      </div>
      {leg.match_rule && (
        <div className="mt-0.5 text-meta text-ink-2">
          {leg.match_rule}
        </div>
      )}
      {leg.tpe_creation && (
        <ExceptionCreation
          copy={leg.tpe_creation.copy}
          onAdd={() =>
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
        />
      )}
    </div>
  );
}
