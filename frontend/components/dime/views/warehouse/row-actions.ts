import { resolvePlayers } from "@/lib/api";
import { DEFAULT_SEASON, comparePicksKey, type Pick } from "../compare-types";
import type { SampleShape, WarehouseRow } from "./sample-grid";

export type PlayerReference = {
  name: string;
  id: number | null;
  team: string;
  season: string | null;
};

function normalizedSeason(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).trim();
  return /^\d{4}-\d{2}$/.test(text) ? text : null;
}

export function playerReferenceForRow(row: WarehouseRow, shape: SampleShape): PlayerReference | null {
  if (!shape.playerNameCol) return null;
  const rawName = row[shape.playerNameCol];
  if (typeof rawName !== "string" || !rawName.trim()) return null;
  const entries = Object.entries(row);
  const idEntry = entries.find(([key, value]) => /^(player_?id|nba_player_id)$/i.test(key) && typeof value === "number" && Number.isSafeInteger(value) && value > 0);
  const teamKey = entries.find(([key]) => shape.teamCols.has(key))?.[0];
  const rawTeam = teamKey ? row[teamKey] : null;
  const seasonEntry = entries.find(([key]) => /^_?season$/i.test(key));
  return {
    name: rawName.trim(),
    id: idEntry?.[1] as number ?? null,
    team: typeof rawTeam === "string" ? rawTeam : "",
    season: seasonEntry ? normalizedSeason(seasonEntry[1]) : null,
  };
}

export function playerReferenceKey(player: PlayerReference): string {
  return `${player.id ?? "name"}:${player.name.toLowerCase()}:${player.season ?? ""}:${player.team}`;
}

export function openPlayerDetail(player: PlayerReference) {
  const url = new URL(window.location.href);
  url.searchParams.set("tab", "history");
  url.searchParams.set("player", player.name);
  if (player.season) url.searchParams.set("season", player.season);
  else url.searchParams.delete("season");
  url.searchParams.delete("pin_player");
  url.searchParams.delete("pin_season");
  url.searchParams.delete("window");
  url.searchParams.delete("team");
  window.history.pushState({}, "", url);
  window.dispatchEvent(typeof PopStateEvent === "function" ? new PopStateEvent("popstate") : new Event("popstate"));
}

async function comparePickFor(player: PlayerReference): Promise<Pick | null> {
  let id = player.id;
  if (id == null) {
    try {
      const hits = await resolvePlayers(player.name, 1);
      id = hits[0]?.id ?? null;
    } catch {
      id = null;
    }
  }
  if (id == null) return null;
  return { id, name: player.name, season: player.season ?? DEFAULT_SEASON };
}

function readComparePicks(key: string): Pick[] {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    return Array.isArray(saved) ? saved.filter((item): item is Pick => typeof item?.id === "number" && typeof item?.name === "string" && typeof item?.season === "string").slice(0, 4) : [];
  } catch {
    return [];
  }
}

export async function addPlayerToCompare(player: PlayerReference, pinned: PlayerReference | null): Promise<"added" | "missing" | "full"> {
  const key = comparePicksKey();
  const references = pinned && playerReferenceKey(pinned) !== playerReferenceKey(player) ? [player, pinned] : [player];
  const picks = (await Promise.all(references.map(comparePickFor))).filter((pick): pick is Pick => pick != null);
  if (!key || key !== comparePicksKey() || picks.length !== references.length) return "missing";
  const existing = readComparePicks(key);
  const additions = picks.filter(pick => !existing.some(entry => entry.id === pick.id));
  if (existing.length + additions.length > 4) return "full";
  existing.push(...additions);
  try {
    window.localStorage.setItem(key, JSON.stringify(existing));
  } catch {
    return "missing";
  }
  window.dispatchEvent(new CustomEvent("dime:navigate", { detail: { tab: "compare" } }));
  return "added";
}
