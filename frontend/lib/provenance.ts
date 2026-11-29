export function humanDate(raw: string | null | undefined): string {
  if (!raw) return "";
  const stamp = new Date(String(raw));
  if (Number.isNaN(stamp.getTime())) return "";
  return stamp.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function provenanceLine(table: string | null | undefined, asOf: string | null | undefined): string {
  const fresh = humanDate(asOf);
  return `${table ?? "unknown source"}${fresh ? ` · as of ${fresh}` : ""}`;
}
