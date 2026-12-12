import { DataBar, DataBarScale, type DataBarDomain } from "@/components/ds/DataBar";
import { cn } from "@/lib/utils";
import { formatFactorValue } from "@/lib/four-factors";
import { formatSignedNumber } from "@/lib/numeric-semantics";
import type { ScoutModel } from "./scout-data";
import { signedDataBar, signedDataTone } from "./scout-tones";

function formatSigned(value: number) {
  return formatSignedNumber(value, 1);
}

const FACTOR_LABELS = {
  efg_pct: "eFG%",
  tov_pct: "TOV%",
  oreb_pct: "OREB%",
  ftr: "FTr",
} as const;
type FactorKey = keyof typeof FACTOR_LABELS;
type FactorDirection = "high" | "low";
const FACTOR_KEYS = Object.keys(FACTOR_LABELS) as FactorKey[];

const FACTOR_OFFENSE_DIRECTIONS: Record<FactorKey, FactorDirection> = {
  efg_pct: "high",
  tov_pct: "low",
  oreb_pct: "high",
  ftr: "high",
};


function finiteFactor(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function directionalFactorDelta(key: FactorKey, offense: number | null, defense: number | null) {
  if (offense == null || defense == null) return null;
  const delta = FACTOR_OFFENSE_DIRECTIONS[key] === "high" ? offense - defense : defense - offense;
  return delta * 100;
}

function factorGapLabel(delta: number | null) {
  if (delta == null) return "-";
  const rounded = Math.round(delta * 10) / 10;
  if (rounded === 0) return "Even";
  return formatSigned(rounded);
}

function factorSummary(label: string, offense: number | null, defense: number | null, delta: number | null) {
  const base = `${label}: offense ${formatFactorValue(offense)}, defense ${formatFactorValue(defense)}`;
  if (delta == null) return `${base}; difference unavailable`;
  const rounded = Math.round(delta * 10) / 10;
  if (rounded === 0) return `${base}; offense and defense are even`;
  return `${base}; ${rounded > 0 ? "offense" : "defense"} stronger by ${Math.abs(rounded).toFixed(1)} percentage points`;
}

const FACTOR_GRID = "grid-cols-[3rem_3.25rem_minmax(2.5rem,1fr)_3.25rem_2.75rem] sm:grid-cols-[3.5rem_3.75rem_minmax(4rem,1fr)_3.75rem_3rem]";

export function FactorsComparison({ factors, team }: { factors: NonNullable<ScoutModel["factors"]>; team?: string }) {
  const { offense, defense } = factors;
  const rows = FACTOR_KEYS.map((key) => {
    const off = finiteFactor(offense[key]);
    const def = finiteFactor(defense[key]);
    return { key, label: FACTOR_LABELS[key], offense: off, defense: def, delta: directionalFactorDelta(key, off, def) };
  });
  const largestDelta = rows.reduce((largest, row) => Math.max(largest, Math.abs(row.delta ?? 0)), 0);
  const limit = Math.max(5, Math.ceil(largestDelta * 1.25));
  const domain: DataBarDomain = [-limit, limit];
  return (
    <div role="group" aria-label={`Four factors${team ? ` for ${team}` : ""} on defense and offense, with the gap between the two`}>
      <div className="grid gap-y-2.5">
        <div className={cn("grid items-end gap-x-2 sm:gap-x-3", FACTOR_GRID)}>
          <span className="text-meta font-bold leading-none text-ink-3">Factor</span>
          <span className="text-right text-meta font-bold leading-none text-ink-3">Defense</span>
          <span className="min-w-0">
            <DataBarScale domain={domain} signed showMidpoint={false} format={(value) => formatSignedNumber(value, 0)} unit="pp" className="w-full" />
          </span>
          <span className="text-right text-meta font-bold leading-none text-ink-3">Offense</span>
          <span className="text-right text-meta font-bold leading-none text-ink-3">Gap</span>
        </div>
        {rows.map((row) => (
          <div key={row.key} className={cn("grid items-center gap-x-2 sm:gap-x-3", FACTOR_GRID)}>
            <span className="text-ui text-ink">{row.label}</span>
            <span className="text-right text-ui tabular-nums text-ink-2">{formatFactorValue(row.defense)}</span>
            <span className="min-w-0 py-1">
              <DataBar
                value={row.delta}
                domain={domain}
                signed
                tone="ink"
                size="dense"
                trackClassName="h-1.5 bg-line"
                barClassName={signedDataBar(row.delta)}
                baselineClassName="w-[2px] -translate-x-1/2"
                labelPosition="hidden"
                className="w-full"
                ariaLabel={factorSummary(row.label, row.offense, row.defense, row.delta)}
              />
            </span>
            <span className="text-right text-ui tabular-nums text-ink-2">{formatFactorValue(row.offense)}</span>
            <span className={cn("text-right text-ui tabular-nums", signedDataTone(row.delta))}>{factorGapLabel(row.delta)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
