export const TEAM_COLORS: Record<string, string> = {
  ATL: "#E03A3E", BOS: "#007A33", BKN: "#000000", CHA: "#1D1160", CHI: "#CE1141",
  CLE: "#860038", DAL: "#00538C", DEN: "#0E2240", DET: "#C8102E", GSW: "#1D428A",
  HOU: "#CE1141", IND: "#002D62", LAC: "#C8102E", LAL: "#552583", MEM: "#5D76A9",
  MIA: "#98002E", MIL: "#00471B", MIN: "#0C2340", NOP: "#0C2340", NYK: "#F58426",
  OKC: "#007AC1", ORL: "#0077C0", PHI: "#006BB6", PHX: "#E56020", POR: "#E03A3E",
  SAC: "#5A2D81", SAS: "#C4CED4", TOR: "#CE1141", UTA: "#002B5C", WAS: "#002B5C",
};

export function teamColor(abbrev: unknown): string | null {
  if (typeof abbrev !== "string") return null;
  return TEAM_COLORS[abbrev.trim().toUpperCase()] ?? null;
}

export function playerHeadshotUrl(playerId: unknown): string | null {
  const id = typeof playerId === "number" ? playerId : typeof playerId === "string" && /^\d+$/.test(playerId) ? Number(playerId) : null;
  if (id == null || id <= 0) return null;
  return `https://cdn.nba.com/headshots/nba/latest/260x190/${id}.png`;
}
