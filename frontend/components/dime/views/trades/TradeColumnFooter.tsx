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
  tradeActive: boolean;
  showCapHandoff: boolean;
  setInventory: Dispatch<SetStateAction<TpeRow[]>>;
  setManualEntry: Dispatch<SetStateAction<ManualEntry | null>>;
  sendToCapSheet: (side: number) => void;
};

function ExceptionEntryForm({
  side,
  abbr,
  entry,
  setInventory,
  setManualEntry,
}: {
  side: number;
  abbr: string;
  entry: ManualEntry;
  setInventory: Dispatch<SetStateAction<TpeRow[]>>;
  setManualEntry: Dispatch<SetStateAction<ManualEntry | null>>;
}) {
  return (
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
        className="h-8 w-20 rounded-full border border-line bg-field px-2 text-meta text-ink max-md:min-h-11 max-md:text-base"
        inputMode="decimal"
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
  );
}

function exceptionKindLabel(kind: string | undefined) {
  if (kind === "sign_and_trade") return "sign-and-trade";
  return "ordinary";
}

function ExceptionInventoryRow({
  row,
  index,
  setInventory,
}: {
  row: TpeRow;
  index: number;
  setInventory: Dispatch<SetStateAction<TpeRow[]>>;
}) {
  const kindLabel = exceptionKindLabel(row.kind);
  return (
    <div className="flex items-center justify-between gap-2 text-meta text-ink-2">
      <span>
        {money(row.amount / 1_000_000)} {kindLabel} exception
        <span className="ml-1 text-ink-3">
          {exactnessLabel(row.exactness ?? "user_declared")}
        </span>
      </span>
      <button
        type="button"
        className="inline-flex size-7 shrink-0 items-center justify-center rounded-full text-meta text-ink-3 transition-colors hover:bg-hover hover:text-red focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
        onClick={() =>
          setInventory((rows) =>
            rows.filter((_, at) => at !== index),
          )
        }
        aria-label={`Remove ${money(row.amount / 1_000_000)} exception`}
        title="Remove exception"
      >
        ×
      </button>
    </div>
  );
}

export function TradeColumnFooter({
  side,
  abbr,
  inventory,
  manualEntry,
  tradeActive,
  showCapHandoff,
  setInventory,
  setManualEntry,
  sendToCapSheet,
}: TradeColumnFooterProps) {
  const entry = manualEntry?.side === side ? manualEntry : null;
  const hasExceptionWorkspace = inventory.some((row) => row.team === abbr) || entry;
  const hasIdleExceptionAction = tradeActive && !inventory.some((row) => row.team === abbr) && !entry;
  if (!hasExceptionWorkspace && !hasIdleExceptionAction && !showCapHandoff) return null;
  if (!hasExceptionWorkspace) {
    const exceptionControl = hasIdleExceptionAction ? (
      <Button
        size="xs"
        variant="quiet"
        className="px-1 text-ink-3"
        onClick={() => setManualEntry({ side, amount: "" })}
        title="Exceptions use your own constructions or manual entry; the warehouse cannot derive them"
      >
        Add exception
      </Button>
    ) : <span />;
    const capControl = showCapHandoff ? (
      <Button
        size="xs"
        variant="quiet"
        className="px-1 text-accent-ink"
        onClick={() => sendToCapSheet(side)}
      >
        Send {abbr} to the cap sheet
      </Button>
    ) : <span />;
    return (
      <div className="shrink-0 border-t border-material-line px-4 py-1.5">
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-1">
          {side % 2 === 0 ? (
            <>{capControl}{exceptionControl}</>
          ) : (
            <>{exceptionControl}{capControl}</>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="shrink-0 space-y-2 border-t border-material-line px-4 py-2">
      {(inventory.some((row) => row.team === abbr) || entry) && (
        <div className="px-1 py-1 text-meta">
          <div className="text-meta font-medium text-ink-2">Trade exceptions</div>
          <div className="mt-1 space-y-1">
            {inventory.map(
              (row, index) =>
                row.team === abbr && (
                  <ExceptionInventoryRow key={index} row={row} index={index} setInventory={setInventory} />
                ),
            )}
            {entry ? (
              <ExceptionEntryForm
                side={side}
                abbr={abbr}
                entry={entry}
                setInventory={setInventory}
                setManualEntry={setManualEntry}
              />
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
      {showCapHandoff && (
        <div className={`flex ${side % 2 === 0 ? "justify-start" : "justify-end"}`}>
          <Button
            size="xs"
            variant="quiet"
            className="px-1 text-accent-ink"
            onClick={() => sendToCapSheet(side)}
          >
            Send {abbr} to the cap sheet
          </Button>
        </div>
      )}
    </div>
  );
}
