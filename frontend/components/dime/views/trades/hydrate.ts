import { NBA_TEAM_ABBRS } from "@/lib/open-in-view";
import type { Package } from "./trade-types";
import { emptyPackage } from "./trade-utils";

type TradeSeed = import("@/lib/workbench-navigation").TradeConstructionSeed;

export function seedPartner(seeded: string): string {
  const candidates = ["DAL", "NYK"].filter((abbr) => abbr !== seeded);
  if (candidates.length > 0) return candidates[0];
  return NBA_TEAM_ABBRS.find((abbr) => abbr !== seeded) ?? "DAL";
}

export function hydrateLegs(legs: TradeSeed["legs"]): {
  teams: string[];
  pkgs: Package[];
} {
  const ringOrdered =
    legs.length > 1 &&
    new Set(legs.map((leg) => leg.from)).size === legs.length;
  let teams: string[];
  if (ringOrdered) {
    teams = [legs[0].from];
    let next = legs[0].to;
    const byFrom = new Map(legs.map((leg) => [leg.from, leg]));
    for (
      let steps = 0;
      steps < legs.length - 1 && byFrom.has(next);
      steps += 1
    ) {
      teams.push(next);
      next = byFrom.get(next)!.to;
    }
    if (teams.length !== legs.length) teams = [];
  } else {
    teams = [];
  }
  if (!teams.length) {
    teams = [];
    for (const leg of legs) {
      if (!teams.includes(leg.from)) teams.push(leg.from);
      if (!teams.includes(leg.to)) teams.push(leg.to);
    }
  }
  const pkgs = teams.map(() => emptyPackage());
  for (const leg of legs) {
    const index = teams.indexOf(leg.from);
    if (index < 0) continue;
    const players =
      typeof leg.players === "string"
        ? leg.players
            .split(",")
            .map((name) => name.trim())
            .filter(Boolean)
        : Array.isArray(leg.players)
          ? leg.players
          : [];
    for (const player of players) {
      if (!pkgs[index].players.includes(player))
        pkgs[index].players.push(player);
    }
    for (const pick of leg.picks ?? []) {
      const year =
        typeof pick.year === "number" ? pick.year : Number(pick.year);
      const round =
        typeof pick.round === "number" ? pick.round : Number(pick.round ?? 1);
      if (!Number.isFinite(year)) continue;
      const id = `${year}-${round}-${leg.from}`;
      if (!pkgs[index].picks.includes(id)) pkgs[index].picks.push(id);
    }
  }
  return { teams, pkgs };
}
