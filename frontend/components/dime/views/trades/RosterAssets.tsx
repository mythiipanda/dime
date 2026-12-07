import type { DragEvent } from "react";
import { Skeleton } from "@/components/ds/Skeleton";
import { DataBar } from "@/components/ds/DataBar";
import { teamColor } from "@/lib/team-colors";
import { Check, Plus } from "lucide-react";
import { Headshot } from "./Headshot";
import type { Assets, Package } from "./trade-types";
import {
  chipButton,
  money,
  normalizePlayerName,
  playerButton,
  TRADE_SEASON,
} from "./trade-utils";
import { pickKey, pickLabel } from "./pick-utils";

type RosterAssetsProps = {
  side: number;
  abbr: string;
  pkg: Package;
  roster: Assets | undefined;
  sharedMaxSalary: number;
  playerIds: Record<string, number>;
  loadAssets: (abbr: string) => void;
  onAssetDrag: (event: DragEvent, name: string) => void;
  removeItem: (side: number, kind: "player" | "pick", value: string) => void;
  addPlayer: (side: number, name: string) => void;
  addPick: (side: number, id: string) => void;
};

export function RosterAssets({
  side,
  abbr,
  pkg,
  roster,
  sharedMaxSalary,
  playerIds,
  loadAssets,
  onAssetDrag,
  removeItem,
  addPlayer,
  addPick,
}: RosterAssetsProps) {
  return (
    <div className="rounded-card border border-line-soft bg-surface">
      <div className="flex items-center gap-1.5 border-b border-line-soft px-3 py-1.5 text-meta font-semibold uppercase tracking-[0.07em] text-ink-3">
        {teamColor(abbr) ? <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: teamColor(abbr) ?? undefined }} aria-hidden="true" /> : null}
        {abbr} roster{" "}
        {roster?.state === "ready" ? `· ${roster.season}` : ""}
      </div>
      <div role="region" aria-label={`${abbr} roster`}>
        {roster?.state === "loading" && (
          <div className="space-y-2 px-3 py-2" role="status" aria-label="Loading roster">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-[20px]" />
            ))}
          </div>
        )}
        {roster?.state === "error" && (
          <div className="px-3 py-2 text-meta text-red">
            {roster.error}{" "}
            <button className="underline" onClick={() => loadAssets(abbr)}>
              Try again
            </button>
          </div>
        )}
        {roster?.state === "ready" && roster.players.length === 0 && (
          <div className="px-3 py-2 text-meta text-ink-3">
            No salary records for {TRADE_SEASON}.
          </div>
        )}
        {roster?.state === "ready" &&
          roster.players.map((player) => {
            const picked = pkg.players.includes(player.name);
            return (
              <button
                key={player.name}
                className={`${playerButton} relative ${picked ? "bg-accent-tint text-ink" : "text-ink"}`}
                aria-pressed={picked}
                title={picked ? `Remove ${player.name} from the package` : `Add ${player.name} to the package`}
                draggable
                onDragStart={(event) => onAssetDrag(event, player.name)}
                onClick={() =>
                  picked
                    ? removeItem(side, "player", player.name)
                    : addPlayer(side, player.name)
                }
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Headshot
                    id={playerIds[normalizePlayerName(player.name)]}
                    name={player.name}
                    team={abbr}
                    shape="row"
                  />
                  <span className="truncate font-medium">{player.name}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <DataBar value={Math.sqrt(player.salary)} domain={[0, Math.sqrt(sharedMaxSalary)]} anchor="right" tone="team" team={abbr} className="w-24" ariaLabel={`${player.name} salary ${money(player.salary)}`} />
                  <span className="text-meta tabular-nums text-ink-2">
                    {money(player.salary)}
                  </span>
                  {picked ? (
                    <Check aria-hidden="true" className="size-4 text-accent-ink" />
                  ) : (
                    <Plus aria-hidden="true" className="size-4 text-ink-2" />
                  )}
                </span>
              </button>
            );
          })}
        {roster?.state === "ready" && roster.picks.length > 0 && (
          <div className="border-t border-line-soft px-3 py-2">
            <div className="pb-1 text-meta font-semibold uppercase tracking-[0.07em] text-ink-3">
              Draft picks (no salary value)
            </div>
            <div className="flex flex-wrap gap-1">
              {[...roster.picks]
                .sort((a, b) => a.year - b.year || a.round - b.round)
                .map((pick) => {
                  const id = pickKey(pick);
                  const picked = pkg.picks.includes(id);
                  return (
                    <button
                      key={id}
                      className={`${chipButton} inline-flex items-baseline gap-1 ${picked ? "bg-accent-tint text-ink" : ""}`}
                      aria-pressed={picked}
                      draggable
                      onDragStart={(event) =>
                        onAssetDrag(event, `pick:${id}`)
                      }
                      onClick={() =>
                        picked
                          ? removeItem(side, "pick", id)
                          : addPick(side, id)
                      }
                      title={pick.summary || pickLabel(pick)}
                    >
                      <span className={`tabular-nums ${picked ? "" : "text-ink"}`}>
                        {pick.year}
                      </span>
                      <span className={pick.round === 1 && !picked ? "font-bold text-ink" : "text-ink-3"}>R{pick.round}</span>
                      {pick.orig ? (
                        <span className="text-ink-3">
                          {pick.orig}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
