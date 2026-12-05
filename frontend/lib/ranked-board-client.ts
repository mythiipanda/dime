import { mintObject, updateObject, fetchOwnedObject } from "./objects-client";

export interface RankedBoardEntry {
  name: string;
  tier: number;
  note?: string;
  player_id?: number;
}

export interface RankedBoardPayload {
  population: "draft" | "free_agency";
  season: string;
  entries: RankedBoardEntry[];
  tiers?: { label: string }[];
}

export function validRankedBoardPayload(payload: unknown): RankedBoardPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const shape = payload as Record<string, unknown>;
  if (shape.population !== "draft" && shape.population !== "free_agency") return null;
  if (typeof shape.season !== "string" || !shape.season) return null;
  if (!Array.isArray(shape.entries) || shape.entries.length === 0) return null;
  for (const entry of shape.entries) {
    if (!entry || typeof entry !== "object") return null;
    const e = entry as Record<string, unknown>;
    if (typeof e.name !== "string" || typeof e.tier !== "number") return null;
  }
  return shape as unknown as RankedBoardPayload;
}

export async function mintRankedBoard(title: string, payload: RankedBoardPayload): Promise<{ object_id: string; read_token: string } | null> {
  try {
    const minted = await mintObject("ranked_board", title, payload);
    return { object_id: minted.object_id, read_token: minted.read_token };
  } catch {
    return null;
  }
}

export async function syncRankedBoard(objectId: string, payload: RankedBoardPayload, title?: string): Promise<boolean> {
  const patch: { payload: RankedBoardPayload; title?: string } = { payload };
  if (title && title.trim()) patch.title = title.trim();
  return updateObject(objectId, patch);
}

export async function loadRankedBoard(objectId: string): Promise<{ title: string; payload: RankedBoardPayload } | null> {
  const owned = await fetchOwnedObject(objectId);
  if (!owned || typeof owned !== "object") return null;
  const shape = owned as Record<string, unknown>;
  if (shape.archived === true) return null;
  const payload = validRankedBoardPayload((shape as { payload?: unknown }).payload);
  if (!payload) return null;
  return { title: typeof shape.title === "string" ? shape.title : "Board", payload };
}

export function moveEntry(entries: RankedBoardEntry[], index: number, direction: -1 | 1): RankedBoardEntry[] {
  const target = index + direction;
  if (index < 0 || target < 0 || target >= entries.length) return entries;
  const next = [...entries];
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item);
  return next;
}

export const POPULATION_LABELS: Record<RankedBoardPayload["population"], string> = {
  draft: "Draft big board",
  free_agency: "Free-agency target list",
};
