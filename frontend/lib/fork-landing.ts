import { adoptCapDraft } from "./cap-draft";
import { adoptTradeDraft, type TradeLegInput } from "./trade-draft";
import type { ScenarioMove } from "./capsheet-fixture";
import { writeCapHandoff } from "./cap-handoff";
import type { MoveGroupsMap } from "./move-groups";

export const TRADE_SEED_KEY = "dime_trade_seed_v1";

export function landCapFork(objectId: string, payload: { team: string; season: string; moves: ScenarioMove[]; groups?: MoveGroupsMap }) {
  adoptCapDraft(payload.team, payload.season, objectId);
  writeCapHandoff({ team: payload.team, season: payload.season, moves: payload.moves, source: "forked share", ...(payload.groups ? { groups: payload.groups } : {}) });
  window.location.href = "/?tab=cap";
}

export function landTradeFork(payload: { legs: unknown[]; season: string; tpes?: unknown[] }, objectId?: string) {
  try {
    if (objectId) adoptTradeDraft(payload.legs as TradeLegInput[], payload.season, objectId);
    window.sessionStorage.setItem(TRADE_SEED_KEY, JSON.stringify({ legs: payload.legs, season: payload.season, ...(payload.tpes ? { tpes: payload.tpes } : {}) }));
  } catch {}
  window.location.href = "/?tab=trades";
}

export function consumeTradeSeed(): { legs: unknown[]; season: string; tpes?: unknown[] } | null {
  try {
    const raw = window.sessionStorage.getItem(TRADE_SEED_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(TRADE_SEED_KEY);
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const candidate = parsed as Record<string, unknown>;
    if (!Array.isArray(candidate.legs) || candidate.legs.length === 0 || typeof candidate.season !== "string") return null;
    return candidate as { legs: unknown[]; season: string; tpes?: unknown[] };
  } catch {
    return null;
  }
}
