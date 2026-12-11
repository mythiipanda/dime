import type { Package } from "./trade-types";
import { formatMoneyCompact } from "@/lib/money";

export const TRADE_SEASON = "2026-27";

export const money = (v: number) => formatMoneyCompact(v * 1_000_000);

export const normalizePlayerName = (name: string) =>
  name.toLowerCase().replace(/[^a-z]/g, "");

export const emptyPackage = (): Package => ({ players: [], picks: [] });

const tapFeedback =
  "touch-manipulation transition-colors active:bg-field [-webkit-tap-highlight-color:transparent]";
export const packageChip =
  `h-6 shrink-0 rounded-full border border-line bg-surface px-2 text-meta text-ink-2 hover:bg-hover disabled:opacity-40 ${tapFeedback}`;
export const playerButton =
  `group w-full flex cursor-pointer items-center justify-between gap-2 border-b border-line-soft px-3 py-[3px] text-left text-ui hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${tapFeedback}`;
