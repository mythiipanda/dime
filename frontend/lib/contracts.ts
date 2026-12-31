import type { SourceSnapshot } from "./integrations";
import { columnKey, identifierColumn, literal, nameColumn, quoted } from "./table-analysis";

export const salaryUnits = [
  { value: "dollars", label: "Dollars", factor: 1 },
  { value: "thousands", label: "Thousands", factor: 1_000 },
  { value: "millions", label: "Millions", factor: 1_000_000 },
] as const;
export type SalaryUnit = typeof salaryUnits[number]["value"];
export type ContractMapping = {
  player: string;
  salary: string;
  units: SalaryUnit | "";
  filters: Record<string, string>;
};
export type Contract = { index: number; name: string; cents: number; status?: string; option: boolean };

export const money = (dollars: number) => dollars.toLocaleString("en-US", {
  style: "currency", currency: "USD", minimumFractionDigits: Number.isInteger(dollars) ? 0 : 2, maximumFractionDigits: 2,
});

export function salaryUnit(source: SourceSnapshot, salary: string): SalaryUnit | "" {
  const key = columnKey(salary);
  if (/\b(m|mm|mil|millions?|mn|usdm)\b/.test(key)) return "millions";
  if (/\b(k|thousands?|usdk)\b/.test(key)) return "thousands";
  if (/\b(dollars?|usd)\b/.test(key)) return "dollars";
  return source.rows.some(row => typeof row[salary] === "number" && row[salary] >= 10_000) ? "dollars" : "";
}

export function salaryColumn(name: string) {
  return !identifierColumn(name) && /\b(salary|cap hit|base pay|wages?)\b/.test(columnKey(name));
}

export function contractMapping(source: SourceSnapshot): ContractMapping {
  const candidates = source.columns.filter(salaryColumn);
  const salary = candidates.length === 1 ? candidates[0] : "";
  return { player: nameColumn(source.columns), salary, units: salaryUnit(source, salary), filters: {} };
}

export function contractGroups(source: SourceSnapshot) {
  return source.columns.flatMap(column => {
    const key = columnKey(column);
    if (!/^(team|team name|team abbr|team abbreviation|club|season|contract year|season year|year)$/.test(key)) return [];
    const values = [...new Set(source.rows.map(row => row[column]))];
    if (values.length < 2) return [];
    const options = values.filter((value): value is string | number =>
      (typeof value === "number" || typeof value === "string") && String(value).trim() !== "");
    return [{ column, options: options.sort((a, b) => String(a).localeCompare(String(b), "en", { numeric: true })) }];
  });
}

function salaryCents(raw: unknown, factor: number) {
  const value = typeof raw === "string" && /^\$?\s*(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw.trim())
    ? Number(raw.trim().replace(/[$,]/g, "").trim()) : raw;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return;
  const cents = value * factor * 100;
  const rounded = Math.round(cents);
  if (Number.isSafeInteger(rounded) && Math.abs(rounded - cents) <= Math.abs(cents) * Number.EPSILON * 3)
    return rounded;
}

export function contracts(source: SourceSnapshot, mapping: ContractMapping) {
  const { player, salary, units, filters } = mapping;
  if (!source.columns.includes(player) || !source.columns.includes(salary) || player === salary)
    throw new Error("Select separate columns for player names and salaries.");
  if (identifierColumn(player) || identifierColumn(salary))
    throw new Error("Use player names and salaries instead of IDs.");
  const scale = salaryUnits.find(entry => entry.value === units);
  if (!scale) throw new Error("Choose the salary unit used in the spreadsheet.");

  const conditions: string[] = [];
  let rows = source.rows;
  for (const { column, options } of contractGroups(source)) {
    const value = options.find(item => String(item) === filters[column]);
    if (value === undefined) throw new Error(`Choose one ${column.toLowerCase()} to avoid combining payrolls.`);
    conditions.push(`${quoted(column)} = ${literal(value)}`);
    rows = rows.filter(row => row[column] === value);
  }
  if (!rows.length) throw new Error("No contracts match this selection.");
  const statusColumn = source.columns.find(name => /^(contract status|status|option|option type|contract type)$/.test(columnKey(name)));
  const seen = new Set<string>();
  let cents = 0;
  const items = rows.map((row, index): Contract => {
    const name = row[player];
    if (typeof name !== "string" || !name.trim() || /^\d+$/.test(name.trim()))
      throw new Error(`Use a player name on every contract. Check entry ${index + 1}.`);
    const key = name.trim().toLowerCase();
    if (seen.has(key)) throw new Error(`${name} appears more than once. Use one row per player for this payroll.`);
    seen.add(key);
    const amount = salaryCents(row[salary], scale.factor);
    if (amount === undefined)
      throw new Error(`Check the salary for ${name}. Use a nonnegative USD amount with at most two decimal places after conversion.`);
    cents += amount;
    if (!Number.isSafeInteger(cents)) throw new Error("These salaries are too large. Check the selected unit.");
    const status = statusColumn && row[statusColumn] != null ? String(row[statusColumn]) : undefined;
    const option = !!status && /^(?:(?:team|player|club) )?option$|^(?:to|po)$/.test(columnKey(status));
    return { index, name, cents: amount, status, option };
  });

  const col = quoted(salary);
  const number = rows.some(row => typeof row[salary] === "string")
    ? `REPLACE(REPLACE(TRIM(CAST(${col} AS VARCHAR)), '$', ''), ',', '')` : col;
  const amount = scale.factor === 1 ? number : `CAST(${number} AS DECIMAL(24, 8)) * ${scale.factor}`;
  return { items, cents, conditions, cost: `CAST(${amount} AS DECIMAL(18, 2))` };
}

export function contractPreview(source: SourceSnapshot, mapping: ContractMapping) {
  try {
    return { ...contracts(source, mapping), error: null };
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : "Check your spreadsheet." };
  }
}
