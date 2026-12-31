import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { IntegrationError, type Cell, type LocalFileKind, type SourceData } from "./integration-schema.js";

const FILE_LIMIT = 524288;
const TABLE_LIMIT = "Choose a table with at most 1,000 data rows, 50 columns and 20,000 cells.";

export function decodeUpload(data: string) {
    const bytes = Buffer.from(data, "base64");
    if (bytes.length > FILE_LIMIT) throw new IntegrationError(413, "Choose a file up to 512 KiB.");
    if (bytes.toString("base64") !== data) throw new IntegrationError(422, "Invalid file encoding.");
    return bytes;
}

function normalize(value: unknown, inferNumbers: boolean): Cell {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return value;
    if (typeof value !== "string" || value.includes("\0") || value.length > 16000)
        throw new IntegrationError(422, "Cells must contain text, a number, a boolean or a blank.");
    if (inferNumbers && /^-?(?:0|[1-9]\d{0,14})(?:\.\d+)?$/.test(value) && value.length <= 15)
        return Number(value);
    return value;
}

export function tableData(grid: unknown, selection: string, inferNumbers = false, csvHeaders?: string[]): SourceData {
    if (!Array.isArray(grid) || !Array.isArray(grid[0]) || grid.length < 2)
        throw new IntegrationError(422, "Include one header row followed by data.");
    const columns = grid[0].map((key: unknown) => {
        const name = String(key ?? "").trim();
        // CSV downloads protect spreadsheet formulas, including headings like +/-.
        if (csvHeaders && /^'[=+@-]/.test(name) && !csvHeaders.includes(name) && csvHeaders.includes(name.slice(1)))
            return name.slice(1);
        return name;
    });
    if (columns.length < 1 || columns.length > 50 || grid.length > 1001 || columns.length * (grid.length - 1) > 20000)
        throw new IntegrationError(413, TABLE_LIMIT);
    const seen = new Set<string>(["__proto__", "prototype", "constructor"]);
    for (const col of columns) {
        if (!col || col.length > 80 || /[\x00-\x1F]/.test(col) || seen.has(col.toLowerCase()))
            throw new IntegrationError(422, "Use a different, nonempty header for every column (80 characters max).");
        seen.add(col.toLowerCase());
    }
    const rows = grid.slice(1).map((row: unknown) => {
        if (!Array.isArray(row) || row.length > columns.length)
            throw new IntegrationError(422, "Some cells have no header. Check the first row.");
        return Object.fromEntries(columns.map((key, i) => [key, normalize(row[i], inferNumbers)]));
    });
    return { columns, rows, selection };
}

export async function readFileTable(
    python: string, kind: LocalFileKind, data: Buffer, selection = "", previousColumns?: string[],
) {
    if (selection.length > 150 || selection.includes("\0") || (kind !== "xlsx" && kind !== "pdf" && selection))
        throw new IntegrationError(422, "Only Excel and PDF files support a selection.");
    const script = fileURLToPath(new URL("../integration_files.py", import.meta.url));
    const errors: Partial<Record<LocalFileKind, string>> = {
        pdf: "Could not read this PDF. Choose a smaller, unencrypted PDF with selectable text.",
        md: "Choose a UTF-8 Markdown file with readable text.",
        txt: "Choose a UTF-8 plain text file.",
        xlsx: "Check the workbook, sheet and range. Use a saved .xlsx with cached values, up to 1,000 rows and 50 columns.",
    };
    const result = await new Promise<string>((resolve, reject) => {
        const failure = () => reject(new IntegrationError(422, errors[kind] ?? "Check the delimiter and UTF-8 encoding. " + TABLE_LIMIT));
        const worker = execFile(python, ["-I", "-B", script, kind, selection], {
            timeout: 8000, maxBuffer: 2_097_152, encoding: "utf8", env: { PYTHONIOENCODING: "utf-8" },
        }, (error, stdout) => error ? failure() : resolve(stdout));
        worker.stdin?.on("error", failure);
        worker.stdin?.end(data);
    });
    const parsed: unknown = JSON.parse(result);
    if (parsed && typeof parsed === "object" && "error" in parsed && typeof parsed.error === "string")
        throw new IntegrationError(422, parsed.error);
    if (!parsed || typeof parsed !== "object" || !("grid" in parsed) || !("selection" in parsed) || typeof parsed.selection !== "string")
        throw new IntegrationError(422, "Could not read this file.");
    return tableData(parsed.grid, parsed.selection, kind === "csv" || kind === "tsv", kind === "csv" ? previousColumns : undefined);
}
