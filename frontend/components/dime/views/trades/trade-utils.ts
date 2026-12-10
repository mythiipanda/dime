import { nbaTeams } from "@/lib/teams";
import type { Package } from "./trade-types";

export const TRADE_SEASON = "2026-27";

export const money = (v: number) => `$${v.toFixed(1)}M`;

export const normalizePlayerName = (name: string) =>
  name.toLowerCase().replace(/[^a-z]/g, "");

export const emptyPackage = (): Package => ({ players: [], picks: [] });

export function teamNickname(abbr: string): string {
  const name = nbaTeams.find((team) => team.abbr === abbr)?.name ?? abbr;
  if (name.endsWith("Trail Blazers")) return "Trail Blazers";
  return name.split(" ").at(-1) ?? name;
}

export const tapFeedback =
  "touch-manipulation transition-colors active:bg-field [-webkit-tap-highlight-color:transparent]";
export const chipButton =
  `h-7 shrink-0 rounded-full border border-line bg-surface px-2.5 text-meta text-ink-2 hover:bg-hover disabled:opacity-40 ${tapFeedback}`;
export const packageChip =
  `h-6 shrink-0 rounded-full border border-line bg-surface px-2 text-meta text-ink-2 hover:bg-hover disabled:opacity-40 ${tapFeedback}`;
export const playerButton =
  `w-full flex items-center justify-between gap-2 border-b border-line-soft px-3 py-[5.5px] text-left text-ui hover:bg-hover ${tapFeedback}`;
