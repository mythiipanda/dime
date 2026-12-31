import { getSource, listSources, type LocalFilmFile, type SourceSnapshot, type SourceSummary } from "@/lib/integrations";
import { evidenceCells } from "@/lib/notebook-evidence";
import { MAX_CELLS } from "@/lib/notebooks";

export type Clip = { source: SourceSnapshot; notes: string; newer?: number } & (
  { url: string; file?: never } | { file: LocalFilmFile; url?: never }
);

export function validVideoName(name: string) {
  return !!name.trim() && name.length <= 255 && !/[/\\:\x00-\x1f\x7f]/.test(name);
}

export function filmClip(source: SourceSnapshot): Clip {
  const notes = source.rows[0]?.notes;
  if (source.kind !== "film" || typeof notes !== "string" || !notes.trim() ||
    source.rows[0].timecode !== source.selection) throw new Error("This film note is incomplete.");
  if (!source.url) {
    const { file_name, file_size, file_modified } = source.rows[0];
    if (typeof file_name !== "string" || !validVideoName(file_name) || typeof file_size !== "number" || !Number.isSafeInteger(file_size) ||
      file_size <= 0 || typeof file_modified !== "number" || !Number.isSafeInteger(file_modified) || file_modified < 0)
      throw new Error("This film note is incomplete.");
    return { source, notes, file: { file_name, file_size, file_modified } };
  }
  const video = new URL(source.url);
  if (video.protocol !== "https:" || video.username || video.password) throw new Error("This video link is unavailable.");
  return { source, notes, url: source.url };
}

export async function loadFilm(projectId: string, signal: AbortSignal, append: (batch: Clip[]) => void,
  target?: { id: string; revision?: string | null }) {
  const list = (await listSources(projectId, signal)).filter(source => source.project_id === projectId && source.kind === "film");
  async function read(entry: SourceSummary, revision = entry.revision): Promise<Clip> {
    const source = await getSource(entry.id, revision, signal);
    if (source.project_id !== projectId || source.id !== entry.id || source.revision !== revision)
      throw new Error("This film note does not match the requested version.");
    return { ...filmClip(source), newer: revision < entry.revision ? entry.revision : undefined };
  }
  if (target) {
    const index = list.findIndex(row => row.id === target.id);
    const entry = list[index];
    const version = target.revision ?? String(entry?.revision);
    if (!entry || !/^[1-9]\d*$/.test(version) || Number(version) > entry.revision)
      throw new Error("This film note version is unavailable in this project.");
    const clip = await read(entry, Number(version));
    signal.throwIfAborted();
    append([clip]);
    list.splice(index, 1);
  }
  let missing = 0;
  const batchSize = 4;
  for (let offset = 0; offset < list.length; offset += batchSize) {
    signal.throwIfAborted();
    const batch = await Promise.allSettled(list.slice(offset, offset + batchSize).map(entry => read(entry)));
    signal.throwIfAborted();
    const clips = batch.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
    missing += batch.length - clips.length;
    if (clips.length) append(clips);
  }
  return missing;
}

export function seconds(time: string) {
  return time.split(":").reduce((acc, part) => acc * 60 + Number(part), 0);
}

export function matchesFile(file: Pick<File, "name" | "size" | "lastModified">, saved: LocalFilmFile) {
  if (file.name !== saved.file_name || file.size !== saved.file_size) return false;
  // WebKit can expose the same local modification time at whole-second precision.
  const step = file.lastModified % 1000 === 0 || saved.file_modified % 1000 === 0 ? 1000 : 1;
  return Math.floor(file.lastModified / step) === Math.floor(saved.file_modified / step);
}

export function reviewClips(visible: Clip[], file: File, duration: number) {
  return visible.filter(clip => {
    if (!clip.file || !matchesFile(file, clip.file)) return false;
    const start = seconds(clip.source.selection);
    return start >= 0 && start < duration;
  }).sort(byTimecode);
}

export function playheadTime(current: number, duration: number) {
  const total = Math.max(0, Math.min(Math.floor(current), Math.ceil(duration) - 1));
  const hours = Math.floor(total / 3600);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (hours ? hours + ":" : "") + pad(Math.floor(total / 60) % 60) + ":" + pad(total % 60);
}

function normalized(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC");
}

export function byTimecode(a: Clip, b: Clip) {
  return seconds(a.source.selection) - seconds(b.source.selection);
}

export function filterClips(clips: Clip[], query: string, order: "Recent" | "Timecode") {
  const terms = normalized(query).split(/\s+/).filter(Boolean);
  const matched = clips.filter(({ source, notes, file }) => {
    if (!terms.length) return true;
    const text = normalized([source.title, source.selection, notes, file?.file_name].join("\n"));
    return terms.every(term => text.includes(term));
  });
  if (order === "Timecode") matched.sort(byTimecode);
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

function filmEvidence({ source, file, url, notes }: Clip) {
  const video = file ? `Local video · ${plainText(file.file_name)}` : `[Open video](<${new URL(url).href.replaceAll("&", "&amp;")}>)`;
  return { heading: `## ${plainText(source.title)}`, text: plainText(notes), origin: `${video} · ${source.selection}` };
}

export function filmExport(source: SourceSnapshot) {
  try {
    const { heading, text, origin } = filmEvidence(filmClip(source));
    return `${heading}\n\n*${origin} · Film note · version ${source.revision} · ${source.updated_at.slice(0, 10)}*\n\n${text}`;
  } catch {
    // Incomplete old records can still be read, but cannot provide a safe video reference.
    return "";
  }
}

export function filmReference(source: SourceSnapshot) {
  return `[Film note · version ${source.revision}](${sourcePath(source)})`;
}

export const maxClips = MAX_CELLS;

export function scoutingCells(clips: Clip[], captured: Date) {
  const cells = clips.flatMap(clip => {
    const { heading, text, origin } = filmEvidence(clip);
    return evidenceCells({
      title: clip.source.title, body: `${heading}\n\n${text}`, origin: `${origin} · ${filmReference(clip.source)}`,
    }, false, captured);
  });
  if (cells.length > maxClips || new TextEncoder().encode(JSON.stringify({ cells })).byteLength > 250000)
    throw new Error("These clips won’t fit in one notebook. Choose fewer clips.");
  return cells;
}
