import { Fragment, useMemo } from "react";
import ArtifactShotChart, { ShotChartLegend, shotZoneName } from "../ArtifactShotChart";
import { canonicalZoneSort, type Zone } from "./compare-zones";
import type { ComparePlayer } from "./compare-types";
import { CompareHeadshot } from "./compare-headshot";
import { comparisonLabels, playerColumnClass, PlayerSlotDot } from "./compare-slots";
import { formatSignedNumber } from "@/lib/numeric-semantics";
import { compareBlockError } from "./compare-errors";

function PlayerZoneChart({ player, playerIndex }: { player: ComparePlayer; playerIndex: number }) {
  const team = player.season_line.row?.team ?? "";
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-2 border-b border-line/70 px-3 pb-2">
        <CompareHeadshot id={player.player_id} name={player.name} team={team} slotIndex={playerIndex} className="h-8 w-11 rounded-control" />
        <p className="flex min-w-0 items-center gap-2 text-meta font-bold text-ink"><PlayerSlotDot index={playerIndex} /><span className="min-w-0 truncate">{player.name}</span></p>
        {team && (
          <p className="shrink-0 text-meta leading-none text-ink-3">{team}</p>
        )}
      </div>
      {player.zones.ok && player.zones.zones?.length
        ? <ArtifactShotChart zones={canonicalZoneSort(player.zones.zones).map(zone => ({ ...zone, delta: zone.delta_pp ?? null }))} hideLegend hideTable />
        : <p className="py-6 text-center text-meta text-ink-3">{compareBlockError(player.zones.error, `No shot data for ${player.name}`)}</p>}
    </div>
  );
}

export function CompareZonesPanel({ players }: { players: ComparePlayer[] }) {
  const labels = comparisonLabels(players.map(player => player.name));
  const sharedZoneRows = useMemo(() => {
    const rows = new Map<string, { name: string; leaguePct: number | null; cells: (Zone | null)[] }>();
    const ordered: string[] = [];
    const allZones = canonicalZoneSort(players.flatMap(player => player.zones.zones ?? []));
    for (const zone of allZones) {
      const name = shotZoneName(zone);
      if (rows.has(name)) continue;
      ordered.push(name);
      rows.set(name, {
        name,
        leaguePct: typeof zone.league_pct === "number" ? zone.league_pct : null,
        cells: players.map(player => (player.zones.zones ?? []).find(candidate => shotZoneName(candidate) === name) ?? null),
      });
    }
    return ordered.map(name => rows.get(name)!);
  }, [players]);

  const sharedZoneLeague = useMemo(() => {
    const seasons = new Set(players.map(player => player.season));
    return seasons.size <= 1 && sharedZoneRows.some(row => row.leaguePct != null);
  }, [players, sharedZoneRows]);

  return (
    <>
      <div className={`grid gap-4 ${playerColumnClass(players.length)}`}>
        {players.map((player, playerIndex) => (
          <PlayerZoneChart key={player.player_id} player={player} playerIndex={playerIndex} />
        ))}
      </div>
      {sharedZoneRows.length > 0 && (
        <div className="mt-4 px-3">
          <ShotChartLegend />
          <div className="mt-3 overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink" role="region" aria-label="Paired shot zone data" tabIndex={0}>
            <table className="w-full min-w-[540px] whitespace-nowrap text-meta">
              <caption className="sr-only">Shot zone accuracy and volume compared across players</caption>
              <thead>
                <tr className="border-b border-line/70 text-left text-ink-3">
                  <th className="sticky left-0 z-10 border-r border-line bg-page py-2 pr-3 font-bold">Zone</th>
                  {sharedZoneLeague && <th className="py-2 pr-4 text-right font-bold">League</th>}
                  {players.map((player, playerIndex) => (
                    <th key={player.player_id} colSpan={3} className="py-2 pr-3 text-right font-bold last:pr-0">
                      <span className="inline-flex items-center gap-2 text-ink"><PlayerSlotDot index={playerIndex} />{labels[playerIndex]}</span>
                    </th>
                  ))}
                </tr>
                <tr className="border-b border-line/70 text-ink-3">
                  <th className="sticky left-0 z-10 border-r border-line bg-page pb-1 pr-3 text-left text-meta font-normal">{" "}</th>
                  {sharedZoneLeague && <th className="pb-1 pr-4" />}
                  {players.map(player => (
                    <Fragment key={player.player_id}>
                      <th className="pb-1 pr-2 text-right font-normal">FG%</th>
                      <th className="pb-1 pr-2 text-right font-normal">vs lg</th>
                      <th className="pb-1 pr-6 text-right font-normal last:pr-0">Shots</th>
                    </Fragment>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sharedZoneRows.map(row => (
                  <tr key={row.name} className="border-b border-line/50 last:border-b-0">
                    <th scope="row" className="sticky left-0 z-[1] whitespace-nowrap border-r border-line bg-page py-2 pr-3 text-left font-normal text-ink">{row.name}</th>
                    {sharedZoneLeague && <td className="py-2 pr-4 text-right tabular-nums text-ink-3">{row.leaguePct != null ? `${row.leaguePct.toFixed(1)}%` : "—"}</td>}
                    {row.cells.map((cell, cellIndex) => (
                      <Fragment key={players[cellIndex]?.player_id ?? cellIndex}>
                        <td className={`py-2 pr-2 text-right tabular-nums ${cell ? "font-bold text-ink" : "text-ink-3"}`}>{cell ? `${cell.pct.toFixed(1)}%` : "—"}</td>
                        <td className={`py-2 pr-2 text-right tabular-nums ${cell && typeof cell.delta_pp === "number" && Math.abs(cell.delta_pp) >= 2 ? "font-bold text-ink" : "text-ink-2"}`}>{cell && typeof cell.delta_pp === "number" ? `${formatSignedNumber(cell.delta_pp, 1)}pp` : "—"}</td>
                        <td className="py-2 pr-6 text-right tabular-nums text-ink-2 last:pr-0">{cell ? (cell.makes !== undefined ? `${cell.makes}/${cell.att}` : cell.att) : "—"}</td>
                      </Fragment>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
