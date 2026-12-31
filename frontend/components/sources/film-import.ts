import { getSource, importSource, listSources, type SourceInput, type SourceSnapshot } from "@/lib/integrations";
import { selectedProjectId } from "@/lib/project-selection";
import { columnKey } from "@/lib/table-analysis";
import { filmClip, matchesFile, playheadTime, seconds, type Clip } from "./film";

export type LocalVideo = { file: File; duration: number };
export type PlayColumns = { title: string; timecode: string; notes: string; video: string };
export type TimeUnit = "seconds" | "excel" | "";
type FilmInput = Extract<SourceInput, { kind: "film" }>;
type Play = { row: number; title: string; timecode: string; notes: string };
type ReadyPlay = Play & { input: FilmInput };
type Preview = ReadyPlay | (Play & { issue: string });

export function playColumns(columns: string[]): PlayColumns {
  function match(...names: string[]) {
    for (const name of names) {
      const column = columns.find(key => columnKey(key) === name);
      if (column) return column;
    }
    return "";
  }
  return {
    title: match("title", "play title", "clip title", "play", "action", "player", "name"),
    timecode: match("timecode", "time code", "timestamp", "time stamp", "start time", "start", "time"),
    notes: match("notes", "note", "film notes", "observation", "observations", "description", "comments"),
    video: match("video link", "video url", "clip url", "clip link", "video", "url", "link"),
  };
}

// Match the host's film-link rules without contacting the video site.
function videoLink(value: string) {
  if (value.length > 2048 || !/^https:\/\/[^/]/i.test(value) || /[\s\\\x00-\x1f]/.test(value)) return false;
  try {
    const url = new URL(value);
    const keys = [...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()];
    return !url.port && !url.username && !url.password && !keys.some(key =>
      /^(?:access_token|id_token|refresh_token|token|sig|signature|api[_-]?key|x-(?:amz|goog)-(?:signature|credential|security-token))$/i.test(key));
  } catch { return false; }
}

function playKey(time: string, url?: string) {
  return seconds(time) + " " + (url ? new URL(url).href : "");
}

export function previewPlays(sheet: Pick<SourceSnapshot, "rows" | "project_id">, columns: PlayColumns, clips: Clip[], video?: LocalVideo, unit: TimeUnit = ""): Preview[] {
  if (!columns.title || !columns.timecode || !columns.notes || (!columns.video && !video)) return [];
  const seen = new Map<string, string>();
  for (const clip of clips) {
    if (clip.source.project_id !== sheet.project_id || (clip.file && (!video || !matchesFile(video.file, clip.file)))) continue;
    seen.set(playKey(clip.source.selection, clip.url), "Already in Film notes");
  }
  return sheet.rows.map((row, index) => {
    const title = String(row[columns.title] ?? "").trim();
    const stamp = row[columns.timecode];
    let timecode = String(stamp ?? "").trim();
    if (typeof stamp === "number" && unit) {
      const elapsed = unit === "excel" ? stamp * 86400 : stamp;
      // Excel stores time as a fraction of a day. Allow floating point noise, never round a partial second.
      if (elapsed >= 0 && Math.abs(Math.round(elapsed) - elapsed) < 1e-6) timecode = playheadTime(Math.round(elapsed), Infinity);
    }
    const notes = String(row[columns.notes] ?? "");
    const url = columns.video ? String(row[columns.video] ?? "").trim() : "";
    const play = { row: index + 1, title, timecode, notes };
    if (!title || title.length > 160) return { ...play, issue: "Use a title of 1–160 characters." };
    if (typeof stamp === "number" && !unit) return { ...play, issue: "Choose units for numeric timecodes." };
    if (!/^(?:\d{1,3}:)?[0-5]?\d:[0-5]\d$/.test(timecode))
      return { ...play, issue: typeof stamp === "number" ? "Use whole seconds from 0 to 999:59:59." : "Use mm:ss or h:mm:ss." };
    if (!notes.trim() || notes.length > 16000) return { ...play, issue: "Use notes of 1–16,000 characters." };
    let input: FilmInput;
    if (!columns.video && video) {
      if (seconds(timecode) >= video.duration) return { ...play, issue: "Starts after the video ends." };
      const { name, size, lastModified } = video.file;
      input = { kind: "film", notes, timecode, file_name: name, file_size: size, file_modified: lastModified };
    } else {
      if (!videoLink(url)) return { ...play, issue: "Use an HTTPS link without credentials or tokens." };
      input = { kind: "film", notes, timecode, url };
    }
    const key = playKey(timecode, url);
    const issue = seen.get(key);
    if (issue) return { ...play, issue };
    seen.set(key, "Same video and time as row " + play.row);
    return { ...play, input };
  });
}

// A lost response may have saved a clip. Check the project before writing or retrying.
export async function importPlays(projectId: string, selected: ReadyPlay[], clips: Clip[], signal: AbortSignal,
  onSaved: (clip: Clip) => void) {
  function check() {
    signal.throwIfAborted();
    if (selectedProjectId() !== projectId) throw new Error("Return to the original project to import these plays.");
  }
  check();
  const known = new Set(clips.map(clip => clip.source.id));
  const pending = new Set(selected.map(play => seconds(play.timecode)));
  const latest = await listSources(projectId, signal);
  const others: Clip[] = [];
  for (const entry of latest) {
    if (entry.kind !== "film" || entry.project_id !== projectId || known.has(entry.id) || !pending.has(seconds(entry.selection))) continue;
    check();
    const item = await getSource(entry.id, entry.revision, signal);
    if (item.id !== entry.id || item.project_id !== projectId || item.revision !== entry.revision)
      throw new Error("Couldn’t verify existing film notes.");
    others.push(filmClip(item));
  }
  for (const { input, timecode, title } of selected) {
    check();
    const prior = others.find(clip => seconds(clip.source.selection) === seconds(timecode) && ("url" in input
      ? clip.url && new URL(clip.url).href === new URL(input.url).href
      : clip.file && matchesFile({ name: input.file_name, size: input.file_size, lastModified: input.file_modified }, clip.file)));
    const source = prior?.source ?? await importSource(projectId, title, input);
    if (source.project_id !== projectId || (!prior && source.selection !== timecode))
      throw new Error("Couldn’t verify the saved play.");
    onSaved(filmClip(source));
  }
}
