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
    <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
      {players.map((player, index) => {
        const seasons = [...new Set((player.arc.rows ?? []).map(row => seasonLabel(row.season)).reverse())];
        return (
          <div key={player.player_id} className="relative flex min-w-0 items-center gap-2.5 rounded-2xl border border-line bg-surface px-2 py-1.5">
            <CompareHeadshot id={player.player_id} name={player.name} team={player.season_line.row?.team ?? ""} slotIndex={index} className="h-10 w-12 rounded-control" />
            <div className="min-w-0 flex-1 pr-12 sm:pr-9">
              <p className="flex min-w-0 items-center gap-1.5 text-ui font-bold leading-tight text-ink"><PlayerSlotDot index={index} /><span className="min-w-0 truncate">{player.name}</span></p>
              <p className="mt-1 flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap text-meta leading-none text-ink-3">
                {player.season_line.row && <span className="shrink-0">{player.season_line.row.team} · age {player.season_line.row.age}</span>}
                {player.season_line.row && <span aria-hidden="true">{" · "}</span>}
                <span className="relative inline-flex shrink-0 items-center">
                  <select aria-label={`${player.name} season`} value={player.season} onChange={event => onSetSeason(player.player_id, event.target.value)} className="cursor-pointer appearance-none bg-transparent py-0.5 pl-0 pr-3.5 text-meta leading-none text-ink-3 transition-colors duration-150 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink">
                    {!seasons.includes(player.season) && <option value={player.season}>{player.season}</option>}
                    {seasons.map(label => <option key={label} value={label}>{label}</option>)}
                  </select>
                  <ChevronDown aria-hidden="true" size={11} className="pointer-events-none absolute right-0 top-1/2 -translate-y-1/2 text-ink-3" />
                </span>
              </p>
            </div>
            <Button size="icon" variant="quiet" aria-label={`Remove ${player.name}`} title={`Remove ${player.name}`} className="absolute right-1 top-1/2 size-7 -translate-y-1/2 text-ink-3 transition-colors duration-150 hover:text-ink" onClick={() => onRemovePick(player.player_id)}><X size={13} aria-hidden="true" /></Button>
          </div>
        );
      })}
      {!picksFull && (
        <div className="min-w-0">
          <PlayerSearch
            id="compare-player-search"
            wide
            onPick={onAddPick}
            placeholder="Add player…"
            triggerClassName="h-14 rounded-control border-line bg-surface px-3 shadow-none"
            inputClassName="h-14"
          />
        </div>
      )}
    </div>
  );
}
