import { Fragment } from "react";
import { DataBar } from "../../ds/DataBar";
import type { ComparePlayer, SeasonLine } from "./compare-types";
import { comparisonLabels, playerSlotColor, PlayerSlotDot } from "./compare-slots";
import { formatSignedNumber } from "@/lib/numeric-semantics";

export const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

const METRIC_SCALE_CEILINGS: Partial<Record<keyof SeasonLine, number>> = {
  gp: 82,
  mpg: 40,
  ppg: 36,
  rpg: 16,
  apg: 13,
  spg: 3,
  bpg: 4,
  fg_pct: 1,
  fg3_pct: 1,
  ft_pct: 1,
  ts_pct: 1,
  usg_pct: 1,
  off_rating: 135,
  def_rating: 135,
  net_rating: 20,
  floorprint: 10,
  floorprint_offense: 8,
  floorprint_defense: 8,
};

function metricScaleCeiling(key: keyof SeasonLine): number {
  return METRIC_SCALE_CEILINGS[key] ?? 1;
}

export function metricComparison(values: unknown[], direction: "higher" | "lower" = "higher") {
  const numeric = values
    .map((value, index) => ({ value: typeof value === "number" ? value : Number.NaN, index }))
    .filter(entry => Number.isFinite(entry.value));
  if (numeric.length < 2) return null;
  numeric.sort((a, b) => direction === "lower" ? a.value - b.value : b.value - a.value);
  const [best, next] = numeric;
  const margin = Math.abs(best.value - next.value);
  return { leaderIndex: best.index, margin, tied: margin < 0.000001 };
}

function metricMarginLabel(key: keyof SeasonLine, margin: number) {
  if (key.endsWith("_pct")) return `${(margin * 100).toFixed(1)} pp`;
  if (key === "gp") return margin.toFixed(0);
  return margin.toFixed(1);
}

export function metricCountNoun(count: number) {
  return count === 1 ? "metric" : "metrics";
}

function zeroAnchoredValueDomain(values: (number | null)[], key: keyof SeasonLine): [number, number] {
  const ceiling = metricScaleCeiling(key);
  const present = values.filter((value): value is number => value != null);
  if (present.length === 0) return [0, ceiling];
  const max = Math.max(...present);
  const min = Math.min(...present);
  const hi = Math.max(ceiling, max + Math.max(Math.abs(max) * 0.02, ceiling * 0.02));
  if (min >= 0) return [0, hi];
  const lo = min - Math.max(Math.abs(min) * 0.05, hi * 0.02);
  return [lo, hi];
}

type MetricEntry = { value: unknown; formatted: string };

function metricNumericValues(entries: MetricEntry[]): (number | null)[] {
  return entries.map(entry => (typeof entry.value === "number" && Number.isFinite(entry.value) ? entry.value : null));
}

function metricScaleLabel(domain: [number, number], fmtTick: (value: number) => string): string {
  const scaleTick = (value: number) => fmtTick(value).replace(/\.0(\D*)$/, "$1");
  return `${scaleTick(domain[0])}–${scaleTick(domain[1])}`;
}

function PairedMetricBars({
  entries,
  playerNames,
  labels,
  leaderIndex,
  tied,
  emphasis,
  domain,
  metricLabel,
  marginLabel,
}: {
  entries: MetricEntry[];
  playerNames: string[];
  labels: string[];
  leaderIndex: number | null;
  tied: boolean;
  emphasis?: boolean;
  domain: [number, number];
  metricLabel: string;
  marginLabel?: string | null;
}) {
  const numericValues = metricNumericValues(entries);
  const signed = domain[0] < 0;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(3.5rem,6.5rem)_minmax(0,1fr)_auto_auto] items-center gap-2 sm:grid-cols-[minmax(5rem,7rem)_minmax(0,1fr)_auto_auto] xl:grid-cols-[minmax(7rem,9rem)_minmax(0,1fr)_auto_auto]">
      {entries.map((entry, index) => {
        const leader = leaderIndex != null && !tied && leaderIndex === index;
        const playerName = playerNames[index] ?? `Player ${index + 1}`;
        return (
          <Fragment key={index}>
            <span className="flex min-w-0 items-center gap-1" title={playerName}>
              <PlayerSlotDot index={index} />
              <span className={`wrap-anywhere text-meta leading-tight ${leader ? "font-bold text-ink-2" : "text-ink-3"}`}>{labels[index] ?? playerName}</span>
            </span>
            <DataBar
              value={numericValues[index]}
              domain={domain}
              anchor="left"
              signed={signed}
              tone="team"
              color={playerSlotColor(index)}
              trackClassName="h-2"
              className="w-full min-w-0"
              labelPosition="hidden"
              ariaLabel={`${playerName} ${metricLabel}`}
            />
            <span className={`whitespace-nowrap text-right tabular-nums leading-none ${emphasis ? "text-ui" : "text-meta"} ${leader ? "font-bold text-ink" : emphasis ? "text-ink" : "text-ink-2"}`}>
              <span className="sr-only">{playerName} </span>
              {entry.formatted}
            </span>
            <span className="whitespace-nowrap text-right text-meta tabular-nums leading-none text-ink-3" title={leader && marginLabel ? `Leads by ${marginLabel}` : undefined}>
              {leader && marginLabel ? `+${marginLabel}` : ""}
            </span>
          </Fragment>
        );
      })}
    </div>
  );
}

export type MetricDef = { key: keyof SeasonLine; label: string; definition: string; group: string; primary?: boolean; fmt: (v: number) => string; direction?: "higher" | "lower" };

export const METRICS: MetricDef[] = [
  { key: "ppg", label: "PTS", definition: "Points per game.", group: "Volume", primary: true, fmt: v => v.toFixed(1) },
  { key: "rpg", label: "REB", definition: "Rebounds per game.", group: "Volume", fmt: v => v.toFixed(1) },
  { key: "apg", label: "AST", definition: "Assists per game.", group: "Volume", fmt: v => v.toFixed(1) },
  { key: "spg", label: "STL", definition: "Steals per game.", group: "Volume", fmt: v => v.toFixed(1) },
  { key: "bpg", label: "BLK", definition: "Blocks per game.", group: "Volume", fmt: v => v.toFixed(1) },
  { key: "usg_pct", label: "USG%", definition: "Estimated share of team plays a player finishes with a shot, free throws or a turnover while on the floor.", group: "Volume", fmt: pct },
  { key: "ts_pct", label: "TS%", definition: "True shooting percentage measures scoring efficiency across twos, threes and free throws.", group: "Shooting", primary: true, fmt: pct },
  { key: "fg_pct", label: "FG%", definition: "Field goals made divided by field goals attempted.", group: "Shooting", fmt: pct },
  { key: "fg3_pct", label: "3P%", definition: "Three-pointers made divided by three-pointers attempted.", group: "Shooting", fmt: pct },
  { key: "ft_pct", label: "FT%", definition: "Free throws made divided by free throws attempted.", group: "Shooting", fmt: pct },
  { key: "gp", label: "GP", definition: "Games played.", group: "Availability", fmt: v => String(v) },
  { key: "mpg", label: "MPG", definition: "Minutes per game.", group: "Availability", fmt: v => v.toFixed(1) },
  { key: "floorprint", label: "Floorprint", definition: "Estimated net impact per 100 possessions from box scores and lineup results.", group: "Impact", primary: true, fmt: v => formatSignedNumber(v, 1) },
  { key: "floorprint_offense", label: "Floorprint offense", definition: "Estimated points added on offense per 100 possessions.", group: "Impact", fmt: v => formatSignedNumber(v, 1) },
  { key: "floorprint_defense", label: "Floorprint defense", definition: "Estimated points prevented on defense per 100 possessions.", group: "Impact", fmt: v => formatSignedNumber(v, 1) },
  { key: "net_rating", label: "Net", definition: "Offensive rating minus defensive rating, in points per 100 possessions.", group: "Impact", fmt: v => formatSignedNumber(v, 1) },
  { key: "off_rating", label: "ORtg", definition: "Points scored per 100 possessions.", group: "Impact", fmt: v => v.toFixed(1) },
  { key: "def_rating", label: "DRtg", definition: "Points allowed per 100 possessions. Lower is better.", group: "Impact", fmt: v => v.toFixed(1), direction: "lower" },
];

export function formatSeasonMetric(player: ComparePlayer | undefined, metric: { key: keyof SeasonLine; fmt: (v: number) => string }) {
  const value = player?.season_line.row?.[metric.key];
  return value == null ? "-" : metric.fmt(Number(value));
}

export function MetricCompareRows({
  metricDefs,
  playerNames,
  entriesFor,
  valuesFor,
  showGroups,
}: {
  metricDefs: MetricDef[];
  playerNames: string[];
  entriesFor: (metric: MetricDef) => { value: unknown; formatted: string }[];
  valuesFor: (metric: MetricDef) => unknown[];
  showGroups: boolean;
}) {
  const labels = comparisonLabels(playerNames);
  return (
    <div className="grid min-w-0 gap-x-8 sm:grid-cols-2">
      {metricDefs.map((metric, metricIndex) => {
        const values = valuesFor(metric);
        const entries = entriesFor(metric);
        const comparison = metricComparison(values, metric.direction);
        const fmtTick = metric.key === "gp" ? (value: number) => String(Math.round(value)) : metric.fmt;
        const domain = zeroAnchoredValueDomain(metricNumericValues(entries), metric.key);
        const scaleLabel = metricScaleLabel(domain, fmtTick);
        const groupStart = showGroups && (metricIndex === 0 || metricDefs[metricIndex - 1].group !== metric.group);
        return (
          <Fragment key={metric.key}>
            {groupStart && (
              <div className={`sm:col-span-2 ${metricIndex === 0 ? "pt-0" : "pt-4"} pb-1`}>
                <span className={`block pt-2 text-meta font-bold leading-none text-ink-2 ${metricIndex === 0 ? "" : "border-t border-line-strong"}`}>{metric.group}</span>
              </div>
            )}
            <div className="min-w-0 px-1 py-2 transition-colors duration-150 hover:bg-hover/60">
              <div className="mb-2 flex items-baseline justify-between gap-3">
                <span className={`leading-tight ${metric.primary ? "font-bold text-ink" : "font-bold text-ink-2"}`}>{metric.label}</span>
                <span className="text-meta tabular-nums leading-none text-ink-3">{scaleLabel}</span>
              </div>
              <PairedMetricBars
                entries={entries}
                playerNames={playerNames}
                labels={labels}
                leaderIndex={comparison?.leaderIndex ?? null}
                tied={comparison?.tied ?? false}
                emphasis={metric.primary}
                domain={domain}
                metricLabel={metric.label}
                marginLabel={comparison != null && !comparison.tied ? metricMarginLabel(metric.key, comparison.margin) : null}
              />
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}
