import type { Pick } from "./trade-types";

export const pickKey = (pick: Omit<Pick, "summary">) =>
  [
    pick.year,
    pick.round,
    pick.orig,
    pick.protection ?? "",
    pick.conditional ? "conditional" : "",
    ...(pick.swap ? ["swap"] : []),
  ]
    .map((part) => encodeURIComponent(String(part)))
    .join("|");

export const pickLabel = (pick: Omit<Pick, "summary">) =>
  `${pick.year} R${pick.round}${pick.swap ? " swap" : ""}${pick.orig ? ` (via ${pick.orig})` : ""}${pick.protection ? `, ${pick.protection.toLowerCase()}` : ""}${pick.conditional ? ", conditional" : ""}`;

function pickParts(id: string): {
  year: number;
  round: number;
  orig: string;
  protection: string;
  conditional: boolean;
  swap?: boolean;
} {
  if (id.includes("|")) {
    const [year, round, orig, protection, conditional, swap] = id
      .split("|")
      .map((part) => decodeURIComponent(part));
    return {
      year: Number(year),
      round: Number(round),
      orig: orig ?? "",
      protection: protection ?? "",
      conditional: conditional === "conditional",
      swap: swap === "swap",
    };
  }
  const [year, round, orig] = id.split("-");
  return {
    year: Number(year),
    round: Number(round),
    orig: orig ?? "",
    protection: "",
    conditional: false,
  };
}

export function pickIdLabel(id: string): string {
  return pickLabel(pickParts(id));
}

export function parsePickId(id: string): Record<string, unknown> {
  const pick = pickParts(id);
  return {
    year: pick.year,
    round: pick.round,
    ...(pick.swap ? { swap: true } : {}),
    ...(pick.protection ? { protection: pick.protection } : {}),
  };
}
