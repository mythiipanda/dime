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

function surfaceHsl(abbrev: unknown): [number, number, number] | null {
  const color = teamColor(abbrev);
  if (!color) return null;
  const hsl = hexToHsl(color);
  if (!hsl) return null;
  const [h, s0, l0] = hsl;
  const l = Math.min(0.52, Math.max(0.32, l0));
  const s = s0 > 0.05 ? Math.min(0.68, Math.max(0.34, s0)) : s0;
  return [h, s, l];
}

function hslCss([h, s, l]: [number, number, number]): string {
  return `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`;
}

export function surfaceTeamColor(abbrev: unknown): string | null {
  const hsl = surfaceHsl(abbrev);
  return hsl ? hslCss(hsl) : teamColor(abbrev);
}

function hueDistance(a: number, b: number): number {
  return Math.abs(((a - b + 540) % 360) - 180);
}

function clampLightness(value: number): number {
  return Math.min(0.58, Math.max(0.28, value));
}

export function surfaceTeamColorPair(away: unknown, home: unknown): { away: string | null; home: string | null } {
  const a = surfaceHsl(away);
  const b = surfaceHsl(home);
  if (!a || !b) return { away: surfaceTeamColor(away), home: surfaceTeamColor(home) };
  const chromatic = a[1] > 0.12 && b[1] > 0.12;
  const closeHue = chromatic && hueDistance(a[0], b[0]) < 16;
  const closeNeutral = a[1] <= 0.12 && b[1] <= 0.12 && Math.abs(a[2] - b[2]) < 0.12;
  if ((!closeHue && !closeNeutral) || Math.abs(a[2] - b[2]) >= 0.12) return { away: hslCss(a), home: hslCss(b) };
  const midpoint = (a[2] + b[2]) / 2;
  const darker = clampLightness(midpoint - 0.08);
  const lighter = clampLightness(midpoint + 0.08);
  const awayDarker = a[2] <= b[2];
  return {
    away: hslCss([a[0], a[1], awayDarker ? darker : lighter]),
    home: hslCss([b[0], b[1], awayDarker ? lighter : darker]),
  };
}


function luminanceChannel(channel: number): number {
  const srgb = channel / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
}

function relativeLuminance(hexColor: string): number {
  const red = parseInt(hexColor.slice(1, 3), 16);
  const green = parseInt(hexColor.slice(3, 5), 16);
  const blue = parseInt(hexColor.slice(5, 7), 16);
  return 0.2126 * luminanceChannel(red) + 0.7152 * luminanceChannel(green) + 0.0722 * luminanceChannel(blue);
}

function mixTowardWhite(hexColor: string, amount: number): string {
  const lift = (channel: number) => Math.round(channel + (255 - channel) * amount).toString(16).padStart(2, "0");
  return `#${lift(parseInt(hexColor.slice(1, 3), 16))}${lift(parseInt(hexColor.slice(3, 5), 16))}${lift(parseInt(hexColor.slice(5, 7), 16))}`;
}

function hslToHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    const value = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255).toString(16).padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

const TEAM_DARK_LUMINANCE_FLOOR = 0.12;

export function liftTeamColor(color: string, floor: number = TEAM_DARK_LUMINANCE_FLOOR): string {
  if (relativeLuminance(color) >= floor) return color;
  const hsl = hexToHsl(color);
  if (!hsl || hsl[1] < 0.08) {
    let lifted = color;
    for (let amount = 0.15; amount <= 1 && relativeLuminance(lifted) < floor; amount += 0.05) {
      lifted = mixTowardWhite(color, amount);
    }
    return lifted;
  }
  const [h, s] = hsl;
  for (let lightness = hsl[2]; lightness <= 0.92; lightness += 0.02) {
    const candidate = hslToHex(h, s, lightness);
    if (relativeLuminance(candidate) >= floor) return candidate;
  }
  return hslToHex(h, s, 0.92);
}
export function playerHeadshotUrl(playerId: unknown): string | null {
  const id = typeof playerId === "number" ? playerId : typeof playerId === "string" && /^\d+$/.test(playerId) ? Number(playerId) : null;
  if (id == null || id <= 0) return null;
  return `https://cdn.nba.com/headshots/nba/latest/260x190/${id}.png`;
}
