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

function hexToHsl(hex: string): [number, number, number] | null {
  const raw = hex.replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(raw)) return null;
  const r = parseInt(raw.slice(0, 2), 16) / 255;
  const g = parseInt(raw.slice(2, 4), 16) / 255;
  const b = parseInt(raw.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (max === r) h = 60 * (((g - b) / d) % 6);
  else if (max === g) h = 60 * ((b - r) / d + 2);
  else h = 60 * ((r - g) / d + 4);
  if (h < 0) h += 360;
  return [h, s, l];
}

function identityHue(h: number): number {
  const zones: Array<{ center: number; half: number; dir: 1 | -1 }> = [
    { center: 145, half: 24, dir: 1 },
    { center: 356, half: 20, dir: -1 },
  ];
  for (const zone of zones) {
    const distance = ((h - zone.center + 540) % 360) - 180;
    if (Math.abs(distance) < zone.half) {
      return (zone.center + zone.dir * (zone.half + 18) + 360) % 360;
    }
  }
  return h;
}

export function surfaceTeamColor(abbrev: unknown): string | null {
  const color = teamColor(abbrev);
  if (!color) return null;
  const hsl = hexToHsl(color);
  if (!hsl) return color;
  const [h0, s0, l0] = hsl;
  const h = identityHue(h0);
  const l = Math.min(0.62, Math.max(0.45, l0));
  const s = s0 > 0.05 ? Math.min(0.62, Math.max(0.3, s0)) : s0;
  return `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`;
}


function luminanceChannel(channel: number): number {
  const srgb = channel / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hexColor: string): number {
  const red = parseInt(hexColor.slice(1, 3), 16);
  const green = parseInt(hexColor.slice(3, 5), 16);
  const blue = parseInt(hexColor.slice(5, 7), 16);
  return 0.2126 * luminanceChannel(red) + 0.7152 * luminanceChannel(green) + 0.0722 * luminanceChannel(blue);
}

function mixTowardWhite(hexColor: string, amount: number): string {
  const lift = (channel: number) => Math.round(channel + (255 - channel) * amount).toString(16).padStart(2, "0");
  return `#${lift(parseInt(hexColor.slice(1, 3), 16))}${lift(parseInt(hexColor.slice(3, 5), 16))}${lift(parseInt(hexColor.slice(5, 7), 16))}`;
}

export const TEAM_DARK_LUMINANCE_FLOOR = 0.12;

export function liftTeamColor(color: string, floor: number = TEAM_DARK_LUMINANCE_FLOOR): string {
  if (relativeLuminance(color) >= floor) return color;
  let lifted = color;
  for (let amount = 0.15; amount <= 1 && relativeLuminance(lifted) < floor; amount += 0.05) {
    lifted = mixTowardWhite(color, amount);
  }
  return lifted;
}
export function playerHeadshotUrl(playerId: unknown): string | null {
  const id = typeof playerId === "number" ? playerId : typeof playerId === "string" && /^\d+$/.test(playerId) ? Number(playerId) : null;
  if (id == null || id <= 0) return null;
  return `https://cdn.nba.com/headshots/nba/latest/260x190/${id}.png`;
}
