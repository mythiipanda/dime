import { CaretDownIcon } from "@phosphor-icons/react/dist/ssr/CaretDown";
import { XIcon } from "@phosphor-icons/react/dist/ssr/X";
import { Button } from "../../ds/Button";
import PlayerSearch from "../PlayerSearch";
import type { ComparePlayer, Pick, ResolvePlayer } from "./compare-types";
import { CompareHeadshot } from "./compare-headshot";
import { PlayerSlotDot } from "./compare-slots";

const seasonLabel = (endYear: number) => `${endYear - 1}-${String(endYear % 100).padStart(2, "0")}`;

export type CompareStripSlot = {
  pick: Pick;
  player?: ComparePlayer;
};

export function ComparePlayerStrip({ players, slots, picksFull, onSetSeason, onRemovePick, onAddPick }: {
  players: ComparePlayer[];
  slots?: CompareStripSlot[];
  picksFull: boolean;
  onSetSeason: (id: number, season: string) => void;
  onRemovePick: (id: number) => void;
  onAddPick: (player: ResolvePlayer) => void;
}) {
  const stripSlots = slots ?? players.map(player => ({ pick: { id: player.player_id, name: player.name, season: player.season }, player }));
  return (
    <div data-compare-strip className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
      {stripSlots.map(({ pick, player }, index) => {
        const seasons = [...new Set((player?.arc.rows ?? []).map(row => seasonLabel(row.season)).reverse())];
        const seasonDetails = player?.season === pick.season ? player.season_line.row : undefined;
        const displayName = player?.name ?? pick.name;
        const seasonChoiceCount = seasons.length + (seasons.includes(pick.season) ? 0 : 1);
        return (
          <div key={pick.id} className="relative flex min-w-0 min-h-14 items-center rounded-2xl border border-line bg-surface px-2 py-1.5">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <CompareHeadshot id={pick.id} name={displayName} team={seasonDetails?.team ?? ""} slotIndex={index} className="h-10 w-12 rounded-control" />
              <div className="min-w-0 flex-1 pr-12 sm:pr-9">
                <p className="flex min-w-0 items-center gap-1.5 text-ui font-bold leading-tight text-ink"><PlayerSlotDot index={index} /><span className="min-w-0 truncate">{displayName}</span></p>
                <p className="mt-1 flex min-w-0 items-center gap-2 overflow-x-clip whitespace-nowrap text-meta leading-none text-ink-3">
                  <span className="relative inline-flex shrink-0 items-center">
                    <select data-compare-season={pick.id} aria-label={`${displayName} season`} value={pick.season} disabled={seasonChoiceCount < 2} title={seasonChoiceCount > 1 ? undefined : player ? "No alternate seasons are available." : "Season choices load with the comparison"} onChange={event => onSetSeason(pick.id, event.target.value)} className="cursor-pointer appearance-none bg-transparent py-0.5 pl-0 pr-3.5 text-meta leading-none text-ink-3 transition-colors duration-150 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink disabled:cursor-not-allowed disabled:opacity-45 any-pointer-coarse:-my-2 any-pointer-coarse:py-3">
                      {!seasons.includes(pick.season) && <option value={pick.season}>{pick.season}</option>}
                      {seasons.map(label => <option key={label} value={label}>{label}</option>)}
                    </select>
                    <CaretDownIcon aria-hidden="true" size={14} className={`pointer-events-none absolute right-0 top-1/2 -translate-y-1/2 text-ink-3 ${seasonChoiceCount < 2 ? "opacity-45" : ""}`} />
                  </span>
                  {seasonDetails && <><span className="min-w-0 truncate">{seasonDetails.team}</span><span className="shrink-0">age {seasonDetails.age}</span></>}
                </p>
              </div>
            </div>
            <Button size="icon" variant="quiet" aria-label={`Remove ${displayName}`} title={`Remove ${displayName}`} data-compare-remove={pick.id} className="absolute right-1 top-1/2 size-7 -translate-y-1/2 text-ink-3 transition-colors duration-150 hover:text-ink any-pointer-coarse:size-11" onClick={() => onRemovePick(pick.id)}><XIcon size={14} aria-hidden="true" /></Button>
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
