import { BACKEND } from "./chat";
import { projectItems, type Project } from "./analyst-projects";
import { toolDraftScope } from "./tool-draft-scope";
import { mintObject, updateObject, pinShare, listObjects, type ObjectMetadata } from "./objects-client";
import type { SharedTradeLeg } from "./shared";

export type ComparisonEntityType = "player" | "lineup" | "trade";

export type ComparisonPlayerEntity = {
  id: string;
  kind: "player";
  player_id: number;
  label?: string;
  season?: string;
};

export type ComparisonLineupEntity = {
  id: string;
  kind: "lineup";
  group_id: string;
  label?: string;
  team?: string;
  season?: string;
};

export type ComparisonTradeEntity = {
  id: string;
  kind: "trade";
  legs: SharedTradeLeg[];
  tpes?: import("./trade-terms").TradeException[];
  label?: string;
  season?: string;
};

export type ComparisonEntity = ComparisonPlayerEntity | ComparisonLineupEntity | ComparisonTradeEntity;

export type ComparisonBoardPayload = {
  entity_type: ComparisonEntityType;
  season: string;
  entities: ComparisonEntity[];
};

export type ComparisonRowDefinition = {
  key: string;
  label: string;
  unit: string;
  format: "integer" | "decimal0" | "decimal1" | "decimal2" | "percent" | "signed1" | "money" | "text";
  higher_is_better?: boolean | null;
};

export type ComparisonCell = {
  value: number | string | null;
  provenance?: Record<string, unknown>;
  reason?: string;
  detail?: string;
};

export type ComparisonEntityEvaluation = {
  id: string;
  kind: ComparisonEntityType;
  label: string;
  meta?: { team?: string | null; season?: string; warning?: string; teams?: number };
  cells: Record<string, ComparisonCell>;
};

export type ComparisonEvaluation = {
  ok: true;
  rows: ComparisonRowDefinition[];
  entities: ComparisonEntityEvaluation[];
};

export type LineupSearchRow = {
  group_id: string;
  group_name: string;
  team_abbreviation: string;
  gp: number;
  min: number;
  off_rating?: number | null;
  def_rating?: number | null;
  net_rating?: number | null;
  _fetched_at?: string | null;
};

export function emptyComparisonBoard(entityType: ComparisonEntityType, season = "2025-26"): ComparisonBoardPayload {
  return { entity_type: entityType, season, entities: [] };
}

export function isComparisonBoardPayload(value: unknown): value is ComparisonBoardPayload {
  if (!value || typeof value !== "object") return false;
  const payload = value as Record<string, unknown>;
  return (payload.entity_type === "player" || payload.entity_type === "lineup" || payload.entity_type === "trade")
    && typeof payload.season === "string"
    && Array.isArray(payload.entities)
    && payload.entities.every(entity => !!entity && typeof entity === "object" && typeof (entity as Record<string, unknown>).id === "string" && (entity as Record<string, unknown>).kind === payload.entity_type);
}

export async function evaluateComparisonBoard(payload: ComparisonBoardPayload): Promise<ComparisonEvaluation> {
  const response = await fetch(`${BACKEND}/api/comparison-boards/evaluate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.ok || !Array.isArray(body.rows) || !Array.isArray(body.entities)) throw new Error(typeof body?.error === "string" ? body.error : "comparison evaluation failed");
  return body as ComparisonEvaluation;
}

export async function searchLineups(input: { query: string; season: string; team?: string }): Promise<LineupSearchRow[]> {
  const params = new URLSearchParams({ query: input.query, season: input.season, limit: "8" });
  if (input.team) params.set("team", input.team);
  const response = await fetch(`${BACKEND}/api/lineups/search?${params}`, { cache: "no-store" });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.ok || !Array.isArray(body.rows)) throw new Error("lineup search failed");
  return body.rows as LineupSearchRow[];
}

// A mint can finish just before the refreshed project index reaches the shell.
const createdHere = new Map<string, string>();

export function boardMembership(project?: Project, projects?: Project[]) {
  if (!project || !projects) return () => true;
  const belongs = projectItems(project, projects, "object");
  const scope = toolDraftScope(project.id);
  return (id: string) => {
    const recent = createdHere.get(id);
    if (recent === undefined) return belongs(id);
    if (!projects.some(item => item.member_object_ids.includes(id))) return recent === scope;
    createdHere.delete(id);
    return belongs(id);
  };
}

export async function createComparisonBoard(title: string, payload: ComparisonBoardPayload) {
  const scope = toolDraftScope();
  const minted = await mintObject("comparison_board", title, payload);
  if (scope) createdHere.set(minted.object_id, scope);
  return minted;
}

export async function saveComparisonBoard(objectId: string, title: string, payload: ComparisonBoardPayload) {
  return updateObject(objectId, { title, payload });
}

export async function listComparisonBoards(): Promise<ObjectMetadata[]> {
  const objects = await listObjects("comparison_board");
  return objects.filter(object => !object.archived).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export async function pinComparisonBoardShare(objectId: string) {
  return pinShare(objectId);
}

export function comparisonBoardUrlSegment(objectId: string): string {
  return `cmp-${objectId.replace(/^obj-/, "")}`;
}

export function comparisonObjectIdFromSegment(segment: string): string | null {
  if (!/^cmp-[A-Za-z0-9_-]{1,70}$/.test(segment)) return null;
  return `obj-${segment.slice(4)}`;
}

export function newEntityId(): string {
  return typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `entity-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
