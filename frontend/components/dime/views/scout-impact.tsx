import { InfoIcon } from "@phosphor-icons/react/dist/ssr/Info";
import { cn } from "@/lib/utils";
import { formatSignedNumber } from "@/lib/numeric-semantics";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { RotationPlayer, ScoutModel } from "./scout-data";

function impactNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function signed(value: number) {
  return formatSignedNumber(value, 1);
}

function rotationImpactPlayers(tiers: ScoutModel["rotationTiers"]): RotationPlayer[] {
  return [...tiers.core, ...tiers.bench, ...tiers.fringe]
    .filter((player) => impactNumber(player.floorprint) != null)
    .sort((a, b) => (impactNumber(b.floorprint) ?? 0) - (impactNumber(a.floorprint) ?? 0))
    .slice(0, 5);
}

function reliabilityText(value: unknown): string {
  const reliability = impactNumber(value);
  if (reliability == null) return "Lineup reliability —";
  const percent = Math.round(reliability * 100);
  return reliability < 0.4 ? `Low lineup reliability ${percent}%` : `Lineup reliability ${percent}%`;
}

function impactLimit(players: RotationPlayer[]) {
  let largest = 0;
  for (const player of players) {
    for (const raw of [player.floorprint, player.floorprint_offense, player.floorprint_defense]) {
      const value = impactNumber(raw);
      if (value != null) largest = Math.max(largest, Math.abs(value));
    }
  }
  return Math.max(5, Math.ceil((largest * 1.15) / 5) * 5);
}

type ImpactSegment = {
  key: "offense" | "defense";
  value: number;
  left: number;
  width: number;
};

function contributionSegments(offense: number | null, defense: number | null, limit: number): ImpactSegment[] {
  let positiveCursor = 0;
  let negativeCursor = 0;
  const parts = [
    { key: "offense" as const, value: offense },
    { key: "defense" as const, value: defense },
  ];
  return parts.flatMap((part) => {
    const value = part.value;
    if (value == null || value === 0) return [];
    const width = (Math.abs(value) / (limit * 2)) * 100;
    if (value > 0) {
      const left = 50 + positiveCursor;
      positiveCursor += width;
      return [{ key: part.key, value, left, width }];
    }
    const left = 50 - negativeCursor - width;
    negativeCursor += width;
    return [{ key: part.key, value, left, width }];
  });
}

function ImpactSplitMeter({ name, total, offense, defense, limit }: { name: string; total: number | null; offense: number | null; defense: number | null; limit: number }) {
  const segments = contributionSegments(offense, defense, limit);
  if (segments.length === 0) return <div className="text-meta leading-4 text-ink-3">-</div>;
  const valueText = (value: number | null) => value == null ? "unavailable" : signed(value);
  const label = `${name} impact decomposition: offense ${valueText(offense)}, defense ${valueText(defense)}, total ${valueText(total)} points per 100 possessions versus average`;
  return (
    <div className="min-w-0">
      <div className="relative h-2.5 overflow-hidden bg-inset" role="img" aria-label={label}>
        {segments.map((segment) => (
          <span
            key={segment.key}
            aria-hidden="true"
            className={cn("absolute inset-y-0", segment.key === "offense" ? "bg-ink" : "bg-ink/40")}
            style={{ left: `${segment.left}%`, width: `${segment.width}%` }}
          />
        ))}
        <span aria-hidden="true" className="absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 bg-ink-2" />
      </div>
      <div className="mt-1 flex items-center justify-between gap-2 whitespace-nowrap text-meta leading-4 tabular-nums text-ink-2">
        <span>Offense {offense == null ? "-" : signed(offense)}</span>
        <span>Defense {defense == null ? "-" : signed(defense)}</span>
      </div>
    </div>
  );
}

function ImpactLegend({ limit }: { limit: number }) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-meta leading-4 text-ink-2">
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="inline-block size-2 bg-ink" />
        Offense
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="inline-block size-2 bg-ink/40" />
        Defense
      </span>
      <span className="tabular-nums text-ink-3">Shared scale {formatSignedNumber(-limit, 0)} to {formatSignedNumber(limit, 0)}</span>
    </div>
  );
}

function ImpactRow({ player, limit }: { player: RotationPlayer; limit: number }) {
  const name = String(player.PLAYER ?? "?");
  const impact = impactNumber(player.floorprint);
  const offense = impactNumber(player.floorprint_offense);
  const defense = impactNumber(player.floorprint_defense);
  const box = impactNumber(player.floorprint_box);
  const lineup = impactNumber(player.floorprint_lineup);
  const reliability = impactNumber(player.lineup_reliability);
  return (
    <div className="grid gap-x-5 gap-y-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[minmax(8rem,1fr)_minmax(9rem,10rem)_3rem]">
      <div className="min-w-0">
        <span className="block break-words text-ui font-bold leading-5 text-ink">{name}</span>
        <span className="mt-0.5 block text-meta leading-4">
          <span className={reliability != null && reliability < 0.4 ? "text-orange" : "text-ink-2"}>{reliabilityText(player.lineup_reliability)}</span>
        </span>
        <span className="mt-0.5 block text-meta leading-4 text-ink-3">
          Blend: box score {box == null ? "-" : signed(box)} · lineup impact {lineup == null ? "-" : signed(lineup)}
        </span>
      </div>
      <ImpactSplitMeter name={name} total={impact} offense={offense} defense={defense} limit={limit} />
      <div className="tabular-nums sm:self-center sm:text-right">
        <span className="block text-ui font-bold leading-5 text-ink">{impact == null ? "-" : signed(impact)}</span>
      </div>
    </div>
  );
}

function ImpactMethodology() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded-control px-1.5 py-0.5 text-meta font-bold text-ink-3 transition-colors duration-150 hover:bg-field hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink"
        >
          <InfoIcon className="size-3.5" aria-hidden="true" />
          Method
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label="How Floorprint is measured" className="w-80 max-w-[92vw]">
        <h3 className="text-ui font-bold text-ink">How Floorprint is measured</h3>
        <p className="text-meta leading-5 text-ink-2">Floorprint blends box-score and lineup evidence into net point impact per 100 possessions versus an average player. Offense plus defense equals the total, and positive defense helps.</p>
        <p className="text-meta leading-5 text-ink-2">Reliability rises with lineup possessions; low percentages are noisier.</p>
      </PopoverContent>
    </Popover>
  );
}

export function RotationImpactPanel({ tiers }: { tiers: ScoutModel["rotationTiers"] }) {
  const players = rotationImpactPlayers(tiers);
  if (players.length === 0) return null;
  const proxyLineup = players.some((player) => player.lineup_component_source === "onoff_proxy");
  const limit = impactLimit(players);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p className="text-meta leading-5 text-ink-3">Net point impact per 100 possessions versus an average player</p>
        <ImpactMethodology />
      </div>
      <ImpactLegend limit={limit} />
      <div className="mt-4 hidden grid-cols-[minmax(8rem,1fr)_minmax(9rem,10rem)_3rem] gap-x-5 text-meta font-bold leading-4 text-ink-3 sm:grid">
        <span>Player</span>
        <span>Offense + defense</span>
        <span className="text-right">Total</span>
      </div>
      <div className="mt-1 divide-y divide-line">
        {players.map((player, index) => <ImpactRow key={`${String(player.PLAYER ?? "?")}-${index}`} player={player} limit={limit} />)}
      </div>
      {proxyLineup ? <p className="mt-3 text-meta leading-5 text-ink-2">Some lineup inputs use current-season on/off results instead of detailed possession data, so they are noisier.</p> : null}
    </div>
  );
}
