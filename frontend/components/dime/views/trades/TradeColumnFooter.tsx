import type { Dispatch, SetStateAction } from "react";
import { Button } from "@/components/ds/Button";
import { exactnessLabel } from "@/lib/contract-labels";
import type { ManualEntry, TpeRow } from "./trade-types";
import { money } from "./trade-utils";

type TradeColumnFooterProps = {
  side: number;
  abbr: string;
  inventory: TpeRow[];
  manualEntry: ManualEntry | null;
  showCapHandoff: boolean;
  setInventory: Dispatch<SetStateAction<TpeRow[]>>;
  setManualEntry: Dispatch<SetStateAction<ManualEntry | null>>;
  sendToCapSheet: (side: number) => void;
};

export function TradeColumnFooter({
  side,
  abbr,
  inventory,
  manualEntry,
  showCapHandoff,
  setInventory,
  setManualEntry,
  sendToCapSheet,
}: TradeColumnFooterProps) {
  const entry = manualEntry?.side === side ? manualEntry : null;
  return (
    <div className="mt-auto space-y-2">
      {(inventory.some((row) => row.team === abbr) || entry) && (
        <div className="rounded-card border border-line bg-surface px-3 py-2 text-meta shadow-hairline">
          <div className="flex items-baseline justify-between gap-2">
            <span className=" text-meta tracking-wider text-ink-3">
              exception inventory
            </span>
            {inventory.some((row) => row.team === abbr) && (
              <span className=" text-meta text-ink-3">
                applied to evaluation
              </span>
            )}
          </div>
          <div className="mt-1 space-y-1">
            {inventory.map(
              (row, index) =>
                row.team === abbr && (
                  <div
                    key={index}
                    className="flex items-center justify-between gap-2 text-meta text-ink-2"
                  >
                    <span>
                      {money(row.amount / 1_000_000)} {row.kind ?? "ordinary"}{" "}
                      exception
                      <span className="ml-1 text-ink-3">
                        {exactnessLabel(row.exactness ?? "user_declared")}
                      </span>
                    </span>
                    <button
                      className=" text-meta text-ink-3 hover:text-red"
                      onClick={() =>
                        setInventory((rows) =>
                          rows.filter((_, at) => at !== index),
                        )
                      }
                      title="Remove from inventory"
                    >
                      ×
                    </button>
                  </div>
                ),
            )}
            {entry ? (
              <form
                className="flex flex-wrap items-center gap-1.5"
                onSubmit={(event) => {
                  event.preventDefault();
                  const millions = Number(entry.amount);
                  if (!Number.isFinite(millions) || millions <= 0) {
                    setManualEntry({ side, amount: entry.amount, error: "Enter a positive exception amount in millions." });
                    return;
                  }
                  setInventory((rows) => [
                    ...rows,
                    {
                      team: abbr,
                      amount: Math.round(millions * 1_000_000),
                      kind: "ordinary",
                      exactness: "user_declared",
                    },
                  ]);
                  setManualEntry(null);
                }}
              >
                <input
                  autoFocus
                  className="h-6 w-20 rounded-full border border-line bg-field px-1.5 text-meta text-ink max-md:min-h-11 max-md:text-base"
                  placeholder="0.0"
                  value={entry.amount}
                  onChange={(event) =>
                    setManualEntry({ side, amount: event.target.value })
                  }
                  aria-label={`${abbr} exception amount in millions`}
                  aria-invalid={entry.error ? true : undefined}
                  aria-describedby={entry.error ? `trade-exception-error-${side}` : undefined}
                />
                <span className="text-meta text-ink-3">$M</span>
                <Button type="submit" size="xs" variant="quiet" className="text-accent-ink">
                  Add
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="quiet"
                  className="text-ink-3"
                  onClick={() => setManualEntry(null)}
                >
                  Cancel
                </Button>
                {entry.error && (
                  <div id={`trade-exception-error-${side}`} role="alert" className="w-full text-meta leading-[1.35] text-red">
                    {entry.error}
                  </div>
                )}
              </form>
            ) : (
              <Button
                size="xs"
                variant="quiet"
                className="text-ink-2"
                onClick={() => setManualEntry({ side, amount: "" })}
              >
                Add exception
              </Button>
            )}
          </div>
        </div>
      )}
      {!inventory.some((row) => row.team === abbr) && !entry && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <span className="text-meta text-ink-3">No exceptions on file</span>
          <Button
            size="xs"
            variant="quiet"
            className="text-ink-2"
            onClick={() => setManualEntry({ side, amount: "" })}
            title="Exceptions come from your own prior constructions or manual entry; real-world inventory is not derivable from the warehouse"
          >
            Add exception
          </Button>
        </div>
      )}
      {showCapHandoff && (
        <button
          className="w-full rounded-full border border-line bg-surface px-3.5 py-1.5 text-left text-meta text-ink-2 shadow-hairline hover:bg-field"
          onClick={() => sendToCapSheet(side)}
        >
          Send {abbr} to the working scenario → cap sheet & planner
        </button>
      )}
    </div>
  );
}
