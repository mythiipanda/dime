import { bostonTax } from "./boston-tax";
import { isBostonExample } from "./example-spreadsheets";
import type { SourceSnapshot } from "./integrations";
import type { NotebookCell, PayrollLink } from "./notebooks";
import type { WaitNotice } from "./notebook-query";
import { saveNotebookSelection } from "./notebook-store";
import { contracts, money, type ContractMapping } from "./contracts";
import { analysisQuery as sql, evaluateAnalysis, literal, playerRows, quoted, versionedTable } from "./table-analysis";

export type PayrollOptions = Pick<ContractMapping, "player" | "salary"> & Partial<Pick<ContractMapping, "units" | "filters">> & {
  threshold?: number;
  example?: "signed" | "all";
  included?: string[];
  title?: string;
};

export function payrollSql(snapshot: SourceSnapshot, roster: ReturnType<typeof contracts>, { player, included, example }: Pick<PayrollOptions, "player" | "included" | "example">) {
  const table = versionedTable(snapshot);
  const { items, cost } = roster;
  const conditions = [...roster.conditions];
  if (included) {
    const names = new Set(items.map(row => row.name));
    if (!included.length) throw new Error("Choose players from this roster.");
    const missing = included.find(name => !names.has(name));
    if (missing) throw new Error(`Choose players from this roster. ${missing} is missing from this version.`);
    conditions.push(`${quoted(player)} IN (${included.map(literal).join(", ")})`);
  } else if (example) {
    if (playerRows(snapshot.rows, player).rows.some(row => row.Status !== "Signed" && row.Status !== "Option"))
      throw new Error("The Boston example expects Signed or Option in the Status column. Check the updated contracts.");
    conditions.push(example === "all" ? "Status IN ('Signed', 'Option')" : "Status = 'Signed'");
  }
  const base = `FROM ${table}${conditions.length ? " WHERE " + conditions.join(" AND ") : ""}`;
  const sum = `SUM(${cost})`;
  return { table, base, sum, cost, select: `SELECT ${sum} AS "Payroll (USD)"\n${base}` };
}

export function payrollCells(snapshot: SourceSnapshot, options: PayrollOptions): NotebookCell[] {
  const { player, salary, example, included, units = "dollars", filters = {} } = options;
  let { threshold } = options;
  if (example) threshold ??= bostonTax.taxDollars;
  if (threshold !== undefined && (!Number.isSafeInteger(threshold) || threshold <= 0))
    throw new Error("Enter a positive whole-dollar threshold or leave it blank.");
  if (!units) throw new Error("Choose the salary unit used in the spreadsheet.");
  const roster = contracts(snapshot, { player, salary, units, filters });
  const group = crypto.randomUUID();
  const query = (output: PayrollLink["output"], ...args: Parameters<typeof sql>): NotebookCell => ({
    ...sql(...args),
    analysis: { kind: "payroll", group, output, player, salary, units, filters, threshold, included, example },
  });
  const { table, base, sum, cost } = payrollSql(snapshot, roster, options);
  const payrollTitle = example ? (example === "all" ? "Payroll with team options" : "Payroll before team options")
    : included ? "Projected payroll" : "Listed payroll";
  const cells = [query("total", payrollTitle, "metric", `SELECT ${sum} / 1000000 AS "USD millions"\n${base}`)];
  const taxLine = example && threshold === bostonTax.taxDollars;
  if (threshold !== undefined) cells.push(query("room", taxLine ? "Room below the tax line" : example || included ? "Room below the spending limit" : "Room below the threshold", "metric",
    `SELECT (${threshold} - ${sum}) / 1000000 AS "USD millions"\n${base}`));
  const contractsFrom = example ? `FROM ${table} WHERE Status IN ('Signed', 'Option')` : base;
  const sample = example || isBostonExample(snapshot);
  const millions = sample || units === "millions" && roster.items.every(row => row.cents % 10_000 === 0);
  const salaryTitle = millions ? "Salary ($M)" : "Salary ($)";
  const chartCost = sample ? `ROUND(${cost} / 1000000, 2)` : millions ? `${cost} / 1000000` : `CAST(${cost} AS DOUBLE)`;
  cells.push(query("largest", "Largest contracts", "bar",
    `SELECT ${quoted(player)} AS "Player", ${chartCost} AS ${quoted(salaryTitle)}\n${contractsFrom}\nORDER BY ${cost} DESC, 1 LIMIT 8`,
    { label_column: "Player", value_column: salaryTitle }));
  if (example && threshold !== undefined) {
    cells.push(query("contracts", example === "all" ? "Included team options" : "Pending team options", "table", `SELECT Player, Salary AS "Salary ($)"\nFROM ${table} WHERE Status = 'Option'`));
    const limit = money(threshold);
    const method = [
      `The starting ${taxLine ? "tax line" : "spending limit"} was ${limit}. Negative room means payroll exceeds the limit.`,
      example === "all" ? "Payroll includes contracts marked Signed or Option. The options table lists amounts already in payroll."
        : "Payroll counts contracts marked Signed. Contracts marked Option appear separately. The largest contracts chart includes both.",
      `Original Boston example · ${bostonTax.season} · ${bostonTax.date}. ${bostonTax.source}`,
    ];
    cells.push({ id: crypto.randomUUID(), kind: "markdown", source: method.join("\n\n"),
      dashboard: { title: "How payroll is calculated", display: "auto", wide: true } });
  } else if (included) {
    cells.push(query("contracts", "Included contracts", "table",
      `SELECT ${quoted(player)} AS "Player", ${cost} AS "Salary ($)"\n${base} ORDER BY ${cost} DESC, 1`));
    const method = [
      "Only the selected contracts count toward this plan. The query matches player names in your spreadsheet.",
      threshold ? `The spending limit is ${money(threshold)}. Negative room means the plan exceeds that limit.` : "",
      "This estimate excludes cap holds, dead money and other adjustments unless you included them in the selected salaries.",
    ];
    cells.push({ id: crypto.randomUUID(), kind: "markdown", source: method.filter(Boolean).join("\n\n"),
      dashboard: { title: "Plan assumptions", display: "auto", wide: true } });
  } else {
    cells.push(query("contracts", "All contracts", "table", `SELECT * ${base} ORDER BY ${cost} DESC`));
  }
  return cells;
}

export async function createPayrollNotebook(snapshot: SourceSnapshot, columns: PayrollOptions, signal: AbortSignal, onWait?: WaitNotice) {
  const exampleTitle = columns.example === "all" ? "Boston payroll with options, 2026–27" : "Boston payroll, 2026–27";
  const title = columns.title?.trim() || (columns.example ? exampleTitle : "Payroll · " + snapshot.title);
  const cells = await evaluateAnalysis(snapshot, payrollCells(snapshot, columns), signal, onWait);
  signal.throwIfAborted();
  return saveNotebookSelection(title, cells);
}
