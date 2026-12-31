import { hardCapLabel } from "./contract-labels";
import { exactMoney } from "./money";
import type { ProjectionSeason } from "./planner";
import type { SimulationStep, TradeLegalityRow } from "./scenario-simulator";

function strings(values: unknown): string[] {
  return Array.isArray(values) ? values.filter((v): v is string => typeof v === "string" && !!v.trim()) : [];
}

function errors(result: { errors?: unknown; error?: string } | null) {
  const messages = strings([result?.error]);
  if (Array.isArray(result?.errors)) {
    for (const item of result.errors) {
      if (typeof item === "string") messages.push(item);
      else if (typeof item?.error === "string") messages.push(item.error);
    }
  }
  return messages;
}

function complete(season: ProjectionSeason, index: number) {
  if (!season.season || !Number.isFinite(season.pay_after) || !Number.isFinite(season.roster_after)) return false;
  if (index > 0 && season.coverage_status === "beyond_coverage" && !season.lines) return true;
  const { lines } = season;
  return !!lines && [season.cap_room, lines.cap, lines.tax, lines.apron1, lines.apron2].every(Number.isFinite);
}

export function projectedRoster(season: ProjectionSeason) {
  if (!strings(season.roster_issues).length || !Number.isFinite(season.roster_after)) return null;
  return `${season.season} · ${season.roster_after} players projected`;
}

function unknownCharges(season: ProjectionSeason) {
  return Array.isArray(season.dead_money_players)
    ? season.dead_money_players.filter(row => row && (row.amount_unknown || !Number.isFinite(row.salary))) : [];
}

export function isPartialPayroll(season?: ProjectionSeason) {
  return !!season && unknownCharges(season).length > 0;
}

export function payrollBasis(season?: ProjectionSeason | null) {
  if (!season) return "";
  const options = Array.isArray(season.players) ? season.players.filter(p => p?.option === "team") : [];
  const missing = unknownCharges(season).map(row => row.player || "an unnamed player");
  const parts = [];
  if (options.length) {
    const amount = options.every(p => Number.isFinite(p.salary)) ? exactMoney(options.reduce((sum, p) => sum + p.salary, 0)) : null;
    parts.push(`Includes ${options.length} team option${options.length === 1 ? "" : "s"}${amount ? ` (${amount})` : ""}.`);
  }
  if (missing.length) parts.push(`Dead money for ${missing.join(", ")} is unknown. Payroll is a lower bound.`);
  return parts.join(" ");
}

export function reviewStep(step: SimulationStep) {
  const { trade_legality: trade, validation, projection } = step;
  const raw = Array.isArray(projection?.seasons) ? projection.seasons : [];
  const rejected = !projection?.ok || !!projection.error || !!projection.errors?.length;
  const seasons = rejected ? [] : raw.filter(row => row && typeof row === "object" && !Array.isArray(row));
  const truncated = strings(projection?.meta?.truncated_seasons);
  const incomplete = !rejected && (seasons.length !== raw.length || !seasons.every(complete));
  const rows: TradeLegalityRow[] = Array.isArray(trade?.rows)
    ? trade.rows.filter(row => typeof row?.team === "string") : [];
  const tradeIssues = strings(trade?.issues);
  const possible = [...new Set([...strings(trade?.possible_issues), ...rows.flatMap(row => strings(row.possible_issues))])];
  const tradeBlocked = trade?.ok === true && (trade.legal === false || rows.some(row => row.matching_ok === false));
  const tradeClean = trade?.ok === true && trade.legal === true && !tradeIssues.length && !possible.length &&
    rows.length >= 2 && rows.every(row => row.matching_ok === true);
  const unresolved = step.kind === "trade" && !tradeClean && !tradeBlocked;
  const hardCap = seasons.flatMap(row => typeof row.hard_cap_violation === "string" && row.hard_cap_violation
    ? [`${row.season}: ${row.hard_cap_violation}`] : []);
  const blocking = strings(validation?.blocking_issues);
  const prohibited = Array.isArray(validation?.hard_cap_triggers)
    ? validation.hard_cap_triggers.filter(trigger => trigger?.status === "prohibited") : [];
  const blocked = tradeBlocked || blocking.length > 0 || !!validation?.includes_illegal_moves ||
    !!validation?.illegal_move_indices?.length || prohibited.length > 0 || hardCap.length > 0;
  if (prohibited.length && !blocking.length && !hardCap.length && !tradeIssues.length && !strings(validation?.issues).length) {
    for (const { apron } of prohibited) blocking.push(apron ? `Move prohibited by the ${apron} hard cap.` : "Move prohibited by the hard cap.");
  }
  const activeCaps = new Set(strings(validation?.active_hard_caps).map(hardCapLabel));
  const capNotes: string[] = [];
  for (const [i, season] of seasons.entries()) {
    const caps = i === 0 ? activeCaps : new Set<string>();
    if (typeof season.hard_cap === "string" && season.hard_cap && season.hard_cap !== "none") caps.add(hardCapLabel(season.hard_cap));
    for (const cap of caps) capNotes.push(`${season.season}: Assumes a hard cap at the ${cap}.`);
  }
  // Only the current roster has a present-day deadline. Forecast rows show who is still on the books.
  const roster = new Set([...strings(validation?.roster_issues), ...strings(seasons[0]?.roster_issues)]);
  const issues = [...new Set([
    ...blocking, ...strings(validation?.issues), ...tradeIssues, ...hardCap,
    ...errors(validation), ...errors(projection), ...strings([trade?.error]), ...roster,
  ])];
  const projectionOnly = !validation && step.kind === "extension";
  const incompleteValidation = validation ? !validation.ok || validation.includes_unvalidated_moves ||
    !!validation.unvalidated_move_indices?.length : !projectionOnly;
  const attention = incompleteValidation || !!issues.length || !seasons.length || incomplete || !!truncated.length;
  let status = "Evaluated";
  if (blocked) status = "Blocked";
  else if (unresolved && trade?.ok === true && (trade.legal === null || possible.length)) status = "Unresolved";
  else if (attention || unresolved) status = "Needs attention";
  else if (projectionOnly) status = "Projection only";
  const rules = !rejected && Array.isArray(validation?.restrictions)
    ? validation.restrictions.filter(rule => typeof rule?.rule === "string" && typeof rule.threshold === "string") : [];
  const notes = [...new Set([...strings(validation?.advisory_issues), ...strings(step.notes), ...strings(projection?.warnings)])]
    .filter(note => !issues.includes(note) && !possible.includes(note));
  return {
    status, issues, possible: possible.filter(issue => !issues.includes(issue)), notes, rows, tradeClean, tradeBlocked, seasons, incomplete, truncated,
    activeCaps: [...activeCaps], capNotes,
    restrictions: rules.filter(rule => rule.status === "active"),
    triggers: rules.filter(rule => rule.status === "trigger"),
    disclosures: strings(projection?.disclosures),
  };
}
