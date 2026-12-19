import { contractLabel } from "@/lib/contract-labels";
import { reportProvenanceLine } from "./report-provenance";
import { formatMoneyCompact } from "@/lib/money";
import type { DimeArtifact } from "@/lib/dime-stream";
import type { BoardReport, ReportBlock } from "@/lib/board-report";
import type { ComparePlayer } from "./compare-types";
import { formatSeasonMetric, METRICS, pct } from "./compare-metrics";
import { impactLine, impactMetric } from "./compare-impact";

const money = formatMoneyCompact;
type ArcReportRow = NonNullable<ComparePlayer["arc"]["rows"]>[number];

function arcReportLine(row: ArcReportRow) {
  const points = row.pts != null ? `${row.pts} pts` : "points unavailable";
  const efficiency = row.ts_pct != null ? `${pct(row.ts_pct)} TS` : "true shooting unavailable";
  return `${row.season}: age ${row.age ?? "-"}, ${points}, ${efficiency}`;
}

export function comparePinArtifact(players: ComparePlayer[]): DimeArtifact {
  return {
    kind: "table",
    title: `Player comparison: ${players.map(player => player.name).join(" vs ")}`,
    columns: [{ key: "metric", label: "Metric" }, ...players.map(player => ({ key: `p${player.player_id}`, label: `${player.name} (${player.season})` }))],
    rows: [
      ...METRICS.map(metric => [metric.label, ...players.map(player => formatSeasonMetric(player, metric))]),
      ["Impact", ...players.map(player => {
        const metric = impactMetric(player.impact);
        return metric ? `${metric.label} ${metric.value.toFixed(1)}` : "-";
      })],
      ["Impact rank", ...players.map(player => player.impact.rank != null ? `${player.impact.rank}/${player.impact.of}` : "-")],
      ["WAR", ...players.map(player => player.impact.war_total != null ? player.impact.war_total.toFixed(1) : "-")],
      ["Salary", ...players.map(player => player.contract.row ? money(player.contract.row.salary) : "-")],
      ["Contract", ...players.map(player => player.contract.row ? contractLabel(player.contract.row.contract_type) : "-")],
    ],
    provenance: { origin: "warehouse", liveSources: [], capability: "product_compare" },
  };
}

export function buildCompareReport(players: ComparePlayer[]): BoardReport {
  const blocks: ReportBlock[] = [];
  const lineCite = players[0]?.season_line.provenance;
  blocks.push({
    heading: "Season line",
    meta: players.map(player => `${player.name}, ${player.season}`),
    table: {
      columns: ["Metric", ...players.map(player => player.name)],
      rows: METRICS.map(metric => [metric.label, ...players.map(player => formatSeasonMetric(player, metric))]),
    },
    lines: lineCite ? [`${reportProvenanceLine(lineCite.table, lineCite.as_of)}`] : [],
  });
  for (const player of players) {
    const blocksForPlayer: ReportBlock[] = [];
    const impact = impactLine(player.impact);
    if (impact) blocksForPlayer.push({ heading: `Impact for ${player.name}`, meta: [player.season], lines: [impact, `${reportProvenanceLine(player.impact.provenance?.table, player.impact.provenance?.as_of)}`] });
    if (player.zones.zones?.length) blocksForPlayer.push({ heading: `Shooting zones for ${player.name}`, meta: [player.season], table: { columns: ["Zone", "Att", "Makes", "FG%", "League", "Delta"], rows: player.zones.zones.map(zone => [zone.zone, String(zone.att), String(zone.makes), `${zone.pct}%`, zone.league_pct != null ? `${zone.league_pct}%` : "-", zone.delta_pp != null ? `${zone.delta_pp > 0 ? "+" : ""}${zone.delta_pp}pp` : "-"]) }, lines: [`${reportProvenanceLine(player.zones.provenance?.table, player.zones.provenance?.as_of)}`] });
    if (player.contract.row) blocksForPlayer.push({ heading: `Contract for ${player.name}`, meta: [`cap sheet ${player.contract.season}`], lines: [`Salary: ${money(player.contract.row.salary)} (${contractLabel(player.contract.row.contract_type)})`, `Guaranteed: ${player.contract.row.guaranteed ? "yes" : "no"}`, `${reportProvenanceLine(player.contract.provenance?.table, player.contract.provenance?.as_of)}`] });
    if (player.arc.rows?.length) blocksForPlayer.push({ heading: `Age curve for ${player.name}`, lines: [...player.arc.rows.map(arcReportLine), `${reportProvenanceLine(player.arc.provenance?.table, player.arc.provenance?.as_of)}`] });
    blocks.push(...blocksForPlayer);
  }
  return { title: `Player comparison: ${players.map(player => player.name).join(" vs ")}`, subtitle: "Dime comparison view", generated: new Date().toISOString(), blocks };
}
