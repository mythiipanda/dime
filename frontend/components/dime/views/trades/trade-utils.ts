import type { Package } from "./trade-types";

export const TRADE_SEASON = "2026-27";

export const money = (v: number) => `$${v.toFixed(1)}M`;

export const normalizePlayerName = (name: string) =>
  name.toLowerCase().replace(/[^a-z]/g, "");

export const emptyPackage = (): Package => ({ players: [], picks: [] });

export const tapFeedback =
  "touch-manipulation transition-colors active:bg-field [-webkit-tap-highlight-color:transparent]";
export const chipButton =
  `h-7 shrink-0 rounded-full border border-line bg-surface px-2.5 text-meta text-ink-2 hover:bg-hover disabled:opacity-40 ${tapFeedback}`;
export const packageChip =
  `h-6 shrink-0 rounded-full border border-line bg-surface px-2 text-meta text-ink-2 hover:bg-hover disabled:opacity-40 ${tapFeedback}`;
export const playerButton =
  `w-full flex items-center justify-between gap-2 border-b border-line-soft px-3 py-[5.5px] text-left text-ui hover:bg-hover ${tapFeedback}`;
export const quietActionButton =
  `h-7 rounded-full px-2 text-meta font-medium text-ink-3 hover:bg-hover hover:text-ink ${tapFeedback}`;
export const primaryActionButton =
  `h-7 rounded-full bg-accent px-3 text-meta font-bold text-page shadow-hairline hover:opacity-90 disabled:opacity-40 ${tapFeedback}`;
export const outlineActionButton =
  `h-7 rounded-full border border-line bg-surface px-3 text-meta font-medium text-ink-2 shadow-hairline hover:bg-hover hover:text-ink ${tapFeedback}`;
