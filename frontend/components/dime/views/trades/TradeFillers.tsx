import type { CheckState, FillersState } from "./trade-types";
import { money } from "./trade-utils";

type TradeFillersProps = {
  side: number;
  multi: boolean;
  check: CheckState;
  fillers: FillersState;
  team: string;
  suggestFillers: (side: number) => void;
  addPlayer: (side: number, name: string) => void;
};

export function TradeFillers({
  side,
  multi,
  check,
  fillers,
  team,
  suggestFillers,
  addPlayer,
}: TradeFillersProps) {
  if (multi || side > 1) return null;
  const sideRows =
    check.state === "ok"
      ? side === 0
        ? check.rows.team_a
        : check.rows.team_b
      : null;
  const needs = sideRows
    ? Math.max(0, sideRows.outgoing_needed - sideRows.out)
    : 0;
  const active = fillers.state !== "idle" && fillers.side === side;
  if (needs <= 0) return null;
  return (
    <div className="space-y-1">
      {needs > 0 && !active && (
        <button
          type="button"
          className="flex h-7 items-center gap-2 rounded-full border border-line bg-surface px-2.5 text-meta transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
          aria-label={`${team} needs ${money(needs / 1_000_000)} more outgoing. Suggest fillers`}
          onClick={() => suggestFillers(side)}
        >
          <span className="font-medium text-ink-3">{team} needs {money(needs / 1_000_000)} more outgoing</span>
          <span className="font-bold text-ink">Suggest fillers</span>
        </button>
      )}
      {active && fillers.state === "loading" && (
        <div className="text-meta text-ink-3">Searching packages…</div>
      )}
      {active && fillers.state === "error" && (
        <div className="text-meta text-red">{fillers.error}</div>
      )}
      {active && fillers.state === "ok" && fillers.rows.length === 0 && (
        <div className="text-meta text-ink-3">No matching trade packages.</div>
      )}
      {active &&
        fillers.state === "ok" &&
        fillers.rows.map((row, index) => (
          <div
            key={index}
            className="flex items-center justify-between gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-meta"
          >
            <span className="min-w-0 truncate">
              <span className="text-ink">{row.players}</span>
              <span className="ml-2 text-meta text-ink-3">
                {money(row.package_salary / 1_000_000)}
                {row.legal ? "" : ", over limit"}
              </span>
            </span>
            <button
              type="button"
              className="h-7 shrink-0 rounded-full border border-line px-2.5 text-meta text-ink-2 transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
              onClick={() =>
                row.players
                  .split(",")
                  .map((name) => name.trim())
                  .filter(Boolean)
                  .forEach((name) => addPlayer(side, name))
              }
            >
              Add
            </button>
          </div>
        ))}
    </div>
  );
}
