import { seconds, type Clip } from "./film";

// Keep the preview and the file identical. A line break must never create a new cue.
function line(text: string) {
  const value = text.replace(/[\s\p{Cc}]+/gu, " ").trim();
  if (value.length <= 100) return value;
  let length = 0;
  for (const { index } of new Intl.Segmenter().segment(value)) {
    if (++length > 100) {
      const boundary = value.lastIndexOf(" ", index);
      return value.slice(0, boundary > index * 0.8 ? boundary : index).trimEnd() + "…";
    }
  }
  return value;
}

// The player's review sequence already matches the open file, duration and search.
export function subtitleCues(sequence: Clip[], selected: ReadonlySet<string>, notes: boolean) {
  return sequence.filter(({ source }) => !selected.size || selected.has(source.id)).map(({ source, notes: text, newer }) => ({
    id: source.id, timecode: source.selection, title: line(source.title), note: notes ? line(text) : "",
    version: newer ? `v${source.revision} of ${newer}` : undefined,
  }));
}

function timestamp(ms: number) {
  const pad = (n: number) => String(Math.floor(n)).padStart(2, "0");
  const clock = [ms / 3600000, ms / 60000 % 60, ms / 1000 % 60].map(pad).join(":");
  return clock + "." + String(ms % 1000).padStart(3, "0");
}

function escapeCue(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function webVtt(cues: ReturnType<typeof subtitleCues>, duration: number) {
  const blocks: string[] = [];
  // Stop at the next included play. Marks in the same second appear together.
  let next = Math.round(duration * 1000);
  let start = next;
  for (let i = cues.length - 1; i >= 0; i--) {
    const { timecode, title, note } = cues[i];
    const time = seconds(timecode) * 1000;
    if (time < start) next = start;
    start = time;
    const end = Math.max(start + 1, Math.min(start + 5000, next));
    const text = note ? title + "\n" + note : title;
    blocks.push(`${timestamp(start)} --> ${timestamp(end)}\n${escapeCue(text)}\n`);
  }
  return "WEBVTT\n\n" + blocks.reverse().join("\n");
}
