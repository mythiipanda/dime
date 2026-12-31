import { getSource, listSources, type SourceSnapshot } from "@/lib/integrations";
import { evidenceCells } from "@/lib/notebook-evidence";

export type Clip = { source: SourceSnapshot; notes: string; url: string };

export function filmClip(source: SourceSnapshot): Clip {
  const notes = source.rows[0]?.notes;
  if (source.kind !== "film" || !source.url || typeof notes !== "string" || !notes.trim() ||
    source.rows[0].timecode !== source.selection) throw new Error("This film note is incomplete.");
  const video = new URL(source.url);
  if (video.protocol !== "https:" || video.username || video.password) throw new Error("This video link is unavailable.");
  return { source, notes, url: source.url };
}

export async function loadFilm(projectId: string, signal: AbortSignal, append: (batch: Clip[]) => void) {
  const list = (await listSources(projectId, signal)).filter(source => source.project_id === projectId && source.kind === "film");
  let missing = 0;
  const batchSize = 4;
  for (let offset = 0; offset < list.length; offset += batchSize) {
    signal.throwIfAborted();
    const batch = await Promise.allSettled(list.slice(offset, offset + batchSize).map(async ({ id, revision }) => {
      const source = await getSource(id, revision, signal);
      if (source.project_id !== projectId || source.id !== id || source.revision !== revision)
        throw new Error("This film note does not match the requested version.");
      return filmClip(source);
    }));
    signal.throwIfAborted();
    const clips = batch.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
    missing += batch.length - clips.length;
    if (clips.length) append(clips);
  }
  return missing;
}

function seconds(time: string) {
  return time.split(":").reduce((acc, part) => acc * 60 + Number(part), 0);
}

function normalized(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC");
}

export function filterClips(clips: Clip[], query: string, order: "Recent" | "Timecode") {
  const terms = normalized(query).split(/\s+/).filter(Boolean);
  const matched = clips.filter(({ source, notes }) => {
    if (!terms.length) return true;
    const text = normalized([source.title, source.selection, notes].join("\n"));
    return terms.every(term => text.includes(term));
  });
  if (order === "Timecode") matched.sort((a, b) => seconds(a.source.selection) - seconds(b.source.selection));
  return matched;
}

function noteMatch(notes: string, query: string) {
  if (!query.trim()) return [0, 0];
  const search = normalized(notes);
  const term = normalized(query.trim()).split(/\s+/).find(word => word && search.includes(word));
  if (!term) return [0, 0];
  const start = search.indexOf(term);
  const end = start + term.length;
  if (search.length === notes.length) return [start, end];

  // A name with combining marks can be shorter in the search index than in the original.
  let offset = 0;
  let first = 0;
  for (const { segment, index } of new Intl.Segmenter().segment(notes)) {
    if (offset <= start) first = index;
    offset += normalized(segment).length;
    if (offset >= end) return [first, index + segment.length];
  }
  return [0, 0];
}

export function noteExcerpt(notes: string, query: string, expanded: boolean) {
  const [index, after] = noteMatch(notes, query);
  const start = expanded ? 0 : Math.max(0, index - 16);
  const end = expanded ? notes.length : start + 300;
  return {
    before: (start ? "…" : "") + notes.slice(start, index),
    hit: notes.slice(index, after),
    rest: notes.slice(after, end) + (end < notes.length ? "…" : ""),
  };
}

export function sourcePath(source: SourceSnapshot) {
  const params = new URLSearchParams({ source: source.id, sourceRevision: String(source.revision), project: source.project_id });
  return "/sources?" + params;
}

function plainText(text: string) {
  return text.replace(/[\\`*_[\]<>|~#&]/g, "\\$&")
    .replace(/^([ \t]*\d*)([.)+=-])/gm, "$1\\$2")
    .replace(/\r?\n/g, "  \n");
}

export const maxClips = 40;

export function scoutingCells(clips: Clip[], captured: Date) {
  const cells = clips.flatMap(({ source, url, notes }) => {
    const video = new URL(url).href.replaceAll("&", "&amp;");
    return evidenceCells({
      title: source.title,
      body: `## ${plainText(source.title)}\n\n${plainText(notes)}`,
      origin: `[Open video](<${video}>) · ${source.selection} · [Film note · version ${source.revision}](${sourcePath(source)})`,
    }, false, captured);
  });
  if (cells.length > maxClips || new TextEncoder().encode(JSON.stringify({ cells })).byteLength > 250000)
    throw new Error("These clips won’t fit in one notebook. Choose fewer clips.");
  return cells;
}
