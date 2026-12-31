function field(value: unknown, quoteAll: boolean) {
  const text = String(value ?? "");
  const protect = typeof value === "string" && /^(?:[\t\r\n]|\s*[=+@-])/.test(text);
  const safe = protect ? "'" + text : text;
  return quoteAll || /[",\t\r\n]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe;
}

export function escapeCsvCell(value: unknown) {
  return field(value, false);
}

export function rowsCsv(columns: string[], rows: unknown[][]) {
  return [columns, ...rows].map(row => row.map(value => field(value, true)).join(",")).join("\r\n");
}
