import "./test-dom";
import assert from "node:assert/strict";
import { resolveObjectURL } from "node:buffer";
import test from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { FilmSubtitles } from "./components/sources/FilmSubtitles";
import { filmClip, reviewClips } from "./components/sources/film";
import { subtitleCues, webVtt } from "./components/sources/film-subtitles";
import type { SourceSnapshot } from "./lib/integrations";

const file = new File(["video"], "Private practice [2].mp4", { lastModified: 123456789 });
function mark(id: string, timecode: string, title: string, notes = "Stay home.") {
  const source: SourceSnapshot = {
    id, project_id: "private-project", kind: "film", title, url: null, selection: timecode,
    created_at: "2026-01-01", updated_at: "2026-01-02", revision: 2, row_count: 1,
    columns: ["timecode", "notes", "file_name", "file_size", "file_modified"],
    rows: [{ timecode, notes, file_name: file.name, file_size: file.size, file_modified: file.lastModified }],
  };
  return filmClip(source);
}
const first = mark("wing-id", "00:02", "García & Lee", "Peel to <b>21</b>.\n\n00:05 --> 00:06\r\nWEBVTT");
const staff = mark("staff-id", "00:04", "Staff only", "Private observation.");
const last = mark("cut-id", "00:06", "Back cut");
const chosen = new Set([first.source.id, last.source.id]);

test("subtitles intersect the review, search and selection without falling back to private clips", () => {
  const linked = filmClip({ ...first.source, id: "link", url: "https://video.invalid/play?staff=secret", title: "Link" });
  const other = mark("other", "00:02", "Other film");
  other.file!.file_size++;
  const review = reviewClips([last, linked, other, mark("end", "00:10", "End"), first, staff], file, 10);
  assert.deepEqual(subtitleCues([staff], chosen, true), []);
  assert.equal(webVtt(subtitleCues(review, chosen, false), 9.32),
    "WEBVTT\n\n00:00:02.000 --> 00:00:06.000\nGarcía &amp; Lee\n\n00:00:06.000 --> 00:00:09.320\nBack cut\n");
  const withNotes = webVtt(subtitleCues([first], new Set(), true), 90);
  assert.equal(withNotes, "WEBVTT\n\n00:00:02.000 --> 00:00:07.000\nGarcía &amp; Lee\nPeel to &lt;b&gt;21&lt;/b&gt;. 00:05 --&gt; 00:06 WEBVTT\n");
});

test("coincident marks share an end time, long footage keeps hours and only the previewed excerpt leaves", () => {
  const cues = subtitleCues([mark("a", "1:01:02", "A", "🏀".repeat(150) + "hidden tail"),
    mark("b", "1:01:02", "B"), mark("c", "1:01:04", "C")], new Set(), true);
  const vtt = webVtt(cues, 3664.625);
  assert.equal(vtt.match(/01:01:02.000 --> 01:01:04.000/g)?.length, 2);
  assert.match(vtt, /01:01:04.000 --> 01:01:04.625/);
  assert.match(cues[0].note, /^🏀+…$/u);
  assert.ok(vtt.includes(cues[0].note));
  assert.doesNotMatch(vtt, /hidden tail/);
});

test("the preview pauses playback, resets on cancel and downloads only the checked text", async t => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = "<main></main>";
  const root = createRoot(document.querySelector("main")!);
  t.after(async () => { await act(async () => root.unmount()); });
  let pauses = 0;
  const render = async (sequence = [first, staff, last], selected = chosen, currentId?: string, filtered?: boolean) => act(async () => root.render(
    <FilmSubtitles filename={file.name} sequence={sequence} duration={10} selected={selected}
      currentId={currentId} filtered={filtered} onOpen={() => pauses++} />
  ));
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
  const button = (name: string) => [...document.querySelectorAll("button")].find(item => item.textContent === name)!;
  const click = async (el: HTMLElement) => act(async () => el.click());
  const preview = () => click(button("Download subtitles"));
  const includeNotes = () => dialog().querySelector<HTMLInputElement>("input")!;
  const downloads: ReturnType<typeof resolveObjectURL>[] = [];
  const anchor = window.HTMLAnchorElement.prototype;
  const original = anchor.click;
  anchor.click = function () {
    assert.equal(this.download, "Scouting.vtt");
    downloads.push(resolveObjectURL(this.href));
  };
  t.after(() => { anchor.click = original; });
  await render();
  await preview();
  assert.equal(pauses, 1);
  assert.ok(dialog().textContent?.includes(file.name));
  assert.doesNotMatch(dialog().textContent!, /Staff only|Stay home/);
  await click(includeNotes());
  assert.match(dialog().textContent!, /Stay home/);
  assert.doesNotMatch(dialog().textContent!, /Private observation/);
  await click(button("Cancel"));
  assert.equal(downloads.length, 0);
  await preview();
  assert.equal(includeNotes().checked, false);
  const rows = dialog().querySelectorAll<HTMLInputElement>("fieldset input");
  await click(rows[0]);
  await click(rows[1]);
  assert.ok(button("Download .vtt").disabled);
  await click(rows[1]);
  await click(includeNotes());
  await click(button("Download .vtt"));
  assert.equal(downloads.length, 1);
  const result = downloads[0];
  assert.equal(result?.type, "text/vtt;charset=utf-8");
  assert.equal(await result?.text(), "WEBVTT\n\n00:00:06.000 --> 00:00:10.000\nBack cut\nStay home.\n");
  assert.deepEqual([...chosen], ["wing-id", "cut-id"]);
  await render([staff]);
  await preview();
  assert.match(dialog().textContent!, /No selected clips/);
  assert.ok(button("Download .vtt").disabled);
  await click(button("Cancel"));
  await render([first, staff, last], new Set(), first.source.id);
  await preview();
  await click(includeNotes());
  assert.match(dialog().textContent!, /Peel to/);
  assert.doesNotMatch(dialog().textContent!, /Private observation|Stay home/);
  await click(button("Select all"));
  assert.match(dialog().textContent!, /Private observation/);
  await click(button("Clear all"));
  assert.ok(button("Download .vtt").disabled);
  await click(button("Cancel"));
  await render([first, staff, last], new Set());
  await preview();
  assert.ok(button("Download .vtt").disabled);
  await click(button("Cancel"));
  await render([first, last], new Set(), first.source.id, true);
  await preview();
  assert.match(dialog().textContent!, /2 of 2 included/);
});
