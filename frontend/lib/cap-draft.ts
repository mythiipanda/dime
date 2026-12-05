import type { ScenarioMove } from "./capsheet-fixture";
import type { MoveGroupsMap } from "./move-groups";
import { mintObject, updateObjectDetailed, fetchOwnedObject, pinShare, readTokenFor, shareLink } from "./objects-client";
import { BACKEND } from "./chat";

const mappingKey = (team: string, season: string) => `dime_cap_draft:${team}:${season}`;
const latestKey = (team: string) => `dime_cap_last:${team}`;

function draftMapping(team: string, season: string): string | null {
  try {
    return window.localStorage.getItem(mappingKey(team, season));
  } catch {
    return null;
  }
}

function latestSeason(team: string): string | null {
  try {
    return window.localStorage.getItem(latestKey(team));
  } catch {
    return null;
  }
}

function retainMapping(team: string, season: string, objectId: string) {
  try {
    window.localStorage.setItem(mappingKey(team, season), objectId);
    window.localStorage.setItem(latestKey(team), season);
  } catch {}
}

function clearMapping(team: string, season: string, objectId?: string) {
  try {
    if (objectId && window.localStorage.getItem(mappingKey(team, season)) !== objectId) return;
    window.localStorage.removeItem(mappingKey(team, season));
    if (window.localStorage.getItem(latestKey(team)) === season) window.localStorage.removeItem(latestKey(team));
  } catch {}
}

function payloadFor(team: string, season: string, moves: ScenarioMove[], groups?: MoveGroupsMap, basis?: { warehouse_revision: string; evaluated_at: string }) {
  return { team, season, moves, ...(groups && Object.keys(groups).length > 0 ? { groups } : {}), ...(basis ? { basis } : {}) };
}

export async function fetchWarehouseBasis(): Promise<string | null> {
  try {
    const response = await fetch(`${BACKEND}/api/warehouse/basis`);
    const body = await response.json().catch(() => null);
    return response.ok && body?.warehouse_revision ? String(body.warehouse_revision) : null;
  } catch {
    return null;
  }
}

export async function syncCapDraft(team: string, season: string, moves: ScenarioMove[], groups?: MoveGroupsMap): Promise<boolean> {
  const existing = draftMapping(team, season);
  if (moves.length === 0) {
    if (existing) {
      const archived = await updateObjectDetailed(existing, { archived: true });
      if (!archived.ok) {
        if (archived.permanent) clearMapping(team, season, existing);
        return false;
      }
      clearMapping(team, season, existing);
    }
    return true;
  }
  const revision = await fetchWarehouseBasis();
  const basis = revision ? { warehouse_revision: revision, evaluated_at: new Date().toISOString() } : undefined;
  const payload = payloadFor(team, season, moves, groups, basis);
  if (existing) {
    const updated = await updateObjectDetailed(existing, { payload });
    if (updated.ok) {
      retainMapping(team, season, existing);
      return true;
    }
    if (!updated.permanent) return false;
    clearMapping(team, season, existing);
  }
  try {
    const minted = await mintObject("cap_scenario", `${team} working scenario · ${season}`, payload);
    retainMapping(team, season, minted.object_id);
    return true;
  } catch {
    return false;
  }
}

type CapDraft = { moves: ScenarioMove[]; season: string; groups?: MoveGroupsMap; basis?: { warehouse_revision?: string; evaluated_at?: string } };

async function readCapDraft(objectId: string, season: string): Promise<CapDraft | null> {
  const owned = await fetchOwnedObject(objectId);
  const payload = owned && typeof owned === "object" ? (owned as Record<string, unknown>).payload as Record<string, unknown> | undefined : undefined;
  if (!payload || !Array.isArray(payload.moves) || payload.moves.length === 0) return null;
  if ((owned as Record<string, unknown>).archived === true) return null;
  return {
    moves: payload.moves as ScenarioMove[],
    season: typeof payload.season === "string" ? payload.season : season,
    ...(payload.groups && typeof payload.groups === "object" ? { groups: payload.groups as MoveGroupsMap } : {}),
    ...(payload.basis && typeof payload.basis === "object" ? { basis: payload.basis as { warehouse_revision?: string; evaluated_at?: string } } : {}),
  };
}

export async function loadCapDraft(team: string, season: string): Promise<CapDraft | null> {
  const objectId = draftMapping(team, season);
  if (!objectId) return null;
  return readCapDraft(objectId, season);
}

export async function loadLastCapDraft(team: string, preferredSeason: string): Promise<CapDraft | null> {
  const season = latestSeason(team) ?? preferredSeason;
  const objectId = draftMapping(team, season);
  if (objectId) {
    const restored = await readCapDraft(objectId, season);
    if (restored) return restored;
  }
  if (season === preferredSeason) return null;
  const fallback = draftMapping(team, preferredSeason);
  return fallback ? readCapDraft(fallback, preferredSeason) : null;
}

export async function shareCapDraft(team: string, season: string, moves: ScenarioMove[], groups?: MoveGroupsMap): Promise<{ link: string } | null> {
  const synced = await syncCapDraft(team, season, moves, groups);
  if (!synced) return null;
  const objectId = draftMapping(team, season);
  if (!objectId) return null;
  let readToken = readTokenFor(objectId);
  if (!readToken) {
    const owned = await fetchOwnedObject(objectId);
    readToken = owned?.read_token ?? null;
  }
  if (!readToken) return null;
  const pinned = await pinShare(objectId);
  if (!pinned) return null;
  return { link: shareLink(readToken) };
}

export function adoptCapDraft(team: string, season: string, objectId: string) {
  retainMapping(team, season, objectId);
}

export function capDraftObjectFor(team: string, season: string): string | null {
  return draftMapping(team, season);
}
