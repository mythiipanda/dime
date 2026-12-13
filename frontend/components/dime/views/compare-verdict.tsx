import { Fragment } from "react";
import type { ComparePlayer } from "./compare-types";
import { metricCountNoun } from "./compare-metrics";
import { PlayerSlotDot, shortPlayerName } from "./compare-slots";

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
  const leaderNames = leaders.map(entry => shortPlayerName(players[entry.index]?.name ?? "")).filter(Boolean);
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
  const trailingText = ranked.map(entry => `${shortPlayerName(entry.player.name)} ${entry.count}`).join(", ");
  const tiedText = tiedMetricCount > 0 ? `, ${tiedMetricCount} ${metricCountNoun(tiedMetricCount)} tied` : "";
  const ariaLabel = `${leaderText}${trailingText ? `. ${trailingText}` : ""}${tiedText}`;
  return (
    <p className="mb-4 flex flex-wrap items-baseline gap-x-4 gap-y-1" role="group" aria-label={ariaLabel}>
      <span className="flex min-w-0 items-baseline gap-1.5 text-ui leading-snug text-ink">
        {uniqueLeader ? <PlayerSlotDot index={uniqueLeader.index} className="relative top-[-1px]" /> : null}
        <span>{leadPhrase(leaderNames, highestLeadCount, comparableMetricCount)}</span>
      </span>
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-1 text-meta leading-snug text-ink-3">
        {ranked.map((entry, entryIndex) => (
          <Fragment key={entry.player.player_id}>
            {entryIndex > 0 && <span aria-hidden="true" className="text-ink-3">{" · "}</span>}
            <span className="flex min-w-0 items-baseline gap-1.5">
              <PlayerSlotDot index={entry.index} className="relative top-[-1px]" />
              <span className="truncate text-ink-2">{shortPlayerName(entry.player.name)} <span className="tabular-nums">{entry.count}</span></span>
            </span>
          </Fragment>
        ))}
        {tiedMetricCount > 0 && <span className="whitespace-nowrap"><span aria-hidden="true">{" · "}</span><span className="tabular-nums">{tiedMetricCount}</span> {metricCountNoun(tiedMetricCount)} tied</span>}
      </span>
    </p>
  );
}
