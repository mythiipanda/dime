import type { Package } from "./trade-types";
import { formatMoneyCompact } from "@/lib/money";

export const TRADE_SEASON = "2026-27";

export const money = (v: number) => formatMoneyCompact(v * 1_000_000);

export const normalizePlayerName = (name: string) =>
  name.toLowerCase().replace(/[^a-z]/g, "");

export const emptyPackage = (): Package => ({ players: [], picks: [] });

const tapFeedback =
  "touch-manipulation active:bg-material-panel [-webkit-tap-highlight-color:transparent]";
export const packageChip =
  `h-8 shrink-0 rounded-full border border-material-line bg-material-raised px-2.5 text-ui font-medium text-ink hover:bg-material-panel disabled:opacity-40 ${tapFeedback}`;
export const playerButton =
  `group flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 border-b border-material-line px-4 py-1.5 text-left text-ui transition-colors hover:bg-material-panel focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${tapFeedback}`;
