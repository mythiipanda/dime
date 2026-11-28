import { mintObject, updateObject, fetchOwnedObject } from "./objects-client";
import { fetchWarehouseBasis } from "./cap-draft";

export type TradeLegInput = { from: string; to: string; players?: string | string[]; picks?: Record<string, unknown>[] };

function playersOf(leg: TradeLegInput): string[] {
  if (typeof leg.players === "string") return leg.players.split(",").map(name => name.trim()).filter(Boolean).sort();
  if (Array.isArray(leg.players)) return leg.players.slice().sort();
  return [];
}

export function canonicalLegs(legs: TradeLegInput[]): { from: string; to: string; players: string[]; picks: string[] }[] {
  return legs.map(leg => ({
    from: leg.from,
    to: leg.to,
    players: playersOf(leg),
    picks: (leg.picks ?? []).map(pick => JSON.stringify(pick)).sort(),
  })).sort((a, b) => a.from === b.from ? a.to.localeCompare(b.to) : a.from.localeCompare(b.from));
}

function fnv1a(input: string): string {
  let high = 0x811c9dc5, low = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    low = Math.imul(low ^ (code & 0xff), 0x01000193);
    high = Math.imul(high ^ (code >>> 8), 0x01000193);
  }
  return (high >>> 0).toString(16).padStart(8, "0") + (low >>> 0).toString(16).padStart(8, "0");
}

export function constructionKey(legs: TradeLegInput[], season: string): string {
  return fnv1a(season + "|" + JSON.stringify(canonicalLegs(legs)));
}

const mappingKey = (key: string) => `dime_trade_draft:${key}`;

export function tradeDraftMapping(legs: TradeLegInput[], season: string): string | null {
  try {
    return window.localStorage.getItem(mappingKey(constructionKey(legs, season)));
  } catch {
    return null;
  }
}

function retainMapping(key: string, objectId: string) {
  try {
    window.localStorage.setItem(mappingKey(key), objectId);
    window.localStorage.setItem("dime_trade_last", key);
  } catch {}
}

function clearMapping(key: string) {
  try {
    window.localStorage.removeItem(mappingKey(key));
  } catch {}
}

function legsForPayload(legs: TradeLegInput[]) {
  return legs.map(leg => ({
    from: leg.from,
    to: leg.to,
    players: playersOf(leg),
    ...(leg.picks && leg.picks.length ? { picks: leg.picks } : {}),
  }));
}

export async function syncTradeDraft(legs: TradeLegInput[], season: string, tpes?: unknown[]): Promise<boolean> {
  if (!legs.length) return false;
  const key = constructionKey(legs, season);
  const existing = tradeDraftMapping(legs, season);
  const revision = await fetchWarehouseBasis();
  const basis = revision ? { warehouse_revision: revision, evaluated_at: new Date().toISOString() } : undefined;
  const payload = {
    legs: legsForPayload(legs),
    season,
    ...(tpes && tpes.length ? { tpes } : {}),
    ...(basis ? { basis } : {}),
  };
  if (existing) {
    const updated = await updateObject(existing, { payload });
    if (updated) return true;
    clearMapping(key);
  }
  try {
    const minted = await mintObject("trade_scenario", `${legs.map(leg => leg.from).join(" ↔ ")} trade · ${season}`, payload);
    retainMapping(key, minted.object_id);
    return true;
  } catch {
    return false;
  }
}

export async function loadTradeDraft(legs: TradeLegInput[], season: string): Promise<{ legs: TradeLegInput[]; season: string; tpes?: unknown[]; basis?: { warehouse_revision?: string; evaluated_at?: string } } | null> {
  const objectId = tradeDraftMapping(legs, season);
  if (!objectId) return null;
  const owned = await fetchOwnedObject(objectId);
  const payload = owned && typeof owned === "object" ? (owned as Record<string, unknown>).payload as Record<string, unknown> | undefined : undefined;
  if (!payload || !Array.isArray(payload.legs) || payload.legs.length === 0) return null;
  if ((owned as Record<string, unknown>).archived === true) return null;
  return {
    legs: payload.legs as TradeLegInput[],
    season: typeof payload.season === "string" ? payload.season : season,
    ...(Array.isArray(payload.tpes) ? { tpes: payload.tpes } : {}),
    ...(payload.basis && typeof payload.basis === "object" ? { basis: payload.basis as { warehouse_revision?: string; evaluated_at?: string } } : {}),
  };
}

export async function loadLastTradeDraft(): Promise<{ objectId: string; legs: TradeLegInput[]; season: string; tpes?: unknown[]; basis?: { warehouse_revision?: string; evaluated_at?: string } } | null> {
  let key: string | null = null;
  try {
    key = window.localStorage.getItem("dime_trade_last");
  } catch {}
  if (!key) return null;
  let objectId: string | null = null;
  try {
    objectId = window.localStorage.getItem(mappingKey(key));
  } catch {}
  if (!objectId) return null;
  const owned = await fetchOwnedObject(objectId);
  const payload = owned && typeof owned === "object" ? (owned as Record<string, unknown>).payload as Record<string, unknown> | undefined : undefined;
  if (!payload || !Array.isArray(payload.legs) || payload.legs.length === 0) return null;
  if ((owned as Record<string, unknown>).archived === true) return null;
  return {
    objectId,
    legs: payload.legs as TradeLegInput[],
    season: typeof payload.season === "string" ? payload.season : "2026-27",
    ...(Array.isArray(payload.tpes) ? { tpes: payload.tpes } : {}),
    ...(payload.basis && typeof payload.basis === "object" ? { basis: payload.basis as { warehouse_revision?: string; evaluated_at?: string } } : {}),
  };
}

export function adoptTradeDraft(legs: TradeLegInput[], season: string, objectId: string) {
  try {
    window.localStorage.setItem(mappingKey(constructionKey(legs, season)), objectId);
  } catch {}
}
