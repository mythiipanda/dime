import type { SourceSnapshot } from "./integrations";
import { columnKey, groupCondition, groupOptions, identifierColumn, inGroup, nameColumn, nameKey, playerRows, quoted, rosterGroup } from "./table-analysis";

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

export function money(dollars: number) {
  const value = Math.abs(dollars) < 0.005 ? 0 : dollars;
  return value.toLocaleString("en-US", {
    style: "currency", currency: "USD", minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2,
  });
}

export function spendingLimit(text: string) {
  if (!text.trim()) return;
  const value = Number(text.replace(/[$,]/g, ""));
  if (/^\$?\s*(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text.trim()) && value > 0 && Number.isSafeInteger(value * 100)) return value;
  return null;
}

export function salaryHeaderUnit(salary: string): SalaryUnit | "" {
  const key = columnKey(salary);
  if (/\b(m|mm|mil|millions?|mn|usdm)\b/.test(key)) return "millions";
  if (/\b(k|thousands?|usdk)\b/.test(key)) return "thousands";
  if (/\b(dollars?|usd)\b/.test(key) || /(?:^|\s|\()\$(?:\)|$)/.test(salary)) return "dollars";
  return "";
}

export function salaryUnit(source: SourceSnapshot, salary: string): SalaryUnit | "" {
  const explicit = salaryHeaderUnit(salary);
  if (explicit || !salary) return explicit;
  const { rows } = playerRows(source.rows, nameColumn(source.columns));
  return rows.some(row => typeof row[salary] === "number" && row[salary] >= 10_000) ? "dollars" : "";
}

export function salaryColumn(name: string) {
  return !identifierColumn(name) && /\b(salary|cap hit|base pay|wages?)\b/.test(columnKey(name));
}

export function contractMapping(source: SourceSnapshot): ContractMapping {
  const candidates = source.columns.filter(salaryColumn);
  const salary = candidates.length === 1 ? candidates[0] : "";
  return { player: nameColumn(source.columns), salary, units: salaryUnit(source, salary), filters: {} };
}

export function contractGroups(source: SourceSnapshot, rows = playerRows(source.rows, nameColumn(source.columns)).rows) {
  return source.columns.flatMap(column => {
    if (!rosterGroup(column)) return [];
    const values = rows.map(row => row[column]);
    if (new Set(values.map(value => String(value ?? ""))).size < 2) return [];
    return [{ column, options: groupOptions(values) }];
  });
}

function salaryCents(raw: unknown, factor: number) {
  if (typeof raw === "string") {
    const match = raw.trim().match(/^(?:\+\s*\$?|\$\s*\+?)?\s*((?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?|\.\d+)$/);
    if (!match) return;
    const [whole, fraction = ""] = match[1].replaceAll(",", "").split(".");
    const places = Math.log10(factor) + 2;
    if (/[1-9]/.test(fraction.slice(places))) return;
    const cents = Number(whole + fraction.slice(0, places).padEnd(places, "0"));
    return Number.isSafeInteger(cents) ? cents : undefined;
  }
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) return;
  const cents = raw * factor * 100;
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

  const players = playerRows(source.rows, player);
  const conditions: string[] = players.condition ? [players.condition] : [];
  let rows = players.rows;
  for (const [column, value] of Object.entries(filters)) {
    if (!source.columns.includes(column) || !rows.some(row => inGroup(row[column], value)))
      throw new Error(`This version has no contracts for ${column} “${value}”. Check the spreadsheet or choose a different roster.`);
  }
  for (const { column, options } of contractGroups(source, rows)) {
    const value = options.find(item => String(item) === filters[column]);
    if (value === undefined) {
      const field = columnKey(column) === "tm" ? `team (${column})` : column.toLowerCase();
      throw new Error(`Choose one ${field} to avoid combining payrolls.`);
    }
    conditions.push(groupCondition(source, column, value));
    rows = rows.filter(row => inGroup(row[column], value));
  }
  if (!rows.length) throw new Error("No contracts match this selection.");
  const statusColumns = source.columns.filter(name => /^(contract status|status|option|option type|contract type)$/.test(columnKey(name)));
  const seen = new Set<string>();
  let cents = 0;
  const items = rows.map((row, index): Contract => {
    const name = row[player];
    if (typeof name !== "string" || !name.trim() || /^\d+$/.test(name.trim()))
      throw new Error(`Use a player name on every contract. Check entry ${index + 1}.`);
    const key = nameKey(name);
    if (seen.has(key)) throw new Error(`${name} appears more than once. Use one row per player for this payroll.`);
    seen.add(key);
    const amount = salaryCents(row[salary], scale.factor);
    if (amount === undefined)
      throw new Error(`Check the salary for ${name}. Use a nonnegative USD amount with at most two decimal places after conversion.`);
    cents += amount;
    if (!Number.isSafeInteger(cents)) throw new Error("These salaries are too large. Check the selected unit.");
    const statuses = statusColumns.map(column => String(row[column] ?? "").trim()).filter(Boolean);
    const option = statuses.find(status => /^(?:(?:team|player|club) )?option(?: [tp] ?o)?$|^[tp] ?o$/.test(columnKey(status)));
    return { index, name, cents: amount, status: option ?? statuses[0], option: !!option };
  });

  const col = quoted(salary);
  const number = rows.some(row => typeof row[salary] === "string")
    ? `REGEXP_REPLACE(CAST(${col} AS VARCHAR), '[+$,[:space:]]', '', 'g')` : col;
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
