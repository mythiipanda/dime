import { contractLabel } from "@/lib/contract-labels";
import { formatMoneyCompact } from "@/lib/money";
import type { ComparePlayer } from "./compare-types";
import { PlayerSlotDot } from "./compare-slots";
import { compareBlockError } from "./compare-errors";

const money = formatMoneyCompact;

export function CompareImpactRows({ players }: { players: ComparePlayer[] }) {
  return (
    <div>
      {players.map((player, playerIndex) => (
        <div key={player.player_id} className="grid gap-1 py-1.5 text-meta first:pt-0 sm:grid-cols-[minmax(8rem,0.75fr)_minmax(0,1.25fr)] sm:gap-4">
          <span className="flex min-w-0 items-center gap-1.5 font-bold text-ink"><PlayerSlotDot index={playerIndex} /><span className="min-w-0 truncate">{player.name}</span></span>
          {player.impact.ok && player.impact.raptor_total != null
            ? <span className="tabular-nums text-ink-2 sm:text-right">RAPTOR {Number(player.impact.raptor_total).toFixed(1)} · #{player.impact.rank} of {player.impact.of} · WAR {Number(player.impact.war_total).toFixed(1)}</span>
            : <span className="text-ink-3 sm:text-right">{compareBlockError(player.impact.error, "No impact rating")}</span>}
        </div>
      ))}
    </div>
  );
}

export function CompareContractRows({ players, hasAnyImpact }: { players: ComparePlayer[]; hasAnyImpact: boolean }) {
  return (
    <div className={hasAnyImpact ? "" : "sm:grid sm:grid-cols-2 sm:gap-x-10"}>
      {players.map((player, playerIndex) => {
        const contract = player.contract.row;
        const terms = contract ? [contract.guaranteed ? "guaranteed" : "not guaranteed", contract.player_option ? "player option" : null, contract.team_option ? "team option" : null].filter(Boolean) : [];
        return (
          <div key={player.player_id} className="py-1.5 text-meta first:pt-0">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1.5">
              <span className="flex min-w-0 items-center gap-1.5 pr-1 font-bold text-ink"><PlayerSlotDot index={playerIndex} /><span className="truncate">{player.name}</span></span>
              {player.contract.ok && contract ? (
                <>
                  <span className="font-head text-ui font-bold leading-none tabular-nums text-ink">{money(contract.salary)}</span>
                  <span aria-hidden="true" className="text-ink-3">{" · "}</span>
                  <span className="min-w-0 text-ink-2">{contractLabel(contract.contract_type)}</span>
                  {player.contract.season && <span aria-hidden="true" className="text-ink-3">{" · "}</span>}
                  {player.contract.season && <span className="whitespace-nowrap text-ink-3">{player.contract.season} sheet</span>}
                  {terms.length > 0 && <span aria-hidden="true" className="text-ink-3">{" · "}</span>}
                  {terms.length > 0 && <span className="text-ink-3">{terms.join(" · ")}</span>}
                </>
              ) : (
                <span className="text-ink-3">{compareBlockError(player.contract.error, "Contract unavailable")}</span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
