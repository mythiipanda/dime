import type { ScenarioMove } from "./capsheet-fixture";
import type { MoveGroupsMap } from "./move-groups";
import { mintObject, updateObjectDetailed, fetchOwnedObject, pinShare, readTokenFor, shareLink } from "./objects-client";
import { BACKEND } from "./chat";
import { toolDraftScope } from "./tool-draft-scope";

const mappingKey = (scope: string, team: string, season: string) => `dime_cap_draft${scope}:${team}:${season}`;
const latestKey = (scope: string, team: string) => `dime_cap_last${scope}:${team}`;

function readKey(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function retainMapping(scope: string, team: string, season: string, objectId: string) {
  try {
    window.localStorage.setItem(mappingKey(scope, team, season), objectId);
    window.localStorage.setItem(latestKey(scope, team), season);
  } catch {}
}

function clearMapping(scope: string, team: string, season: string, objectId: string) {
  try {
    const key = mappingKey(scope, team, season);
    if (readKey(key) !== objectId) return;
    window.localStorage.removeItem(key);
    if (readKey(latestKey(scope, team)) === season) window.localStorage.removeItem(latestKey(scope, team));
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

// Serialize successive edits, including a clear immediately after the first mint.
const writes = new Map<string, Promise<boolean>>();
type DraftTarget = { scope?: string | null; preserve?: string | null; projectId?: string };

export async function syncCapDraft(team: string, season: string, moves: ScenarioMove[], groups?: MoveGroupsMap, { scope = toolDraftScope(), preserve, projectId }: DraftTarget = {}): Promise<boolean> {
  if (scope === null) return false;
  const key = latestKey(scope, team);
  const write = Promise.resolve(writes.get(key)).then(() => writeCapDraft(scope, team, season, moves, groups, preserve, projectId));
  writes.set(key, write);
  try {
    return await write;
  } finally {
    if (writes.get(key) === write) writes.delete(key);
  }
}

async function writeCapDraft(scope: string, team: string, season: string, moves: ScenarioMove[], groups?: MoveGroupsMap, preserve?: string | null, projectId?: string) {
  if (scope !== toolDraftScope(projectId)) return false;
  const key = mappingKey(scope, team, season);
  const mapped = readKey(key);
  const existing = mapped === preserve ? null : mapped;
  if (moves.length === 0) {
    if (existing) {
      const archived = await updateObjectDetailed(existing, { archived: true });
      if (!archived.ok) {
        if (archived.permanent) clearMapping(scope, team, season, existing);
        return false;
      }
      clearMapping(scope, team, season, existing);
    }
    return true;
  }
  const revision = await fetchWarehouseBasis();
  if (scope !== toolDraftScope(projectId) || readKey(key) !== mapped) return false;
  const basis = revision ? { warehouse_revision: revision, evaluated_at: new Date().toISOString() } : undefined;
  const payload = payloadFor(team, season, moves, groups, basis);
  if (existing) {
    const updated = await updateObjectDetailed(existing, { payload });
    if (readKey(key) !== existing || scope !== toolDraftScope(projectId)) return false;
    if (updated.ok) {
      retainMapping(scope, team, season, existing);
      return true;
    }
    if (!updated.permanent) return false;
    clearMapping(scope, team, season, existing);
  }
  try {
    const partner = moves[0]?.group && groups?.[moves[0].group]?.partner;
    const title = partner ? `${team} trade with ${partner}` : `${team} working scenario`;
    const minted = await mintObject("cap_scenario", `${title} · ${season}`, payload, projectId);
    const current = readKey(key);
    if (scope !== toolDraftScope(projectId) || (current && current !== preserve)) return false;
    retainMapping(scope, team, season, minted.object_id);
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
  const objectId = capDraftObjectFor(team, season);
  return objectId ? readCapDraft(objectId, season) : null;
}

type UnavailableDraft = { unavailable: string; season: string; moves?: never };

export async function loadLastCapDraft(team: string, preferredSeason: string, scope = toolDraftScope()): Promise<CapDraft | UnavailableDraft | null> {
  if (scope === null) return null;
  const key = latestKey(scope, team);
  await writes.get(key);
  if (scope !== toolDraftScope()) return null;
  const last = readKey(key);
  const season = last && readKey(mappingKey(scope, team, last)) ? last : preferredSeason;
  const objectId = readKey(mappingKey(scope, team, season));
  if (!objectId) return null;
  const draft = await readCapDraft(objectId, season);
  return draft ?? { unavailable: objectId, season };
}

export async function openSavedCapDraft(team: string, season: string, objectId: string, scope: string) {
  // Finish pending edits against their original object before changing the team's working draft.
  const pending = writes.get(latestKey(scope, team));
  if ((pending && !await pending) || scope !== toolDraftScope()) return false;
  retainMapping(scope, team, season, objectId);
  return true;
}

export async function shareCapDraft(team: string, season: string, moves: ScenarioMove[], groups?: MoveGroupsMap, { scope = toolDraftScope(), preserve }: DraftTarget = {}): Promise<{ link: string } | null> {
  if (scope === null || !await syncCapDraft(team, season, moves, groups, { scope, preserve })) return null;
  if (scope !== toolDraftScope()) return null;
  const objectId = capDraftObjectFor(team, season);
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
  const scope = toolDraftScope();
  if (scope !== null) retainMapping(scope, team, season, objectId);
}

export function capDraftObjectFor(team: string, season: string): string | null {
  const scope = toolDraftScope();
  return scope === null ? null : readKey(mappingKey(scope, team, season));
}
