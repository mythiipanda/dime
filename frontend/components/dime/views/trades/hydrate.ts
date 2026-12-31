import { NBA_TEAM_ABBRS } from "@/lib/open-in-view";
import type { Package } from "./trade-types";
import { emptyPackage } from "./trade-utils";
import { parsePickId, pickKey } from "./pick-utils";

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
  const teams = [...new Set(legs.flatMap(leg => [leg.from, leg.to]))];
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
    const picks: string[] = [];
    for (const pick of leg.picks ?? []) {
      const year =
        typeof pick.year === "number" ? pick.year : Number(pick.year);
      const round =
        typeof pick.round === "number" ? pick.round : Number(pick.round ?? 1);
      if (!Number.isFinite(year)) continue;
      const id = pickKey({
        year, round,
        orig: typeof pick.orig === "string" ? pick.orig : leg.from,
        protection: typeof pick.protection === "string" ? pick.protection : null,
        conditional: pick.conditional === true,
        swap: pick.swap === true,
      });
      picks.push(id);
      if (!pkgs[index].picks.includes(id)) pkgs[index].picks.push(id);
    }
    (pkgs[index].destinations ??= []).push({ to: leg.to, players, picks });
  }
  return { teams, pkgs };
}

export function tradePackageLegs(teams: string[], pkgs: Package[]) {
  return teams.flatMap((from, index) => {
    const pkg = pkgs[index] ?? emptyPackage();
    const defaultTo = teams[(index + 1) % teams.length];
    const legs = (pkg.destinations ?? []).filter(leg => teams.includes(leg.to)).map(leg => ({
      from, to: leg.to,
      players: leg.players.filter(player => pkg.players.includes(player)),
      picks: leg.picks.filter(pick => pkg.picks.includes(pick)),
    }));
    const players = pkg.players.filter(player => !legs.some(leg => leg.players.includes(player)));
    const picks = pkg.picks.filter(pick => !legs.some(leg => leg.picks.includes(pick)));
    if (players.length || picks.length) {
      const target = legs.find(leg => leg.to === defaultTo);
      if (target) {
        target.players.push(...players);
        target.picks.push(...picks);
      } else {
        legs.push({ from, to: defaultTo, players, picks });
      }
    }
    return legs;
  });
}

export function tradeLegs(teams: string[], pkgs: Package[]) {
  return tradePackageLegs(teams, pkgs).map(leg => ({ ...leg, picks: leg.picks.map(parsePickId) }));
}
