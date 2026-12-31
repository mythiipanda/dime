const slotColor = (hue: number) => `color-mix(in oklch, oklch(0.64 0.17 ${hue}) 75%, var(--ink))`;

const PLAYER_SLOT_COLORS = [
  slotColor(255),
  slotColor(65),
  slotColor(175),
  slotColor(340),
];

export function playerSlotColor(index: number) {
  return PLAYER_SLOT_COLORS[index % PLAYER_SLOT_COLORS.length];
}

export function PlayerSlotDot({ index, className }: { index: number; className?: string }) {
  return <span aria-hidden="true" className={`inline-block h-2 w-2 shrink-0 rounded-full ${className ?? ""}`} style={{ backgroundColor: playerSlotColor(index) }} />;
}

export function playerColumnClass(count: number) {
  return count === 2 ? "grid-cols-1 sm:grid-cols-2" : count === 3 ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-1 sm:grid-cols-2 xl:grid-cols-4";
}

const GENERATIONAL_SUFFIXES = new Set(["jr", "jr.", "sr", "sr.", "ii", "iii", "iv", "v"]);

export function shortPlayerName(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const last = parts.at(-1);
  if (parts.length > 1 && last && GENERATIONAL_SUFFIXES.has(last.toLowerCase())) return `${parts.at(-2)} ${last}`;
  return last ?? name;
}

export function comparisonLabels(names: string[]) {
  const labels = names.map(shortPlayerName);
  return labels.map((label, index) => labels.indexOf(label) === labels.lastIndexOf(label) ? label : names[index]);
}
