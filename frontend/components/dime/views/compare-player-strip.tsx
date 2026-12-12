import { ChevronDown, X } from "lucide-react";
import { Button } from "../../ds/Button";
import PlayerSearch from "../PlayerSearch";
import type { ComparePlayer, ResolvePlayer } from "./compare-types";
import { CompareHeadshot } from "./compare-headshot";
import { PlayerSlotDot } from "./compare-slots";

const seasonLabel = (endYear: number) => `${endYear - 1}-${String(endYear % 100).padStart(2, "0")}`;

export function ComparePlayerStrip({ players, picksFull, onSetSeason, onRemovePick, onAddPick }: {
  players: ComparePlayer[];
  picksFull: boolean;
  onSetSeason: (id: number, season: string) => void;
  onRemovePick: (id: number) => void;
  onAddPick: (player: ResolvePlayer) => void;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line pb-3">
      {players.map((player, index) => {
        const seasons = (player.arc.rows ?? []).map(row => seasonLabel(row.season)).reverse();
        return (
          <div key={player.player_id} className="flex min-w-0 items-center gap-2.5">
            <CompareHeadshot id={player.player_id} name={player.name} team={player.season_line.row?.team ?? ""} slotIndex={index} className="h-11 w-14 rounded-md" />
            <div className="min-w-0 max-w-[13rem]">
              <p className="flex items-center gap-1.5 truncate text-ui font-bold leading-tight text-ink"><PlayerSlotDot index={index} />{player.name}</p>
              <p className="mt-1 flex items-center gap-1.5 whitespace-nowrap text-meta leading-none text-ink-3">
                {player.season_line.row && <span>{player.season_line.row.team} · age {player.season_line.row.age}</span>}
                {player.season_line.row && <span aria-hidden="true">{" · "}</span>}
                <span className="relative inline-flex items-center">
                  <select aria-label={`${player.name} season`} value={player.season} onChange={event => onSetSeason(player.player_id, event.target.value)} className="cursor-pointer appearance-none bg-transparent py-0.5 pl-0 pr-3.5 text-meta leading-none text-ink-3 transition-colors duration-150 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink">
                    {!seasons.includes(player.season) && <option value={player.season}>{player.season}</option>}
                    {seasons.map(label => <option key={label} value={label}>{label}</option>)}
                  </select>
                  <ChevronDown aria-hidden="true" size={11} className="pointer-events-none absolute right-0 top-1/2 -translate-y-1/2 text-ink-3" />
                </span>
              </p>
            </div>
            <Button size="icon" variant="quiet" aria-label={`Remove ${player.name}`} title={`Remove ${player.name}`} className="size-7 shrink-0 text-ink-3 transition-colors duration-150 hover:text-ink" onClick={() => onRemovePick(player.player_id)}><X size={13} aria-hidden="true" /></Button>
          </div>
        );
      })}
      <div className="w-52 min-w-[10rem] max-w-full">
        <PlayerSearch id="compare-player-search" onPick={onAddPick} disabled={picksFull} placeholder="Add player…" />
      </div>
    </div>
  );
}
