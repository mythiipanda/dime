export type Zone = { zone: string; label?: string; x: number; y: number; att: number; makes: number; pct: number; league_pct?: number | null; delta_pp?: number | null };

function zoneText(zone: Zone) {
  return `${zone.zone ?? ""} ${zone.label ?? ""}`.toLowerCase();
}

function zoneFamilyRank(zone: Zone) {
  const raw = (zone.zone ?? "").toLowerCase();
  if (raw === "rim") return 0;
  if (raw === "short_mid") return 1;
  if (raw === "long_mid") return 2;
  if (raw === "corner_3") return 3;
  if (raw === "atb_3") return 4;
  const value = zoneText(zone);
  if (value.includes("restricted") || value.includes("rim")) return 0;
  if (value.includes("paint")) return 1;
  if (value.includes("mid")) return 2;
  if (value.includes("corner")) return 3;
  if (value.includes("break") || value.includes("three") || value.includes("atb") || value.includes("3")) return 4;
  return 5;
}

function zoneSideRank(zone: Zone) {
  const value = `${zone.label ?? ""} ${zone.zone ?? ""}`.toLowerCase();
  if (/(?:^|[\s_-])l(?:$|[\s_-])/.test(value) || value.includes("left")) return 1;
  if (/(?:^|[\s_-])r(?:$|[\s_-])/.test(value) || value.includes("right")) return 2;
  return 0;
}

export function canonicalZoneSort(zones: Zone[]): Zone[] {
  return [...zones].sort((a, b) => {
    const family = zoneFamilyRank(a) - zoneFamilyRank(b);
    if (family !== 0) return family;
    const side = zoneSideRank(a) - zoneSideRank(b);
    if (side !== 0) return side;
    const distance = Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y);
    if (distance !== 0) return distance;
    return zoneText(a).localeCompare(zoneText(b));
  });
}

