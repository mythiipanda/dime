import type { Pick } from "./trade-types";

export const pickKey = (pick: Pick) =>
  [
    pick.year,
    pick.round,
    pick.orig,
    pick.protection ?? "",
    pick.conditional ? "conditional" : "",
  ]
    .map((part) => encodeURIComponent(String(part)))
    .join("|");

export const pickLabel = (pick: Pick) =>
  `${pick.year} R${pick.round}${pick.orig ? ` (via ${pick.orig})` : ""}${pick.protection ? ` · ${pick.protection.toLowerCase()}` : ""}${pick.conditional ? " · conditional" : ""}`;

function pickParts(id: string): {
  year: number;
  round: number;
  orig: string;
  protection: string;
  conditional: boolean;
} {
  if (id.includes("|")) {
    const [year, round, orig, protection, conditional] = id
      .split("|")
      .map((part) => decodeURIComponent(part));
    return {
      year: Number(year),
      round: Number(round),
      orig: orig ?? "",
      protection: protection ?? "",
      conditional: conditional === "conditional",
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
  const pick = pickParts(id);
  return `${pick.year} R${pick.round}${pick.orig ? ` (via ${pick.orig})` : ""}${pick.protection ? ` · ${pick.protection.toLowerCase()}` : ""}${pick.conditional ? " · conditional" : ""}`;
}

export function parsePickId(id: string): Record<string, unknown> {
  const pick = pickParts(id);
  return {
    year: pick.year,
    round: pick.round,
    ...(pick.protection ? { protection: pick.protection } : {}),
  };
}
