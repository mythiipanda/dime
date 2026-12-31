import { formatFactorValue } from "./four-factors";
import { exactMoney } from "./money";
import { formatSignedNumber } from "./numeric-semantics";
import { humanizeProvenanceText, humanizeSourceName } from "./provenance";
import { sharedTradeVerdict, tradePickLabel } from "./trade-terms";
import type { ViewContext } from "./view-context";

type Row = ViewContext["entities"];

function fields(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
}

function items(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown) {
  if (typeof value !== "string" || /[{}]|<\/?[a-z]|(?:owner|read)_?token|https?:\/\//i.test(value)) return "";
  return value.trim().replace(/\s+/g, " ");
}

function numeric(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function line(...parts: string[]) {
  return parts.filter(Boolean).join(" · ");
}

function dateOnly(value: unknown) {
  return text(value).replace(/^(\d{4}-\d{2}-\d{2})[T ]\d{2}:\d{2}.*$/, "$1");
}

function source(name: unknown, asOf: unknown) {
  const label = text(name);
  const date = dateOnly(asOf);
  const display = /[\s/-]/.test(label) ? humanizeProvenanceText(label) : label && humanizeSourceName(label);
  return line(display, date && `as of ${date}`);
}

function statLine(value: unknown) {
  const stats = fields(value);
  return line(
    numeric(stats.gp) ? `${stats.gp} GP` : "",
    ...["ppg", "rpg", "apg"].map(key => numeric(stats[key]) ? `${stats[key].toFixed(1)} ${key.toUpperCase()}` : ""),
    ...Object.entries({ ts_pct: "TS", fg_pct: "FG", fg3_pct: "3PT" })
      .map(([key, label]) => numeric(stats[key]) ? `${formatFactorValue(stats[key])} ${label}` : ""),
  );
}

function playerLine(row: Row) {
  const stats = statLine(row.stats);
  const player = text(row.name ?? row.player);
  return player && stats && line(player, text(row.team), text(row.season), stats, source(row.source, row.as_of));
}

function scoutLines(row: Row) {
  const record = (value: unknown) => text(value).replace(/^0-0$/, "");
  const lines = ["team", "opponent"].map(side => {
    const rating = row[`${side}_net_rating`];
    const result = line(record(row[`${side}_record`]), numeric(rating) ? `${formatSignedNumber(rating)} net points per 100 possessions` : "");
    return result && line(text(row[side]), result);
  });
  const recent = record(row.opponent_last10);
  if (recent) lines.push(line(`${text(row.opponent)} last 10`, recent, source(row.form_source, row.form_as_of)));
  if (record(row.head_to_head)) lines.push(line(`${text(row.opponent)} ${text(row.head_to_head)} against ${text(row.team)}`, source(row.series_source, row.series_as_of)));
  if (lines.some(Boolean)) lines.push(line(text(row.season), source(row.source, row.as_of)));
  return lines;
}

function matchupLines(row: Row) {
  const game = fields(row.game);
  const lines: string[] = [];
  if ((row.mode === "live" || row.mode === "postgame") && numeric(game.awayScore) && numeric(game.homeScore)
    && game.awayAbbr === row.team_a && game.homeAbbr === row.team_b) {
    lines.push(line(row.mode === "live" ? "Live" : "Final", dateOnly(game.date),
      `${text(game.awayAbbr)} ${game.awayScore}, ${text(game.homeAbbr)} ${game.homeScore}`));
  }
  for (const side of items(row.factors).map(fields)) {
    const stats = fields(side.offense);
    const factors = Object.entries({ efg_pct: "eFG", tov_pct: "turnover rate", oreb_pct: "offensive rebound rate", ftr: "free throw rate" })
      .map(([key, label]) => numeric(stats[key]) ? `${formatFactorValue(stats[key])} ${label}` : "").filter(Boolean);
    if (factors.length) lines.push(line(text(side.team), text(row.season), ...factors, source(side.source, side.as_of)));
  }
  return lines;
}

function draftLines(row: Row) {
  const lines: string[] = [];
  const label = row.order === "pick" ? "Projected pick" : row.order === "rank" ? "Rank" : "Order";
  for (const prospect of items(row.top_rows).map(fields)) {
    const order = numeric(prospect.order) ? `${label} ${prospect.order}` : "";
    const stats = statLine(prospect.stats);
    if (text(prospect.name) && (order || stats)) lines.push(line(order, text(prospect.name), text(prospect.school), stats));
  }
  if (lines.length) lines.unshift(line(text(row.draft_class), source(row.source, row.as_of)));
  if (numeric(row.projected_room)) lines.push(line(text(row.team_abbr), text(row.cap_season),
    `${exactMoney(row.projected_room)} projected room`, source(row.cap_source, row.cap_as_of)));
  for (const gap of items(row.gaps).map(fields)) {
    if (text(gap.evidence)) lines.push(line(text(gap.label), text(gap.evidence)));
  }
  return lines;
}

function issues(row: Row) {
  return items(row.issues).map(item => text(item) || text(fields(item).error));
}

function capLines(row: Row) {
  const floor = row.floor ? "at least " : "";
  const lines: string[] = [];
  if (numeric(row.committed)) lines.push(line(`Committed salary ${floor}${exactMoney(row.committed)}`, row.committed_partial ? "partial" : ""));
  if (numeric(row.payroll)) lines.push(line(`Payroll estimate ${floor}${exactMoney(row.payroll)}`, row.payroll_partial ? "partial" : "",
    row.include_pending ? "includes pending options" : "excludes pending options"));
  if (numeric(row.payroll_after)) {
    lines.push(line(`Post-scenario payroll ${exactMoney(row.payroll_after)}`, text(row.hard_cap) && `hard cap ${text(row.hard_cap)}`));
    if (row.includes_illegal_moves) lines.push("Includes illegal moves");
    if (row.includes_unvalidated_moves) lines.push("Includes unvalidated moves");
    lines.push(...items(row.move_labels).map(text), ...issues(row));
  }
  if (lines.length) lines.push(source(row.source, row.as_of));
  return lines;
}

function tradeLines(row: Row) {
  if (typeof row.legal !== "boolean" && row.legal !== null) return [];
  const lines: string[] = [];
  for (const leg of items(row.legs).map(fields)) {
    const picks = items(leg.picks).map(fields).filter(pick => numeric(pick.year) || text(pick.year)).map(tradePickLabel);
    const assets = [...items(leg.players).map(text), ...picks.map(text)].filter(Boolean);
    if (assets.length) lines.push(`${text(leg.from)} sends ${assets.join(", ")} to ${text(leg.to)}`);
  }
  if (!lines.length) return [];
  const exceptions = items(row.tpes).map(fields);
  for (const tpe of exceptions) {
    if (numeric(tpe.amount)) lines.push(line(text(tpe.team), `${exactMoney(tpe.amount)} trade exception entered`, numeric(tpe.origin_year) ? String(tpe.origin_year) : ""));
  }
  for (const side of items(row.rows).map(fields)) {
    const amounts = line(numeric(side.outgoing) ? `${exactMoney(side.outgoing)} out` : "",
      numeric(side.incoming) ? `${exactMoney(side.incoming)} in` : "",
      numeric(side.allowed_incoming) ? `${exactMoney(side.allowed_incoming)} allowed in` : "",
      numeric(side.tpe_used) && exceptions.some(tpe => tpe.team === side.team) ? `${exactMoney(side.tpe_used)} exception used` : "",
      numeric(side.payroll_after) ? `${exactMoney(side.payroll_after)} payroll after`
        : numeric(side.payroll_after_known) ? `payroll after at least ${exactMoney(side.payroll_after_known)}` : "");
    if (amounts) lines.push(line(text(side.team), amounts));
  }
  return [...lines, sharedTradeVerdict({ legal: row.legal }), ...issues(row), source(row.source, row.as_of)];
}

export function toolEvidence(context: ViewContext): { title: string; body: string } | null {
  const row = context.entities;
  let lines: string[];
  switch (context.kind) {
    case "compare": lines = items(row.players).map(fields).map(playerLine); break;
    case "career_arc": lines = [playerLine(row)]; break;
    case "scout_dossier": lines = scoutLines(row); break;
    case "matchup_dossier": lines = matchupLines(row); break;
    case "draft_scout": lines = draftLines(row); break;
    case "cap_sheet":
    case "cap_scenario": lines = capLines(row); break;
    case "trade": lines = tradeLines(row); break;
    default: return null;
  }
  const title = text(context.summary);
  const body = lines.filter(Boolean).join("\n");
  return title && body ? { title, body } : null;
}
