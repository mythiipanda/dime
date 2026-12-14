import { formatMoneyCompact, formatSignedNumber } from "./numeric-semantics";
export function unitEmbeddedInline(unit: string | undefined): boolean {
  return unit === "%" || unit === "fraction_0_1" || unit === "usd_dollars" || unit === "usd_millions" || Boolean(unit && unit.startsWith("$"));
}

const UNIT_PHRASES: Record<string, string> = {
  points_per_100_vs_average: "Points per 100 possessions vs. average",
};

export function unitPhrase(unit: string | undefined): string {
  if (!unit) return "Unit not declared";
  const exact = UNIT_PHRASES[unit];
  if (exact) return exact;
  const words = unit.replace(/\//g, " per ").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Unit not declared";
}

export function formatHeadlineMetric(value: unknown, unit: string | undefined): string {
  if (value === null || value === undefined) return "-";
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return String(value);
  if (unit && unit.startsWith("$") && unit.length <= 3) {
    return `$${num}${unit.slice(1)}`;
  }
  if (unit === "points_per_100_vs_average") return formatSignedNumber(num, 1);
  if (unit === "fraction_0_1") return `${parseFloat((num * 100).toFixed(1))}%`;
  if (unit === "%") return `${num}%`;
  if (unit === "usd_dollars" || unit === "usd_millions") {
    const dollars = unit === "usd_millions" ? num * 1_000_000 : num;
    const abs = Math.abs(dollars);
    const sign = dollars < 0 ? "−" : "";
    if (abs >= 1_000_000_000_000) return `${sign}$${(abs / 1_000_000_000_000).toFixed(1)}T`;
    if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(1)}B`;
    return formatMoneyCompact(dollars);
  }
  if (Number.isInteger(num)) {
    const abs = Math.abs(num);
    if (abs >= 1_000_000_000_000) return `${(num / 1_000_000_000_000).toFixed(1)}T`;
    if (abs >= 1_000_000_000) return `${(num / 1_000_000_000).toFixed(1)}B`;
    if (abs >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
    if (abs >= 10_000) return num.toLocaleString("en-US");
    return String(value);
  }
  return String(value);
}

export function displayUnit(unit: string | undefined, value: unknown): string {
  if (!unit) return "Unit not declared";
  const num = typeof value === "number" ? value : Number(value);
  if (num === 1 && /^[a-z]+s$/.test(unit) && !/(ss|us|is)$/.test(unit)) return unit.slice(0, -1);
  return unit;
}
