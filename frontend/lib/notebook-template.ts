import type { SourceSummary } from "./integrations";
import { portableNote } from "./notebook-snapshot";
import { MAX_CELLS, MAX_CELL_SOURCE, validCell, type Notebook, type NotebookCell } from "./notebooks";
import { pinnedSourceTable } from "./sql-completions";
import { mapSqlIdentifiers, sourceIdentifier } from "./sql-identifiers";

export const TEMPLATE_LIMIT = 250_000;
type Input = { title: string; revision?: number };
type TemplateCell = Pick<NotebookCell, "kind" | "source" | "dashboard">;
export type NotebookTemplate = {
  format: "dime.notebook";
  version: 1;
  title: string;
  inputs: Input[];
  cells: TemplateCell[];
};

const inputName = /^dime_input_([1-9]\d*)$/;
const privateLink = /[a-f0-9]{32}|https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])\b|\]\(\/(?!\/)/i;
const invalid = "Choose a .dime.json template downloaded from a notebook.";
const tooLarge = "Templates can hold up to 250 KB. Choose a smaller file.";
const bytes = (text: string) => new TextEncoder().encode(text).byteLength;

function keys(value: unknown, allowed: string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).every(key => allowed.includes(key));
}

function title(value: unknown) {
  return typeof value === "string" && value.trim() !== "" && value.length <= 160 && !/[\r\n]/.test(value);
}

function checkTemplate(value: unknown): asserts value is NotebookTemplate {
  if (!keys(value, ["format", "version", "title", "inputs", "cells"]) || value.format !== "dime.notebook")
    throw new Error(invalid);
  if (value.version !== 1) throw new Error("This template version isn’t supported. Export a new copy from Dime.");
  const { inputs, cells } = value;
  if (!title(value.title) || !Array.isArray(inputs) || inputs.length > MAX_CELLS * 4 ||
      !Array.isArray(cells) || !cells.length || cells.length > MAX_CELLS) throw new Error(invalid);
  for (const input of inputs) {
    if (!keys(input, ["title", "revision"]) || !title(input.title) ||
      (input.revision !== undefined && (!Number.isSafeInteger(input.revision) || Number(input.revision) < 1)))
      throw new Error(invalid);
  }
  if (privateLink.test(JSON.stringify(value)))
    throw new Error("Remove local links and workspace IDs from the template before sharing it.");
  const used = new Set<number>();
  for (const cell of cells) {
    if (!keys(cell, ["kind", "source", "dashboard"]) ||
        (cell.dashboard !== undefined && !keys(cell.dashboard, ["title", "display", "label_column", "value_column", "wide"])) ||
        !validCell({ ...cell, id: "template" }) || typeof cell.source !== "string" || !cell.source.trim())
      throw new Error(invalid);
    if (cell.kind !== "sql" || !/dime_input_/i.test(cell.source)) continue;
    const local = new Set<number>();
    mapSqlIdentifiers(cell.source, name => {
      const match = inputName.exec(name);
      if (!match && name.startsWith("dime_input_")) throw new Error(invalid);
      if (match) {
        const index = Number(match[1]) - 1;
        if (!inputs[index]) throw new Error("This template is missing a source. Export a new copy from Dime.");
        used.add(index);
        local.add(index);
      }
      return undefined;
    });
    if (local.size > 4) throw new Error("Use at most four tables in each query.");
  }
  if (used.size !== inputs.length) throw new Error("The sources don’t match the queries. Export a new copy from Dime.");
}

export function readTemplate(text: string): NotebookTemplate {
  if (bytes(text) > TEMPLATE_LIMIT) throw new Error(tooLarge);
  let value: unknown;
  try { value = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { throw new Error(invalid); }
  checkTemplate(value);
  return value;
}

export function writeTemplate(template: NotebookTemplate) {
  checkTemplate(template);
  const text = JSON.stringify(template);
  if (bytes(text) > TEMPLATE_LIMIT) throw new Error(tooLarge);
  return text;
}

export function makeTemplate(book: Notebook, includeText: boolean): NotebookTemplate {
  const tables = new Map<string, string>();
  const inputs: Input[] = [];
  const cells: TemplateCell[] = [];
  for (const cell of book.cells) {
    if (!cell.source.trim() || (cell.kind !== "sql" && !includeText)) continue;
    let source = cell.source;
    if (cell.kind !== "sql") source = portableNote(source);
    else if (/src_[a-f0-9]{32}|dime_input_/i.test(source)) {
      source = mapSqlIdentifiers(source, name => {
        if (name.startsWith("dime_input_")) throw new Error("Rename SQL identifiers starting with dime_input_ before creating a template.");
        const match = sourceIdentifier.exec(name);
        if (!match) return;
        if (!tables.has(name)) {
          const saved = cell.result?.sources?.find(row => row.table.toLowerCase() === name);
          const label = saved?.title.trim();
          const revision = match[2] ? Number(match[2]) : saved?.revision;
          inputs.push({
            title: label && !privateLink.test(label) ? label.slice(0, 160) : `Table ${inputs.length + 1}`,
            ...(revision ? { revision } : {}),
          });
          tables.set(name, `dime_input_${inputs.length}`);
        }
        return tables.get(name);
      });
    }
    cells.push({ kind: cell.kind, source, ...(cell.dashboard ? { dashboard: cell.dashboard } : {}) });
  }
  if (!cells.length) throw new Error("Add a query or include notes and questions to make a template.");
  return { format: "dime.notebook", version: 1, title: book.title.trim() || "Untitled notebook", inputs, cells };
}

export type TableChoice = { source: SourceSummary; revision: number };

export function templateCells(template: NotebookTemplate, projectId: string, choices: TableChoice[]) {
  checkTemplate(template);
  const names = template.inputs.map((_, index) => {
    const choice = choices[index];
    if (!choice || choice.source.project_id !== projectId || choice.revision > choice.source.revision)
      throw new Error("Choose a saved source from this project for each table.");
    const name = pinnedSourceTable({ ...choice.source, revision: choice.revision });
    if (!name) throw new Error("Choose a saved version for each table.");
    return name;
  });
  if (new Set(names).size !== names.length)
    throw new Error("Choose a different source or version for each table.");
  return template.cells.map((cell): NotebookCell => {
    const source = cell.kind !== "sql" || !names.length || !/dime_input_/i.test(cell.source) ? cell.source :
      mapSqlIdentifiers(cell.source, name => {
        const match = inputName.exec(name);
        return match ? names[Number(match[1]) - 1] : undefined;
      });
    if (source.length > MAX_CELL_SOURCE)
      throw new Error("A query is longer than 8,000 characters with these sources. Shorten it in the original notebook.");
    return { ...cell, source, id: `cell-${crypto.randomUUID()}` };
  });
}
