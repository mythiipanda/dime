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
  `h-9 min-w-0 max-w-full shrink cursor-pointer rounded-full border border-material-line bg-material-panel px-3 text-ui font-medium text-ink transition-colors hover:bg-material-inset focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent disabled:opacity-40 any-pointer-coarse:min-h-11 ${tapFeedback}`;
export const playerButton =
  `group relative min-h-11 w-full cursor-pointer px-4 py-1 text-left text-ui transition-colors after:absolute after:inset-x-4 after:bottom-0 after:h-px after:bg-material-line after:content-[''] last:after:hidden hover:bg-material-panel focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${tapFeedback}`;
