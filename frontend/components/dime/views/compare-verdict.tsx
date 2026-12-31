import type { ComparePlayer } from "./compare-types";
import { metricCountNoun } from "./compare-metrics";
import { comparisonLabels, PlayerSlotDot } from "./compare-slots";

function leadPhrase(names: string[], count: number, total: number) {
  const metrics = metricCountNoun(total);
  if (names.length === 1) return <><span className="font-semibold">{names[0]}</span> leads <span className="tabular-nums">{count}</span> of <span className="tabular-nums">{total}</span> {metrics}</>;
  if (names.length === 2) return <><span className="font-semibold">{names[0]}</span> and <span className="font-semibold">{names[1]}</span> each lead <span className="tabular-nums">{count}</span> of <span className="tabular-nums">{total}</span> {metrics}</>;
  return <>Season metrics are split</>;
}

export function CompareVerdict({ players, metricLeadCounts, comparableMetricCount, tiedMetricCount }: {
  players: ComparePlayer[];
  metricLeadCounts: number[];
  comparableMetricCount: number;
  tiedMetricCount: number;
}) {
  const highestLeadCount = Math.max(0, ...metricLeadCounts);
  const leaders = metricLeadCounts.map((count, index) => ({ count, index })).filter(entry => entry.count === highestLeadCount);
  const uniqueLeader = leaders.length === 1 ? leaders[0] : null;
  const labels = comparisonLabels(players.map(player => player.name));
  const leaderNames = leaders.map(entry => labels[entry.index]).filter(Boolean);
  const leaderIndexes = new Set(leaders.map(entry => entry.index));
  const ranked = players
    .map((player, index) => ({ player, index, count: metricLeadCounts[index] ?? 0 }))
    .filter(entry => !leaderIndexes.has(entry.index))
    .sort((a, b) => b.count - a.count || a.index - b.index);
  const metricNoun = metricCountNoun(comparableMetricCount);
  const leaderText = leaderNames.length === 1
    ? `${leaderNames[0]} leads ${highestLeadCount} of ${comparableMetricCount} ${metricNoun}`
    : leaderNames.length === 2
      ? `${leaderNames[0]} and ${leaderNames[1]} each lead ${highestLeadCount} of ${comparableMetricCount} ${metricNoun}`
      : "Season metrics are split";
  const trailingText = ranked.map(entry => `${labels[entry.index]} ${entry.count}`).join(", ");
  const tiedText = tiedMetricCount > 0 ? `, ${tiedMetricCount} ${metricCountNoun(tiedMetricCount)} tied` : "";
  const ariaLabel = `${leaderText}${trailingText ? `. ${trailingText}` : ""}${tiedText}`;
  return (
    <p className="mb-4 flex flex-wrap items-baseline gap-x-4 gap-y-1" role="group" aria-label={ariaLabel}>
      <span className="flex min-w-0 items-baseline gap-2 text-ui leading-snug text-ink">
        {uniqueLeader ? <PlayerSlotDot index={uniqueLeader.index} className="relative top-[-1px]" /> : null}
        <span>{leadPhrase(leaderNames, highestLeadCount, comparableMetricCount)}</span>
      </span>
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 text-meta leading-snug text-ink-3">
        {ranked.map((entry) => (
          <span key={entry.player.player_id} className="flex min-w-0 items-baseline gap-2">
            <PlayerSlotDot index={entry.index} className="relative top-[-1px]" />
            <span className="wrap-anywhere text-ink-2">{labels[entry.index]} <span className="tabular-nums">{entry.count}</span></span>
          </span>
        ))}
        {tiedMetricCount > 0 && <span className="whitespace-nowrap"><span className="tabular-nums">{tiedMetricCount}</span> {metricCountNoun(tiedMetricCount)} tied</span>}
      </span>
    </p>
  );
}
