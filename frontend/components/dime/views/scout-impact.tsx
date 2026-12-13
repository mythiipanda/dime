import { formatSignedNumber } from "@/lib/numeric-semantics";
import type { RotationPlayer, ScoutModel } from "./scout-data";
import { formatSigned, rotationNumber } from "./scout-panels";

function rotationImpactPlayers(tiers: ScoutModel["rotationTiers"]): RotationPlayer[] {
  return [...tiers.core, ...tiers.bench, ...tiers.fringe]
    .filter((player) => rotationNumber(player.floorprint) != null)
    .sort((a, b) => (rotationNumber(b.floorprint) ?? 0) - (rotationNumber(a.floorprint) ?? 0))
    .slice(0, 5);
}

function reliabilityText(value: unknown): string {
  const reliability = rotationNumber(value);
  if (reliability == null) return "Reliability —";
  const percent = Math.round(reliability * 100);
  return reliability < 0.4 ? `Low reliability ${percent}%` : `Reliability ${percent}%`;
}

export function RotationImpactPanel({ tiers }: { tiers: ScoutModel["rotationTiers"] }) {
  const players = rotationImpactPlayers(tiers);
  if (players.length === 0) return null;
  const proxyLineup = players.some((player) => player.lineup_component_source === "onoff_proxy");
  return (
    <div className="mt-5 border-t border-line pt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-meta font-bold uppercase tracking-widest text-ink-2">Floorprint</h3>
        <p className="text-meta text-ink-2">points per 100 possessions vs average · positive defense is good</p>
      </div>
      <div className="mt-3 divide-y divide-line">
        {players.map((player, index) => {
          const name = String(player.PLAYER ?? "?");
          const impact = rotationNumber(player.floorprint);
          const offense = rotationNumber(player.floorprint_offense);
          const defense = rotationNumber(player.floorprint_defense);
          const box = rotationNumber(player.floorprint_box);
          const lineup = rotationNumber(player.floorprint_lineup);
          const reliability = rotationNumber(player.lineup_reliability);
          return (
            <div key={`${name}-${index}`} className="grid grid-cols-1 gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_auto]">
              <div className="min-w-0">
                <span className="block break-words text-ui font-bold leading-5 text-ink">{name}</span>
                <span className="mt-0.5 block text-meta leading-4">
                  <span className={reliability != null && reliability < 0.4 ? "text-orange" : "text-ink-2"}>{reliabilityText(player.lineup_reliability)}</span>
                  {box != null ? <span className="text-ink-2"> · box {formatSigned(box)}</span> : null}
                  {lineup != null ? <span className="text-ink-2"> · lineup {formatSigned(lineup)}</span> : null}
                </span>
              </div>
              <div className="text-right tabular-nums">
                <span className="block text-ui font-bold leading-5 text-ink">{impact == null ? "-" : formatSigned(impact)}</span>
                <span className="block text-meta leading-4 text-ink-2">
                  Off {offense == null ? "-" : formatSigned(offense)} · Def {defense == null ? "-" : formatSigned(defense)}
                </span>
              </div>
            </div>
          );
        })}
      </div>
      {proxyLineup ? <p className="mt-2 text-meta leading-4 text-ink-2">Lineup input: on/off proxy, noisier than possession RAPM.</p> : null}
    </div>
  );
}

