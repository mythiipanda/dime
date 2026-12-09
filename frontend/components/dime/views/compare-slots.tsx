import type { DataBarTone } from "../../ds/DataBar";

const PLAYER_SLOT_COLORS = ["var(--accent)", "var(--orange)", "var(--ink)", "var(--ink-3)"];
const PLAYER_SLOT_BAR_CLASSES: (string | undefined)[] = [undefined, "bg-orange", undefined, "bg-ink-3"];

export function playerSlotColor(index: number) {
  return PLAYER_SLOT_COLORS[index % PLAYER_SLOT_COLORS.length];
}

export function playerBarClassName(index: number) {
  return PLAYER_SLOT_BAR_CLASSES[index % PLAYER_SLOT_BAR_CLASSES.length];
}

export function playerBarTone(index: number): DataBarTone {
  return index === 0 ? "accent" : "ink";
}

export function PlayerSlotDot({ index, className }: { index: number; className?: string }) {
  return <span aria-hidden="true" className={`inline-block h-2 w-2 shrink-0 rounded-full ${className ?? ""}`} style={{ backgroundColor: playerSlotColor(index) }} />;
}

export function playerColumnClass(count: number) {
  return count === 2 ? "sm:grid-cols-2" : count === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2 xl:grid-cols-4";
}

export function shortPlayerName(name: string) {
  return name.trim().split(/\s+/).filter(Boolean).at(-1) ?? name;
}
