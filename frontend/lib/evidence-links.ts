import type { AnchorSelector, PiSource } from "./evidence";

export interface FigureLink {
  start: number;
  end: number;
  token: string;
  ref: string;
  row: number;
  columns: string[];
}

const FIGURE_TOKEN = /(?<![\w$.,-])\$?\d+(?:,\d{3})*(?:\.\d+)?(?:[MBKmbk](?!\w))?%?(?![\w%-]|[.,]\d)/g;

const SUFFIX_SCALE: Record<string, number> = { m: 1e6, b: 1e9, k: 1e3 };

interface ParsedToken {
  quantity: number;
  percent: boolean;
  tolerance: number;
}

function parseToken(token: string): ParsedToken | null {
  let rest = token.replace(/^\$/, "").replace(/,/g, "");
  let percent = false;
  if (rest.endsWith("%")) {
    percent = true;
    rest = rest.slice(0, -1);
  }
  let scale = 1;
  const suffix = rest.match(/[MBKmbk]$/);
  if (suffix) {
    scale = SUFFIX_SCALE[suffix[0].toLowerCase()] ?? 1;
    rest = rest.slice(0, -1);
  }
  if (!/^\d+(?:\.\d+)?$/.test(rest)) return null;
  const value = Number.parseFloat(rest);
  if (!Number.isFinite(value)) return null;
  const decimals = rest.includes(".") ? rest.length - rest.indexOf(".") - 1 : 0;
  const tolerance = (10 ** -decimals / 2 + 1e-9) * scale;
  return { quantity: value * scale, percent, tolerance };
}

function numericCell(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function matchesFigure(parsed: ParsedToken, cell: number): boolean {
  if (Math.abs(parsed.quantity - cell) <= parsed.tolerance) return true;
  if (parsed.percent && Math.abs(parsed.quantity / 100 - cell) <= parsed.tolerance / 100 + 1e-12) return true;
  return false;
}

interface Candidate {
  value: number;
  ref: string;
  row: number;
  column: string;
}

function insideCodeSpan(text: string, position: number): boolean {
  const lineStart = text.lastIndexOf("\n", position - 1) + 1;
  const before = text.slice(lineStart, position);
  const ticks = before.match(/`+/g);
  if (!ticks) return false;
  return ticks.some(run => run.length % 2 === 1) && ticks.filter(run => run.length % 2 === 1).length % 2 === 1;
}

function insideMarkdownLink(text: string, position: number): boolean {
  const lineStart = text.lastIndexOf("\n", position - 1) + 1;
  const before = text.slice(lineStart, position);
  const openBrackets = (before.match(/\[/g) ?? []).length;
  const closeBrackets = (before.match(/\]/g) ?? []).length;
  if (openBrackets > closeBrackets) return true;
  return /\]\([^)]*$/.test(before);
}

const MAX_LINKS_PER_BLOCK = 15;

export function findFigureLinks(
  text: string,
  anchors: AnchorSelector[],
  sourcesByRef: ReadonlyMap<string, PiSource>,
): FigureLink[] {
  if (!text || anchors.length === 0) return [];
  const candidates: Candidate[] = [];
  const cells = new Set<string>();
  for (const anchor of anchors) {
    const source = sourcesByRef.get(anchor.ref);
    const row = source?.rows[anchor.row];
    if (!source || !row) continue;
    for (const column of anchor.columns) {
      const value = numericCell(row[column]);
      if (value === null) continue;
      const cellKey = `${anchor.ref}:${anchor.row}:${column}`;
      if (cells.has(cellKey)) continue;
      cells.add(cellKey);
      candidates.push({ value, ref: anchor.ref, row: anchor.row, column });
    }
  }
  if (candidates.length === 0) return [];
  const links: FigureLink[] = [];
  const seen = new Set<string>();
  FIGURE_TOKEN.lastIndex = 0;
  for (let match = FIGURE_TOKEN.exec(text); match !== null && links.length < MAX_LINKS_PER_BLOCK; match = FIGURE_TOKEN.exec(text)) {
    const token = match[0];
    const start = match.index;
    if (insideCodeSpan(text, start) || insideMarkdownLink(text, start)) continue;
    const parsed = parseToken(token);
    if (!parsed) continue;
    const matching = candidates.filter(entry => matchesFigure(parsed, entry.value));
    if (matching.length !== 1) continue;
    const candidate = matching[0];
    const key = `${token}:${candidate.ref}:${candidate.row}:${candidate.column}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({ start, end: start + token.length, token, ref: candidate.ref, row: candidate.row, columns: [candidate.column] });
  }
  return links;
}

export function evidenceHref(ref: string, row: number, columns: string[], occurrence?: number): string {
  const base = `#evidence:${encodeURIComponent(ref)}:${row}:${columns.map(column => encodeURIComponent(column)).join(",")}`;
  return occurrence === undefined ? base : `${base}:${occurrence}`;
}

export function parseEvidenceHref(href: string | undefined): { ref: string; row: number; columns: string[]; occurrence: number | null } | null {
  if (!href || !href.startsWith("#evidence:")) return null;
  const parts = href.slice("#evidence:".length).split(":");
  if (parts.length < 2) return null;
  const row = Number.parseInt(parts[1] ?? "", 10);
  if (!Number.isInteger(row) || row < 0) return null;
  let ref = "";
  let columns: string[] = [];
  try {
    ref = decodeURIComponent(parts[0] ?? "");
    columns = parts[2] ? parts[2].split(",").filter(Boolean).map(column => decodeURIComponent(column)) : [];
  } catch {
    return null;
  }
  if (!ref) return null;
  const occurrenceRaw = parts[3] ?? "";
  const occurrence = occurrenceRaw !== "" && /^\d+$/.test(occurrenceRaw) ? Number.parseInt(occurrenceRaw, 10) : null;
  return { ref, row, columns, occurrence };
}

export function injectFigureLinks(text: string, links: FigureLink[]): string {
  if (links.length === 0) return text;
  const sorted = [...links].sort((a, b) => a.start - b.start);
  let out = "";
  let cursor = 0;
  let occurrence = 0;
  for (const link of sorted) {
    if (link.start < cursor) continue;
    out += text.slice(cursor, link.start);
    out += `[${link.token}](${evidenceHref(link.ref, link.row, link.columns, occurrence)})`;
    occurrence += 1;
    cursor = link.end;
  }
  out += text.slice(cursor);
  return out;
}
