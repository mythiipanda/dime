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
    <div className="mb-2 max-w-full overflow-x-auto border-b border-line">
      <div className="flex w-full min-w-max items-stretch divide-x divide-line/40">
        {players.map((player, index) => {
          const seasons = (player.arc.rows ?? []).map(row => seasonLabel(row.season)).reverse();
          return (
            <div key={player.player_id} className="group flex min-w-0 flex-1 items-center gap-3 px-5 py-2 first:pl-0">
              <CompareHeadshot id={player.player_id} name={player.name} team={player.season_line.row?.team ?? ""} slotIndex={index} className="h-11 w-14 rounded-md" />
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 truncate text-ui font-bold leading-tight text-ink"><PlayerSlotDot index={index} />{player.name}</p>
                <p className="mt-1 flex items-center whitespace-nowrap text-meta leading-none text-ink-3">
                  {player.season_line.row && <>{player.season_line.row.team} · age {player.season_line.row.age}</>}
                </p>
              </div>
              <span className="relative flex shrink-0 items-center self-center">
                <select aria-label={`${player.name} season`} value={player.season} onChange={event => onSetSeason(player.player_id, event.target.value)} className="cursor-pointer appearance-none bg-transparent py-1 pl-1 pr-4 text-meta leading-none text-ink-3 transition-colors duration-150 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink">
                  {!seasons.includes(player.season) && <option value={player.season}>{player.season}</option>}
                  {seasons.map(label => <option key={label} value={label}>{label}</option>)}
                </select>
                <ChevronDown aria-hidden="true" size={11} className="pointer-events-none absolute right-0 top-1/2 -translate-y-1/2 text-ink-3" />
              </span>
              <span className="flex shrink-0 items-center">
                <Button size="icon" variant="quiet" aria-label={`Remove ${player.name}`} title={`Remove ${player.name}`} className="size-7 shrink-0 text-ink-3 opacity-0 transition-opacity duration-150 hover:text-ink focus-visible:opacity-100 group-hover:opacity-100" onClick={() => onRemovePick(player.player_id)}><X size={13} aria-hidden="true" /></Button>
              </span>
            </div>
          );
        })}
        <div className="flex w-52 shrink-0 items-center pl-4">
          <PlayerSearch id="compare-player-search" onPick={onAddPick} disabled={picksFull} placeholder="Add player…" />
        </div>
      </div>
    </div>
  );
}
