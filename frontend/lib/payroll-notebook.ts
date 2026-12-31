import { bostonTax } from "./boston-tax";
import { importSource, type SourceSnapshot } from "./integrations";
import type { NotebookCell, DashboardPin } from "./notebooks";
import { queryCell } from "./notebook-query";
import { mintObject } from "./objects-client";
import { selectedProjectId } from "./project-selection";

export async function importBostonContracts(projectId: string) {
  const rows = bostonTax.rows.map(row => `"${row.player.replaceAll('"', '""')}",${row.amount},${row.option ? "Option" : "Signed"}`);
  const csv = ["Player,Salary,Status", ...rows].join("\r\n");
  const data = btoa(String.fromCharCode(...new TextEncoder().encode(csv)));
  return importSource(projectId, `Boston contracts · ${bostonTax.date}`, { kind: "csv", data });
}

type Columns = { player: string; salary: string; threshold?: number; example?: boolean };

export function payrollCells(snapshot: SourceSnapshot, { player, salary, threshold, example }: Columns): NotebookCell[] {
  if (example) threshold ??= bostonTax.taxDollars;
  if (!snapshot.columns.includes(player) || !snapshot.columns.includes(salary) || player === salary)
    throw new Error("Select separate columns for player names and salaries.");
  if (threshold !== undefined && (!Number.isSafeInteger(threshold) || threshold <= 0))
    throw new Error("Enter a positive whole-dollar threshold or leave it blank.");
  if (!snapshot.rows.length || !snapshot.rows.every(row => typeof row[salary] === "number" && Number.isFinite(row[salary]) && row[salary] >= 0))
    throw new Error("Use a salary column with one nonnegative number in dollars on every row.");
  const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';
  const table = `src_${snapshot.id}_v${snapshot.revision}`;
  const cost = `CAST(${quote(salary)} AS DECIMAL(18, 2))`;
  const base = `FROM ${table}${example ? " WHERE Status = 'Signed'" : ""}`;
  const sql = (title: string, display: DashboardPin["display"], source: string): NotebookCell => ({
    id: crypto.randomUUID(), kind: "sql", source, dashboard: { title, display },
  });
  const sum = `SUM(${cost})`;
  const cells = [sql(example ? "Payroll before team options" : "Listed payroll", "metric", `SELECT ${sum} / 1000000 AS "USD millions"\n${base}`)];
  const taxLine = example && threshold === bostonTax.taxDollars;
  if (threshold !== undefined) cells.push(sql(taxLine ? "Room below the tax line" : example ? "Room below the spending limit" : "Room below the threshold", "metric",
    `SELECT (${threshold} - ${sum}) / 1000000 AS "USD millions"\n${base}`));
  cells.push(sql("Largest contracts", "bar", `SELECT ${quote(player)} AS "Player", ROUND(${cost} / 1000000, 2) AS "Salary ($M)"\nFROM ${table}\nORDER BY ${cost} DESC LIMIT 8`));
  if (example && threshold !== undefined) {
    cells.push(sql("Pending team options", "table", `SELECT Player, Salary AS "Salary ($)"\nFROM ${table} WHERE Status = 'Option'`));
    const limit = `$${threshold.toLocaleString("en-US")}`;
    const method = [
      `The starting ${taxLine ? "tax line" : "spending limit"} was ${limit}. Negative room means payroll exceeds the limit.`,
      "Payroll counts contracts marked Signed. Contracts marked Option appear separately. The largest contracts chart includes both.",
      `Original Boston example · ${bostonTax.season} · ${bostonTax.date}. ${bostonTax.source}`,
    ];
    cells.push({ id: crypto.randomUUID(), kind: "markdown", source: method.join("\n\n"),
      dashboard: { title: "How payroll is calculated", display: "auto", wide: true } });
  } else {
    cells.push(sql("All contracts", "table", `SELECT * FROM ${table} ORDER BY ${cost} DESC`));
  }
  return cells;
}

export async function createPayrollNotebook(snapshot: SourceSnapshot, columns: Columns, signal: AbortSignal) {
  const cells = payrollCells(snapshot, columns);
  for (const cell of cells) {
    if (cell.kind !== "sql") continue;
    const result = await queryCell(cell, 0, signal);
    if (result.error) throw new Error(result.error);
    Object.assign(cell, result);
  }
  signal.throwIfAborted();
  if (selectedProjectId() !== snapshot.project_id) throw new Error("The project changed. Open the source in its original project.");
  const title = columns.example ? "Boston payroll, 2026–27" : ("Payroll · " + snapshot.title).slice(0, 160);
  const saved = await mintObject("notebook", title, { cells });
  return saved.object_id;
}
