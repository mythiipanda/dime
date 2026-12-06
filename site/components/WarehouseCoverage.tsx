const COVERAGE_ROWS = [
  {
    dataset: "Player and team seasons",
    window: "1946-47 to 2025-26",
    grain: "Season totals, per-100, advanced efficiency",
  },
  {
    dataset: "Game logs, shots, lineups, standings",
    window: "2009-10 to 2025-26",
    grain: "Game, shot coordinate, 5-man stint",
  },
  {
    dataset: "Play-by-play possessions",
    window: "2020-21 to 2024-25",
    grain: "Possession event and on-court lineups",
  },
  {
    dataset: "RAPTOR impact estimates",
    window: "1976-77 to 2025-26",
    grain: "Offensive, defensive, and total WAR",
  },
  {
    dataset: "Salaries and 2026-27 CBA rules",
    window: "1984-85 to 2026-27",
    grain: "Player contracts, aprons, exceptions, holds",
  },
  {
    dataset: "Draft history and pick ownership",
    window: "1947 to 2032",
    grain: "Selections, protections, future pick swaps",
  },
];

export function WarehouseCoverage() {
  return (
    <section id="warehouse" className="border-t border-line py-16 sm:py-24">
      <div className="max-w-3xl">
        <h2 className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl sm:leading-[1.12]">
          One local DuckDB warehouse.{" "}
          <span className="text-ink-2">Honest about where coverage stops.</span>
        </h2>
        <p className="mt-4 text-[15px] leading-relaxed text-ink-2">
          Everything lives in a single checksum-verified 1.54 GB DuckDB file on your machine. Nothing writes to the warehouse at answer time, and gaps outside these windows are flagged explicitly.
        </p>
      </div>

      <div className="mt-8 overflow-x-auto rounded-2xl border border-line bg-surface">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-line bg-inset text-xs text-ink-2">
              <th className="px-5 py-3 font-semibold">Dataset</th>
              <th className="px-5 py-3 font-semibold">Coverage window</th>
              <th className="px-5 py-3 font-semibold">Warehouse grain</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {COVERAGE_ROWS.map((row) => (
              <tr key={row.dataset} className="hover:bg-hover/60">
                <td className="px-5 py-3.5 font-semibold text-ink">{row.dataset}</td>
                <td className="px-5 py-3.5 text-ink tabular-nums">{row.window}</td>
                <td className="px-5 py-3.5 text-ink-2">{row.grain}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
