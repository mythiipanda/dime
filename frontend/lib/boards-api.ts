import { BACKEND } from "./chat";
import type { BoardFill, BoardMetric, BoardSeed, BoardTemplate } from "./boards";

async function boardsRequest<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${BACKEND}/api/boards/${path}`, {
    method: body === undefined ? "GET" : "POST", signal,
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.ok !== true) throw new Error(typeof data?.detail === "string" ? data.detail : `Boards request failed (${response.status}).`);
  return data as T;
}
export async function getBoardMetrics(signal?: AbortSignal): Promise<BoardMetric[]> {
  const result = await boardsRequest<{ ok: true; metrics?: BoardMetric[] }>("metrics", undefined, signal);
  return Array.isArray(result.metrics) ? result.metrics : [];
}
export function fillBoardCells(season: string, player_ids: number[], metric_ids: string[], signal?: AbortSignal): Promise<BoardFill> { return boardsRequest("fill", { season, player_ids, metric_ids }, signal); }
function seedBoardRows(season: string, seed: NonNullable<BoardTemplate["seed"]>, signal?: AbortSignal): Promise<BoardSeed> { return boardsRequest("seed", { season, ...seed }, signal); }

async function costAdjustedSeedRows(season: string, seed: NonNullable<BoardTemplate["seed"]>, costMetricId: string, n: number, signal?: AbortSignal): Promise<BoardSeed> {
  const qualifiers = { ...(seed.min_mpg !== undefined ? { min_mpg: seed.min_mpg } : {}), ...(seed.min_gp !== undefined ? { min_gp: seed.min_gp } : {}) };
  const [production, cost] = await Promise.all([
    seedBoardRows(season, { ...seed, ...qualifiers, n: 25 }, signal),
    seedBoardRows(season, { ...qualifiers, metric_id: costMetricId, n: 25 }, signal),
  ]);
  const candidateIds = [...new Set([...production.player_ids, ...cost.player_ids])];
  if (!candidateIds.length) return { ok: true, player_ids: [], cells: {}, players: {} };
  const filled = await fillBoardCells(season, candidateIds, [seed.metric_id, costMetricId], signal);
  const scored = candidateIds.flatMap(id => {
    const productionValue = filled.cells[id]?.[seed.metric_id]?.value;
    const costValue = filled.cells[id]?.[costMetricId]?.value;
    return productionValue != null && costValue != null && costValue > 0 ? [{ id, productionValue, costValue }] : [];
  });
  scored.sort((a, b) => (b.productionValue / b.costValue) - (a.productionValue / a.costValue) || b.productionValue - a.productionValue || a.id - b.id);
  return { ok: true, player_ids: scored.slice(0, n).map(entry => entry.id), cells: filled.cells, players: filled.players };
}

export function seedTemplateRows(season: string, template: BoardTemplate, n: number, signal?: AbortSignal): Promise<BoardSeed> {
  const seed = template.seed;
  if (!seed) return Promise.resolve({ ok: true, player_ids: [], cells: {}, players: {} });
  if (!template.cost_metric_id) return seedBoardRows(season, { ...seed, n }, signal);
  return costAdjustedSeedRows(season, seed, template.cost_metric_id, n, signal);
}
