import { contractLabel } from "@/lib/contract-labels";
import { provenanceLine } from "@/lib/provenance";
import { formatMoneyCompact } from "@/lib/money";
import type { DimeArtifact } from "@/lib/dime-stream";
import type { BoardReport, ReportBlock } from "@/lib/board-report";
import type { ComparePlayer } from "./compare-types";
import { formatSeasonMetric, METRICS, pct } from "./compare-metrics";

const money = formatMoneyCompact;

export function comparePinArtifact(players: ComparePlayer[]): DimeArtifact {
  return {
    kind: "table",
    title: `Player comparison · ${players.map(player => player.name).join(" vs ")}`,
    columns: [{ key: "metric", label: "metric" }, ...players.map(player => ({ key: `p${player.player_id}`, label: `${player.name} (${player.season})` }))],
    rows: [
      ...METRICS.map(metric => [metric.label, ...players.map(player => formatSeasonMetric(player, metric))]),
      ["raptor", ...players.map(player => player.impact.raptor_total != null ? player.impact.raptor_total.toFixed(1) : "-")],
      ["impact rank", ...players.map(player => player.impact.rank != null ? `${player.impact.rank}/${player.impact.of}` : "-")],
      ["war", ...players.map(player => player.impact.war_total != null ? player.impact.war_total.toFixed(1) : "-")],
      ["salary", ...players.map(player => player.contract.row ? money(player.contract.row.salary) : "-")],
      ["contract", ...players.map(player => player.contract.row ? contractLabel(player.contract.row.contract_type) : "-")],
    ],
    provenance: { origin: "warehouse", liveSources: [], capability: "product_compare" },
  };
}

export function buildCompareReport(players: ComparePlayer[]): BoardReport {
  const blocks: ReportBlock[] = [];
  const lineCite = players[0]?.season_line.provenance;
  blocks.push({
    heading: "Season line",
    meta: players.map(player => `${player.name} · ${player.season}`),
    table: {
      columns: ["Metric", ...players.map(player => player.name)],
      rows: METRICS.map(metric => [metric.label, ...players.map(player => formatSeasonMetric(player, metric))]),
    },
    lines: lineCite ? [`${provenanceLine(lineCite.table, lineCite.as_of)}`] : [],
  });
  for (const player of players) {
    const blocksForPlayer: ReportBlock[] = [];
    if (player.impact.raptor_total != null) blocksForPlayer.push({ heading: `${player.name} · impact`, meta: [player.season], lines: [`RAPTOR total: ${player.impact.raptor_total.toFixed(1)} · rank ${player.impact.rank}/${player.impact.of}`, `WAR: ${player.impact.war_total?.toFixed(1)}`, `${provenanceLine(player.impact.provenance?.table, player.impact.provenance?.as_of)}`] });
    if (player.zones.zones?.length) blocksForPlayer.push({ heading: `${player.name} · shooting zones`, meta: [player.season], table: { columns: ["Zone", "Att", "Makes", "FG%", "League", "Delta"], rows: player.zones.zones.map(zone => [zone.zone, String(zone.att), String(zone.makes), `${zone.pct}%`, zone.league_pct != null ? `${zone.league_pct}%` : "-", zone.delta_pp != null ? `${zone.delta_pp > 0 ? "+" : ""}${zone.delta_pp}pp` : "-"]) }, lines: [`${provenanceLine(player.zones.provenance?.table, player.zones.provenance?.as_of)}`] });
    if (player.contract.row) blocksForPlayer.push({ heading: `${player.name} · contract`, meta: [`cap sheet ${player.contract.season}`], lines: [`Salary: ${money(player.contract.row.salary)} (${contractLabel(player.contract.row.contract_type)})`, `Guaranteed: ${player.contract.row.guaranteed ? "yes" : "no"}`, `${provenanceLine(player.contract.provenance?.table, player.contract.provenance?.as_of)}`] });
    if (player.arc.rows?.length) blocksForPlayer.push({ heading: `${player.name} · age curve`, lines: [...player.arc.rows.map(row => `${row.season}: age ${row.age ?? "-"} · ${row.pts} pts · ${pct(row.ts_pct)} TS`), `${provenanceLine(player.arc.provenance?.table, player.arc.provenance?.as_of)}`] });
    blocks.push(...blocksForPlayer);
  }
  return { title: `Player comparison: ${players.map(player => player.name).join(" vs ")}`, subtitle: "Dime comparison view", generated: new Date().toISOString(), blocks };
}
