import type { WarehouseCatalogTable } from "./api";
import type { Project } from "./analyst-projects";
import type { SourceSummary } from "./integrations";

export type SqlTable = WarehouseCatalogTable & { title?: string; version?: string };
export type Completion = { label: string; detail: string; value: string; start: number; end: number };

export function pinnedSourceTable(source: SourceSummary) {
  if (!/^[a-f0-9]{32}$/.test(source.id) || !Number.isSafeInteger(source.revision) || source.revision < 1) return;
  return `src_${source.id}_v${source.revision}`;
}

export function sourceTables(sources: SourceSummary[], projectId?: string, projects?: Project[]): SqlTable[] {
  const names = new Map(projects?.map(project => [project.id, project.name]));
  const current = sources.filter(source => source.project_id === projectId);
  const others = sources.filter(source => source.project_id !== projectId);
  return [...current, ...others].flatMap(source => {
    const pinned = pinnedSourceTable(source);
    if (!pinned) return [];
    const name = `src_${source.id}`;
    const project = source.project_id !== projectId && names.get(source.project_id);
    const title = project ? `${source.title} · ${project}` : source.title;
    const columns = source.columns.map(name => ({ name }));
    return [
      { name, title, columns, version: "Latest" },
      { name: pinned, title, columns, version: `Pinned v${source.revision}` },
    ];
  });
}

function completionStart(head: string, schema: SqlTable[]) {
  const quotedOrComment = /'(?:''|[^'])*('|$)|"(?:""|[^"])*("|$)|--[^\n]*(\n|$)|\/\*[\s\S]*?(\*\/|$)/g;
  for (const part of head.matchAll(quotedOrComment)) {
    const [, stringEnd, identifierEnd, lineEnd, blockEnd] = part;
    if (identifierEnd === "") return part.index!;
    if (stringEnd === "" || lineEnd === "" || blockEnd === "") return -1;
  }
  const from = [...head.matchAll(/\b(?:from|join)\s+/gi)].at(-1);
  if (from) {
    const start = from.index! + from[0].length;
    const title = head.slice(start).toLowerCase();
    if (title && schema.some(table => table.title?.toLowerCase().includes(title))) return start;
  }
  return head.match(/[\p{L}\p{N}_]+$/u)?.index ?? head.length;
}

function columnValue(table: SqlTable, name: string, quoted: boolean) {
  if (!quoted && !table.version && /^[a-z_][a-z0-9_]*$/i.test(name)) return name;
  return '"' + name.replaceAll('"', '""') + '"';
}

export function sqlCompletions(value: string, caret: number, schema: SqlTable[]): Completion[] {
  const head = value.slice(0, caret);
  const start = completionStart(head, schema);
  if (start < 0) return [];
  const quoted = head[start] === '"';
  const end = caret + Number(quoted && value[caret] === '"');
  const before = head.slice(0, start);
  const token = head.slice(start + Number(quoted)).replaceAll('""', '"').toLowerCase();
  const qualifier = before.match(/\b([a-z_][a-z0-9_]*)\.$/i)?.[1]?.toLowerCase();
  const wantsTable = /\b(?:from|join)\s+$/i.test(before);
  if (wantsTable && schema.some(table => table.name.toLowerCase() === token)) return [];
  if (!qualifier && !wantsTable && !quoted && token.length < 2) return [];
  const matches: Completion[] = [];
  if (!qualifier && !quoted && (wantsTable || !/\b(?:from|join)\s+\w/i.test(value))) {
    for (const table of schema) {
      const name = table.name.toLowerCase();
      if (name === token || (!name.includes(token) && !table.title?.toLowerCase().includes(token))) continue;
      matches.push({ start, end, value: table.name, label: table.title ?? table.name, detail: table.version ?? `${table.row_count ?? "?"} rows` });
      if (matches.length === (wantsTable ? 8 : 4)) break;
    }
  }
  if (wantsTable) return matches;
  const tables = new Map(schema.map(table => [table.name.toLowerCase(), table]));
  const referenced: SqlTable[] = [];
  for (const match of value.matchAll(/\b(?:from|join)\s+([a-z_][a-z0-9_]*)/gi)) {
    const table = tables.get(match[1].toLowerCase());
    if (!table) continue;
    referenced.push(table);
    const alias = value.slice(match.index! + match[0].length).match(/^\s+(?:as\s+)?([a-z_][a-z0-9_]*)/i)?.[1];
    if (alias) tables.set(alias.toLowerCase(), table);
  }
  const qualified = qualifier && tables.get(qualifier);
  if (qualifier && !qualified) return [];
  const candidates = qualified ? [qualified] : referenced.length || /\b(?:from|join)\s+src_/i.test(value) ? referenced : schema;
  const seen = new Set<string>();
  for (const table of candidates) {
    for (const column of table.columns ?? []) {
      const name = column.name.toLowerCase();
      if (!name.startsWith(token) || seen.has(name)) continue;
      const insert = columnValue(table, column.name, quoted);
      if (insert === head.slice(start, caret)) continue;
      const detail = table.title ?? (qualified ? column.type : undefined) ?? [table.name, column.type].filter(Boolean).join(", ");
      matches.push({ start, end, value: insert, label: column.name, detail });
      seen.add(name);
      if (matches.length === 8) return matches;
    }
  }
  return matches;
}
