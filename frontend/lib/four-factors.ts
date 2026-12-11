export const FOUR_FACTOR_KEYS = ["efg_pct", "tov_pct", "oreb_pct", "ftr"] as const;

export function formatFactorValue(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "-";
  return `${(value * 100).toFixed(1)}%`;
}
