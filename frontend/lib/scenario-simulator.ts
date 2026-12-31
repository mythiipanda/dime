import { apiPath } from "./api";
import { BACKEND } from "./chat";
import type { ScenarioMove, ScenarioResponse } from "./capsheet-fixture";
import type { ProjectionResponse } from "./planner";
import type { MoveGroupsMap } from "./move-groups";

export type TradeLegalityRow = {
  team: string;
  incoming?: number;
  outgoing?: number;
  matching_ok?: boolean | null;
  possible_issues?: string[];
  match_rule?: string;
  allowed_incoming?: number;
  over_apron1?: boolean;
  over_apron2?: boolean;
  hard_cap?: string | null;
  issues?: string[];
};

export type TradeLegalityResult = {
  ok?: boolean;
  legal?: boolean | null;
  possible_issues?: string[];
  issues?: string[];
  error?: string;
  reason?: string;
  rows?: TradeLegalityRow[];
  evaluation_scope?: string;
  meta?: { disclaimer?: string; salary_date?: string; evaluation_date?: string | null };
};

export type SimulationStep = {
  index: number;
  kind: string;
  label: string;
  group: string | null;
  move_indices: number[];
  validation: (ScenarioResponse & { error?: string }) | null;
  projection: ProjectionResponse | null;
  trade_legality: TradeLegalityResult | null;
  notes: string[];
};

export type ScenarioSimulation = {
  ok: boolean;
  error?: string;
  team?: string;
  season?: string;
  baseline_projection?: ProjectionResponse | null;
  steps: SimulationStep[];
  disclosures?: string[];
};

export type ScenarioSimulatorPayload = {
  team: string;
  season: string;
  moves: ScenarioMove[];
  groups?: MoveGroupsMap;
  evaluation_date?: string;
  surface?: "scenario_simulator";
};

export async function simulateScenario(payload: ScenarioSimulatorPayload): Promise<ScenarioSimulation | null> {
  try {
    const response = await fetch(`${BACKEND}${apiPath("/scenarios/simulate")}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body: unknown = await response.json().catch(() => null);
    if (!body || typeof body !== "object") return null;
    const candidate = body as ScenarioSimulation;
    if (candidate.ok !== true || !Array.isArray(candidate.steps)) return { ok: false, error: candidate.error ?? "scenario simulation failed", steps: [] };
    if (candidate.steps.some(step => !step || typeof step !== "object" || Array.isArray(step))) return { ok: false, error: "scenario service returned malformed step results", steps: [] };
    return candidate;
  } catch {
    return null;
  }
}

export function scenarioUnits(moves: ScenarioMove[]): ScenarioMove[][] {
  const units: ScenarioMove[][] = [];
  moves.forEach((move) => {
    const previous = units[units.length - 1];
    if (move.group && previous?.[0]?.group === move.group) previous.push(move);
    else units.push([move]);
  });
  return units;
}

export function scenarioUnitCount(moves: ScenarioMove[]): number {
  return scenarioUnits(moves).length;
}

export function splitNames(value: string): string[] {
  return [...new Set(value.split(/[,\n]/).map(name => name.trim()).filter(Boolean))];
}

function calendarDateValid(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(0);
  parsed.setUTCFullYear(year, month - 1, day);
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

export function validScenarioPayload(value: unknown): value is ScenarioSimulatorPayload {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  if (candidate.evaluation_date !== undefined && (typeof candidate.evaluation_date !== "string" || !calendarDateValid(candidate.evaluation_date))) return false;
  return typeof candidate.team === "string" && typeof candidate.season === "string" && Array.isArray(candidate.moves) && candidate.moves.every(move => !!move && typeof move === "object" && typeof (move as ScenarioMove).kind === "string");
}

export function thresholdDelta(payroll: number, threshold: number | null | undefined): number | null {
  return Number.isFinite(payroll) && typeof threshold === "number" && Number.isFinite(threshold) ? threshold - payroll : null;
}
