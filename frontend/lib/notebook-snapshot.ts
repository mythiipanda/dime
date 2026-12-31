import type { SqlSource } from "./api";

const localSource = /^(?:https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?)?\/sources\?(.+)$/i;

function localSourceParams(href: string) {
  const query = localSource.exec(href)?.[1];
  if (!query) return;
  const params = new URLSearchParams(query.replaceAll("&amp;", "&"));
  if (/^[a-f0-9]{32}$/i.test(params.get("source") ?? "")) return params;
}

export function isFilmNoteLink(label: unknown, href: string) {
  if (!href.startsWith("/sources?")) return false;
  const params = localSourceParams(href);
  const version = params?.get("sourceRevision");
  return !!version && /^[1-9]\d*$/.test(version) && /^[a-f0-9]{32}$/.test(params?.get("project") ?? "") &&
    label === `Film note · version ${version}`;
}

export function portableNote(source: string) {
  return source.replace(/(?:\[([^\]\n]+)\]\()?((?:https?:\/\/[^\s/]+|(?<![\w/]))\/sources\?[^\s<>)]+)(\))?/gi, (link, label, href, close) => {
    const params = localSourceParams(href);
    if (!params) return link;
    const version = params.get("sourceRevision");
    const suffix = version && /^[1-9]\d*$/.test(version) ? ` · version ${version}` : "";
    const title = label || "Project source";
    return title + (title.endsWith(suffix) ? "" : suffix) + (!label && close ? close : "");
  });
}

export function markdownRow(values: string[]) {
  const escaped = values.map(value => value.replaceAll("\\", "\\\\").replaceAll("|", "\\|").replace(/\r\n?|\n/g, "<br>"));
  return `| ${escaped.join(" | ")} |`;
}

export function markdownLiteral(text: string) {
  return text.replace(/[\\`*_[\]<>|~#&]/g, "\\$&")
    .replace(/^([ \t]*\d*)([.)+=-])/gm, "$1\\$2")
    .replace(/\r?\n/g, "  \n");
}

function literalText(value: string) {
  return value.replace(/\\([\\`*_[\]<>|~#&.)+=-])/g, "$1").replace(/  \r?\n/g, "\n");
}

export function noteSnapshot(source: string) {
  const note = portableNote(source).trim();
  const stamp = note.match(/\n\n\*(.+ · Captured \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC)\*$/);
  const body = stamp ? note.slice(0, stamp.index) : note;
  const literal = !!stamp && /^(?:Local video · |\[Open video\]\(<https:\/\/).+ · Film note · version \d+ · Captured /.test(stamp[1]);
  const origin = stamp?.[1].replace(/^\[Open video\]\(<(https?:\/\/[^<>\s]+)>\)/, (_, url: string) => "Video · " + url.replaceAll("&amp;", "&"));
  return {
    text: literal ? literalText(body) : body,
    origin: literal && origin?.startsWith("Local video · ") ? literalText(origin) : origin,
    literal,
  };
}

export function portableSql(sql: string, sources: SqlSource[] = [], error?: string) {
  const aliases = new Map<string, number>();
  const replaceTables = (text: string) => text.replace(/\bsrc_([a-f0-9]{32})(_v\d+)?\b/gi, (name, id, version) => {
    const key = id.toLowerCase();
    if (!aliases.has(key)) aliases.set(key, aliases.size + 1);
    const title = sources.find(source => source.table === name.toLowerCase())?.title;
    const slug = title?.toLowerCase().slice(0, 28).replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
    return `import_${aliases.get(key)}${slug ? "_" + slug : ""}${version ?? ""}`;
  });
  const query = replaceTables(sql);
  return {
    query: query === sql ? sql : "-- Local table names are anonymized.\n" + query,
    error: error && replaceTables(error),
  };
}
