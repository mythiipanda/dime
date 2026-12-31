import type { SqlSource } from "./api";

const sourcePath = /^\/sources\?source=[a-f0-9]{32}&sourceRevision=([1-9]\d*)&project=[a-f0-9]{32}$/;

export function isFilmNoteLink(label: unknown, href: string) {
  const match = sourcePath.exec(href);
  return !!match && label === `Film note · version ${match[1]}`;
}

// A local source path has no destination in a downloaded file. Keep its revision.
export function portableNote(source: string) {
  return source.replace(/\[([^\]\n]+)\]\((\/sources\?[^)\n]+)\)/g, (link, label, href) => {
    const match = sourcePath.exec(href);
    if (!match) return link;
    return isFilmNoteLink(label, href) ? label : `${label} · version ${match[1]}`;
  });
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
