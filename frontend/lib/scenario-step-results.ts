import type { ProjectionSeason } from "./planner";
import type { SimulationStep, TradeLegalityResult, TradeLegalityRow } from "./scenario-simulator";

function arrayValue(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function errorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && !Array.isArray(error)) {
    const row = error as { move?: unknown; error?: unknown };
    if (typeof row.error === "string") return `${String(row.move ?? "move")}: ${row.error}`;
  }
  return String(error);
}

export function stepErrors(step: SimulationStep): string[] {
  const validationResult = step.validation as { errors?: unknown; error?: unknown } | null;
  const projectionResult = step.projection as { errors?: unknown; error?: unknown } | null;
  const validationErrors = arrayValue(validationResult?.errors).map(errorText);
  const projectionErrors = arrayValue(projectionResult?.errors).map(errorText);
  if (typeof validationResult?.error === "string") validationErrors.unshift(validationResult.error);
  if (typeof projectionResult?.error === "string") projectionErrors.unshift(projectionResult.error);
  return [...validationErrors, ...projectionErrors];
}

export function stepNotes(step: SimulationStep): string[] {
  return arrayValue((step as { notes?: unknown }).notes).filter((note): note is string => typeof note === "string");
}

export function validationRestrictions(step: SimulationStep): { threshold: string; status: string; rule: string }[] {
  const restrictions = (step.validation as { restrictions?: unknown } | null)?.restrictions;
  return arrayValue(restrictions).filter((restriction): restriction is { threshold: string; status: string; rule: string } => {
    if (!restriction || typeof restriction !== "object" || Array.isArray(restriction)) return false;
    const row = restriction as { threshold?: unknown; status?: unknown; rule?: unknown };
    return typeof row.threshold === "string" && typeof row.status === "string" && typeof row.rule === "string";
  });
}

export function tradeRows(result: TradeLegalityResult | null | undefined): TradeLegalityRow[] {
  return arrayValue((result as { rows?: unknown } | null | undefined)?.rows).filter((row): row is TradeLegalityRow => {
    if (!row || typeof row !== "object" || Array.isArray(row)) return false;
    const candidate = row as { team?: unknown; matching_ok?: unknown };
    return typeof candidate.team === "string" && typeof candidate.matching_ok === "boolean";
  });
}

export function tradeIssues(result: TradeLegalityResult | null | undefined): string[] {
  return arrayValue((result as { issues?: unknown } | null | undefined)?.issues).filter((issue): issue is string => typeof issue === "string");
}

export function tradeEvaluationIsClean(result: TradeLegalityResult | null | undefined): boolean {
  if (!result || result.ok !== true || result.legal !== true) return false;
  if (tradeIssues(result).length) return false;
  const rows = tradeRows(result);
  return rows.length > 0 && rows.every(row => row.matching_ok !== false);
}

function projectionSeasonRows(step: SimulationStep): unknown[] {
  return arrayValue((step.projection as { seasons?: unknown } | null)?.seasons);
}

export function projectionSeasons(step: SimulationStep): ProjectionSeason[] {
  return projectionSeasonRows(step).filter((season): season is ProjectionSeason => !!season && typeof season === "object" && !Array.isArray(season));
}

export function projectionHasMalformedSeasonRows(step: SimulationStep): boolean {
  return projectionSeasonRows(step).some(season => !season || typeof season !== "object" || Array.isArray(season));
}

export function projectionWarnings(step: SimulationStep): string[] {
  const warnings = (step.projection as { warnings?: unknown } | null)?.warnings;
  return arrayValue(warnings).filter((warning): warning is string => typeof warning === "string");
}

export function projectionDisclosures(step: SimulationStep): string[] {
  const disclosures = (step.projection as { disclosures?: unknown } | null)?.disclosures;
  return arrayValue(disclosures).filter((disclosure): disclosure is string => typeof disclosure === "string");
}

export function projectionTruncatedSeasons(step: SimulationStep): string[] {
  const meta = (step.projection as { meta?: unknown } | null)?.meta;
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return [];
  return arrayValue((meta as { truncated_seasons?: unknown }).truncated_seasons).filter((season): season is string => typeof season === "string");
}

function validationNeedsAttention(step: SimulationStep): boolean {
  const validation = step.validation;
  if (!validation) return false;
  if (validation.ok !== true) return true;
  if (validation.includes_illegal_moves || validation.includes_unvalidated_moves) return true;
  if ((validation.illegal_move_indices ?? []).length || (validation.unvalidated_move_indices ?? []).length) return true;
  return arrayValue(validation.hard_cap_triggers).some(trigger => !!trigger && typeof trigger === "object" && (trigger as { status?: unknown }).status === "prohibited");
}

function projectionSeasonComplete(season: ProjectionSeason): boolean {
  const lines = season.lines as Record<string, unknown> | null | undefined;
  return typeof season.pay_after === "number" && Number.isFinite(season.pay_after)
    && typeof season.cap_room === "number" && Number.isFinite(season.cap_room)
    && typeof season.roster_after === "number" && Number.isFinite(season.roster_after)
    && !!lines && typeof lines === "object"
    && typeof lines.cap === "number" && typeof lines.tax === "number"
    && typeof lines.apron1 === "number" && typeof lines.apron2 === "number";
}

function projectionNeedsAttention(step: SimulationStep): boolean {
  const projection = step.projection;
  if (!projection || projection.ok !== true) return true;
  const seasons = projectionSeasons(step);
  return seasons.length === 0
    || projectionHasMalformedSeasonRows(step)
    || projectionTruncatedSeasons(step).length > 0
    || seasons.some(season => !projectionSeasonComplete(season));
}

export function stepNeedsAttention(step: SimulationStep): boolean {
  if (stepErrors(step).length) return true;
  if (validationNeedsAttention(step) || projectionNeedsAttention(step)) return true;
  return step.kind === "trade" && !tradeEvaluationIsClean(step.trade_legality);
}

export function stepBadge(step: SimulationStep): { label: string; className: string } {
  return stepNeedsAttention(step)
    ? { label: "needs attention", className: "bg-red/10 text-red" }
    : { label: "evaluated", className: "bg-green-tint text-green" };
}

export function rosterIssues(season: ProjectionSeason): string[] {
  return arrayValue((season as { roster_issues?: unknown }).roster_issues).filter((issue): issue is string => typeof issue === "string");
}
