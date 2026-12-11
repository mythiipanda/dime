export type Measure = {
  value: number;
  sortValue: number;
  unit: string;
  currency: boolean;
  explicitPlus: boolean;
  decimals: number;
};

export type MeasureColumnProfile = {
  numeric: boolean;
  precision: number | null;
  unit: string;
  currency: boolean;
  mixedUnits: boolean;
  signed: boolean;
  semanticSign: boolean;
  yearish: boolean;
};

const NUMBER_PATTERN = String.raw`[+\-−]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;
const MEASURE_RE = new RegExp(String.raw`^(${NUMBER_PATTERN})\s*(%|pts?|x|yrs?|years?)?$`, "i");
const CURRENCY_RE = new RegExp(String.raw`^([+\-−]?)\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(mm|bn|m|b|k)?$`, "i");

function normalizeUnit(unit: string | undefined): string {
  if (!unit) return "";
  const lower = unit.toLowerCase();
  if (lower === "%") return "%";
  if (lower === "mm") return "M";
  if (lower === "bn") return "B";
  if (lower === "m" || lower === "b" || lower === "k") return lower.toUpperCase();
  if (lower === "year" || lower === "years") return "yrs";
  if (lower === "pt" || lower === "pts") return "pts";
  return lower;
}

function currencyScale(unit: string): number {
  if (unit === "B") return 1_000_000_000;
  if (unit === "M") return 1_000_000;
  if (unit === "K") return 1_000;
  return 1;
}

function measureFromParts(rawNumber: string, rawUnit: string | undefined, currency: boolean): Measure | null {
  const value = Number(rawNumber.replace(/,/g, "").replace(/^−/, "-"));
  if (!Number.isFinite(value)) return null;
  const fraction = rawNumber.split(".")[1] ?? "";
  const unit = normalizeUnit(rawUnit);
  return {
    value,
    sortValue: currency ? value * currencyScale(unit) : value,
    unit,
    currency,
    explicitPlus: rawNumber.trim().startsWith("+"),
    decimals: fraction.length,
  };
}

function measureFromMatch(match: RegExpMatchArray, currency: boolean): Measure | null {
  return measureFromParts(match[1], match[2], currency);
}

export function parseMeasure(value: unknown): Measure | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? { value, sortValue: value, unit: "", currency: false, explicitPlus: false, decimals: 0 } : null;
  }
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  const currency = text.match(CURRENCY_RE);
  if (currency) return measureFromParts(`${currency[1]}${currency[2]}`, currency[3], true);
  const measure = text.match(MEASURE_RE);
  return measure ? measureFromMatch(measure, false) : null;
}

function isMeasureColumn(values: unknown[], explicit = false): boolean {
  if (explicit) return true;
  let total = 0;
  let measures = 0;
  for (const value of values) {
    if (value == null || value === "" || Array.isArray(value)) continue;
    total += 1;
    if (parseMeasure(value)) measures += 1;
  }
  if (!total) return false;
  return measures === total || (total >= 2 && measures / total >= 0.8);
}

function exactAt(values: number[], places: number): boolean {
  return values.every(value => Math.abs(value * 10 ** places - Math.round(value * 10 ** places)) < 1e-9);
}

function columnPrecision(measures: Measure[]): number | null {
  if (!measures.length) return null;
  const values = measures.map(measure => measure.value);
  const sourceDecimals = Math.max(...measures.map(measure => measure.decimals));
  if (values.every(value => Number.isInteger(value)) && sourceDecimals === 0) return 0;
  if (values.every(value => Math.abs(value) < 1)) {
    const smallest = Math.min(...values.filter(value => value !== 0).map(value => Math.abs(value)));
    const leadingZeros = Number.isFinite(smallest) ? Math.max(0, Math.floor(-Math.log10(smallest))) : 0;
    return smallest >= 0.1 ? 3 : Math.min(8, 4 + leadingZeros);
  }
  return Math.max(sourceDecimals, exactAt(values, 1) ? 1 : 2);
}

function semanticSignedColumn(key: string, label: string): boolean {
  return /(plus.?minus|\+\/-|\+-|\bnet(?:[\s_-]*(?:rating|rtg))?\b|\bmargin\b)/i.test(`${key} ${label}`);
}

export function measureColumnProfile(values: unknown[], key = "", label = "", explicit = false): MeasureColumnProfile {
  const keys = `${key} ${label}`;
  const identifier = /(^|[_\s])(id|ids|uuid|guid)([_\s]|$)|_id\b/i.test(keys);
  const numeric = explicit ? true : isMeasureColumn(values) && !identifier;
  const measures = values.map(parseMeasure).filter((measure): measure is Measure => measure != null);
  const units = [...new Set(measures.map(measure => measure.unit).filter(Boolean))];
  const yearish = /season|year/i.test(keys) || (measures.length > 0 && measures.every(measure => Number.isInteger(measure.value) && measure.value >= 1900 && measure.value <= 2100));
  const positive = measures.some(measure => measure.value > 0);
  const negative = measures.some(measure => measure.value < 0);
  const explicitPlus = measures.some(measure => measure.explicitPlus);
  const semanticSign = semanticSignedColumn(key, label);
  return {
    numeric,
    precision: columnPrecision(measures),
    unit: units.length === 1 ? units[0] : "",
    currency: measures.some(measure => measure.currency),
    mixedUnits: units.length > 1,
    signed: explicitPlus || semanticSign || (positive && negative),
    semanticSign,
    yearish,
  };
}

export function formatSignedNumber(value: number, precision = 1): string {
  if (!Number.isFinite(value)) return "-";
  const rounded = Math.round(value * 10 ** precision) / 10 ** precision;
  if (rounded === 0) return (0).toFixed(precision);
  const sign = rounded > 0 ? "+" : "−";
  return `${sign}${Math.abs(rounded).toLocaleString("en-US", { minimumFractionDigits: precision, maximumFractionDigits: precision })}`;
}

export function formatMoneyCompact(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "-";
  const sign = value < 0 ? "−" : "";
  const absolute = Math.abs(value);
  if (absolute >= 1_000_000 || Math.round(absolute / 1_000) >= 1_000) {
    return `${sign}$${(absolute / 1_000_000).toFixed(1)}M`;
  }
  if (absolute >= 1_000) return `${sign}$${Math.round(absolute / 1_000)}K`;
  return `${sign}$${Math.round(absolute).toLocaleString("en-US")}`;
}

export function measureHeaderLabel(label: string, profile: MeasureColumnProfile): string {
  if (!profile.numeric || !profile.unit || profile.unit === "%" || profile.currency) return label;
  if (label.toLowerCase().includes(profile.unit.toLowerCase())) return label;
  return `${label} (${profile.unit})`;
}

function groupedNumber(value: number, precision: number, yearish: boolean): string {
  return Math.abs(value).toLocaleString("en-US", {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
    useGrouping: !yearish,
  });
}

export function formatMeasure(value: unknown, profile: MeasureColumnProfile): { text: string; tone: "good" | "bad" | "neutral" } | null {
  const measure = parseMeasure(value);
  if (!measure || !profile.numeric) return null;
  const precision = profile.precision ?? (Number.isInteger(measure.value) ? 0 : Math.abs(measure.value) < 1 ? 3 : 2);
  const rounded = Math.round(measure.value * 10 ** precision) / 10 ** precision;
  const sign = rounded < 0 ? "−" : profile.signed && rounded > 0 ? "+" : "";
  const tone = profile.semanticSign && rounded !== 0 ? (rounded > 0 ? "good" : "bad") : "neutral";
  if (measure.currency) {
    const currencyPrecision = measure.decimals;
    const currencyRounded = Math.round(measure.value * 10 ** currencyPrecision) / 10 ** currencyPrecision;
    return { text: `${sign}$${groupedNumber(currencyRounded, currencyPrecision, false)}${measure.unit}`, tone };
  }
  const compactUnit = measure.unit === "%";
  const headerOwnsUnit = measure.unit && measure.unit === profile.unit && !compactUnit;
  const unit = compactUnit ? measure.unit : headerOwnsUnit ? "" : measure.unit ? `\u00a0${measure.unit}` : "";
  return { text: `${sign}${groupedNumber(rounded, precision, profile.yearish)}${unit}`, tone };
}
