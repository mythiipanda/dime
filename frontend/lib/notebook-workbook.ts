import writeExcelFile, { type Cell, type FileContent, type Row, type SheetOptions } from "write-excel-file/universal-single-thread";
import { insertElementMarkupAccordingToOrderOfSiblings as insertElement } from "write-excel-file/utility";
import { notebookDocument } from "./dashboard";
import type { Notebook } from "./notebooks";

type Sheet = SheetOptions<FileContent> & { sheet: string; data: Row[] };

function text(value: string) {
  if (value.length > 32767 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF\p{Surrogate}]/u.test(value)) {
    throw new Error("A cell contains text Excel can’t store. Download the offline snapshot to keep the full text.");
  }
  return { type: String, value };
}

function header(columns: string[]): Row {
  return columns.map(value => ({
    ...text(value), textColor: "#FFFFFF", backgroundColor: "#1B283A", fontWeight: "bold",
    height: 24, alignVertical: "center",
  }));
}

function valueCell(value: string | number | boolean | null, column: string, band: boolean): Cell {
  if (value === null) return null;
  const backgroundColor = band ? "#F0F4F9" : "#FFFFFF";
  // Excel rounds identifiers longer than 15 digits, even when JS still represents them exactly.
  if (typeof value === "number" && !(Number.isInteger(value) && Math.abs(value) >= 1e15)) {
    let format: string | undefined;
    if (/\((\$|USD)\)$/.test(column)) format = Number.isInteger(value) ? "#,##0" : "#,##0.00";
    if (column.endsWith("($M)")) format = "#,##0.00";
    return { value, type: Number, backgroundColor, format };
  }
  if (typeof value === "boolean") return { value, type: Boolean, backgroundColor };
  return { ...text(String(value)), backgroundColor };
}

function sheetName(index: number, heading: string) {
  const name = heading.replace(/[^\p{L}\p{N} ._-]+/gu, " ").replace(/\s+/g, " ").trim();
  return `${String(index + 1).padStart(2, "0")} ${name || "Result"}`.slice(0, 31).replace(/[\uD800-\uDBFF]$/, "").trim();
}

export function workbookSheets(book: Notebook, dashboard: boolean, generated: string): Sheet[] {
  const document = notebookDocument(book, dashboard, generated);
  const cells = dashboard ? book.cells.filter(cell => cell.dashboard) : book.cells;
  const overview: Row[] = [
    [
      { ...text(document.title), fontSize: 16, fontWeight: "bold", height: 36, alignVertical: "center", wrap: true },
      text(document.subtitle), text("Exported " + generated),
    ],
    header(["Result", "Worksheet", "Source and coverage", "Notes and values", "Query"]),
  ];
  const sheets: Sheet[] = [{
    sheet: "Overview", columns: [36, 33, 46, 54, 72].map(width => ({ width })),
    stickyRowsCount: 2, showGridLines: false, data: overview,
  }];
  document.blocks.forEach((block, i) => {
    const { rows = [], columns = [] } = cells[i].result ?? {};
    const sheet = columns.length ? sheetName(i, block.heading) : "";
    const notes = [block.metric, ...(block.lines ?? [])].filter(Boolean).join("\n");
    overview.push([block.heading, sheet, block.meta?.join("\n") ?? "", notes, block.query ?? ""].map(value => ({
      ...text(value), wrap: true, alignVertical: "top", bottomBorderStyle: "thin", bottomBorderColor: "#DCE3EB",
    })));
    if (!sheet) return;
    sheets.push({
      sheet, stickyRowsCount: 1, showGridLines: false, orientation: "landscape",
      autoFilter: rows.length ? { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: columns.length } } : false,
      columns: columns.map((title, column) => ({
        width: Math.min(52, Math.max(14, title.length + 6, ...rows.map(row => String(row[column] ?? "").length + 3))),
      })),
      data: [header(columns), ...rows.map((row, rowIndex) => row.map((value, col) => valueCell(value, columns[col] ?? "", rowIndex % 2 === 1)))],
    });
  });
  return sheets;
}

// The writer supplies cell-level formatting but no named default for spreadsheet readers.
function addNormalStyle(xml: string) {
  if (xml.includes("<cellStyles")) return xml;
  const styles = insertElement(xml, "xl/styles.xml", "styleSheet",
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>');
  return insertElement(styles, "xl/styles.xml", "styleSheet",
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>');
}

export function writeWorkbook(book: Notebook, dashboard: boolean) {
  const sheets = workbookSheets(book, dashboard, new Date().toISOString());
  const styles = { "xl/styles.xml": { transform: addNormalStyle } };
  return writeExcelFile(sheets, { features: [{ files: { transform: styles } }] }).toBlob();
}
