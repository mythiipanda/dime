import "./test-dom";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { FilmImport } from "./components/sources/FilmImport";
import { filmClip, type Clip } from "./components/sources/film";
import { importPlays, playColumns, previewPlays } from "./components/sources/film-import";
import type { SourceSnapshot } from "./lib/integrations";

const project = "a".repeat(32);
const url = "https://example.org/film?camera=baseline&t=428#review";
const notes = "Beat the tag, slipped under the screen.\n#7 hit [roller] & recovered.";
const row = { Player: "García", Title: "Horns", Timecode: "07:08", Notes: notes, Video: url };
const sheet: SourceSnapshot = {
  id: "b".repeat(32), project_id: project, kind: "csv", title: "film-log.csv", revision: 2, url: null,
  columns: Object.keys(row), selection: "", row_count: 1, rows: [row], created_at: "2026-01-01", updated_at: "2026-01-03",
};
const columns = playColumns(sheet.columns);
const first: SourceSnapshot = {
  ...sheet, id: "c".repeat(32), kind: "film", title: row.Title, url, selection: "7:08", columns: ["timecode", "notes"],
  rows: [{ timecode: "7:08", notes: "Updated observation" }],
};

test("film previews prefer exact headers, support custom columns and preserve notes and timestamped links", () => {
  assert.deepEqual(columns, { title: "Title", timecode: "Timecode", notes: "Notes", video: "Video" });
  assert.deepEqual(playColumns(["playTitle", "Start Time", "Observation", "clip_url"]),
    { title: "playTitle", timecode: "Start Time", notes: "Observation", video: "clip_url" });
  assert.deepEqual(previewPlays(sheet, { ...columns, video: "" }, []), []);
  const [play] = previewPlays(sheet, { ...columns, title: "Player" }, []);
  assert.ok("input" in play);
  assert.equal(play.title, row.Player);
  assert.deepEqual(play.input, { kind: "film", notes, timecode: "07:08", url });
});

test("numeric timecodes require explicit units and retain whole seconds across Excel conversion", () => {
  const rows = [row, { ...row, Timecode: 3852 / 86400 }, { ...row, Timecode: 100.5 / 86400 }];
  const workbook: SourceSnapshot = { ...sheet, kind: "xlsx", rows };
  assert.ok("issue" in previewPlays(workbook, columns, [])[1]);
  const [text, stamp, partial] = previewPlays(workbook, columns, [], undefined, "excel");
  assert.equal(text.timecode, row.Timecode);
  assert.ok("input" in stamp && stamp.input.timecode === "1:04:12");
  assert.ok("issue" in partial);
  const seconds = { ...sheet, rows: [0, 428, -1, 1.5, 3600000].map(Timecode => ({ ...row, Timecode })) };
  const preview = previewPlays(seconds, columns, [], undefined, "seconds");
  assert.deepEqual(preview.filter(play => "input" in play).map(play => play.timecode), ["00:00", "07:08"]);
});

test("invalid rows stay visible, with no importable input or access tokens", () => {
  const rows = [
    { ...row, Notes: null }, { ...row, Title: "x".repeat(161) }, { ...row, Timecode: "07:61" },
    ...["http://example.org", "https://u:p@example.org", "https://example.org:8443", "https://example.org/?api_key=secret",
      "https://example.org/#access_token=secret"].map(Video => ({ ...row, Video })),
  ];
  const preview = previewPlays({ ...sheet, rows }, columns, []);
  assert.equal(preview.length, rows.length);
  assert.ok(preview.every(play => "issue" in play && !("input" in play)));
  assert.doesNotMatch(JSON.stringify(preview), /secret/);
});

test("duplicates use project, video and elapsed time, even after editing the original observation", () => {
  const rows = [row, { ...row, Title: "Second tag", Timecode: "7:08" }, { ...row, Video: url + "-another" }];
  const preview = previewPlays({ ...sheet, rows }, columns, [filmClip({ ...first, project_id: "other" })]);
  assert.ok("input" in preview[0] && "input" in preview[2]);
  assert.ok("issue" in preview[1] && preview[1].issue.includes("row 1"));
  const [saved] = previewPlays(sheet, columns, [filmClip(first)]);
  assert.ok("issue" in saved && saved.issue.includes("Already"));
});

test("local play previews check duration and file identity, and send metadata only", () => {
  const file = new File(["fixture"], "Practice.webm", { lastModified: 123456 });
  const mapping = { ...columns, video: "" };
  const [late] = previewPlays(sheet, mapping, [], { file, duration: 428 });
  assert.ok("issue" in late);
  const [play] = previewPlays(sheet, mapping, [], { file, duration: 428.5 });
  assert.ok("input" in play);
  const meta = { file_name: file.name, file_size: file.size, file_modified: file.lastModified };
  assert.deepEqual(play.input, { kind: "film", timecode: "07:08", notes, ...meta });
  const local = filmClip({ ...first, url: null, rows: [{ ...first.rows[0], ...meta, file_modified: 123000 }] });
  assert.ok("issue" in previewPlays(sheet, mapping, [local], { file, duration: 440 })[0]);
  assert.ok("input" in previewPlays(sheet, mapping, [local], { file: new File(["fixture"], "Other.webm"), duration: 440 })[0]);
});

function host(t: TestContext, reply: (body: Record<string, unknown>) => object) {
  const original = globalThis.fetch;
  window.history.replaceState({}, "", "/scout?project=" + project);
  window.localStorage.setItem("dime_client", "anon:film-import-test");
  globalThis.fetch = async (url, init) => {
    assert.ok(String(url).endsWith("/api/integrations"));
    return Response.json(reply(JSON.parse(String(init?.body))));
  };
  t.after(() => { globalThis.fetch = original; });
}

const plays = previewPlays({ ...sheet, rows: [row, { ...row, Timecode: "12:30" }] }, columns, []).filter(play => "input" in play);

test("retry checks the exact revision before writing the remaining plays after a lost response", async t => {
  let posted = 0;
  const saved: Clip[] = [];
  host(t, body => {
    if (body.action === "list") {
      assert.equal(body.project_id, project);
      return { sources: posted ? [first] : [] };
    }
    if (body.action === "get") {
      assert.deepEqual(body, { action: "get", id: first.id, revision: 2 });
      return { source: first };
    }
    if (++posted === 1) throw new Error("Lost response");
    assert.deepEqual(body, { action: "import", project_id: project, title: "Horns", source: plays[1].input });
    return { source: { ...first, id: "d".repeat(32), selection: "12:30", rows: [{ timecode: "12:30", notes }] } };
  });
  const run = () => importPlays(project, plays, [], new AbortController().signal, clip => saved.push(clip));
  await assert.rejects(run(), /reach the Dime host/);
  await run();
  assert.equal(posted, 2);
  assert.deepEqual(saved.map(clip => clip.source.selection), ["7:08", "12:30"]);
});

test("stop and project navigation both prevent the next write", async t => {
  let posted = 0;
  host(t, body => {
    if (body.action === "list") return { sources: [] };
    posted++;
    return { source: { ...first, selection: row.Timecode, rows: [{ timecode: row.Timecode, notes }] } };
  });
  const controller = new AbortController();
  await assert.rejects(importPlays(project, plays, [], controller.signal, () => controller.abort()), { name: "AbortError" });
  await assert.rejects(importPlays(project, plays, [], new AbortController().signal, () => {
    window.history.replaceState({}, "", "/scout?project=" + "e".repeat(32));
  }), /original project/);
  assert.equal(posted, 2);
});

test("previewing Finals plays creates no files and excludes clips already in the project", async t => {
  const saved = filmClip({ ...first, url: "https://www.nba.com/watch/video/derrick-white-with-a-phenomenal-block",
    selection: "00:00", rows: [{ timecode: "00:00", notes: "Weak-side help" }] });
  const requests: unknown[] = [];
  host(t, body => {
    requests.push(body);
    return { sources: [] };
  });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = "<main></main>";
  const root = createRoot(document.querySelector("main")!);
  t.after(async () => { await act(async () => root.unmount()); });
  await act(async () => root.render(<FilmImport projectId={project} clips={[saved]} example onImported={() => assert.fail("Unexpected import")} />));
  await act(async () => document.querySelector("button")!.click());
  const dialog = document.querySelector('[role="dialog"]')!;
  assert.equal(dialog.querySelectorAll('input[type="checkbox"]:checked').length, 2);
  assert.equal(dialog.querySelectorAll('input[type="checkbox"]:disabled').length, 1);
  assert.match(dialog.textContent!, /Already in Film notes/);
  assert.match(dialog.textContent!, /Import 2 plays/);
  await act(async () => [...dialog.querySelectorAll("button")].find(b => b.textContent === "Cancel")!.click());
  assert.deepEqual(requests, [{ action: "list", project_id: project }]);
});

test("a partial Finals import keeps Retry open and returns confirmed clips exactly once", async t => {
  const attempts: unknown[] = [];
  const completed: Clip[][] = [];
  host(t, body => {
    if (body.action === "list") return { sources: [] };
    assert.equal(body.action, "import");
    attempts.push(body.title);
    if (attempts.length === 2) throw new Error("Timeout");
    const play = body.source as { notes: string; timecode: string; url: string };
    return { source: { ...first, id: String(attempts.length).repeat(32), title: body.title,
      url: play.url, selection: play.timecode, rows: [{ timecode: play.timecode, notes: play.notes }] } };
  });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = "<main></main>";
  const root = createRoot(document.querySelector("main")!);
  t.after(async () => { await act(async () => root.unmount()); });
  await act(async () => root.render(<FilmImport projectId={project} clips={[]} example onImported={batch => completed.push(batch)} />));
  const press = (label: string) => act(async () => [...document.querySelectorAll("button")].find(b => b.textContent === label)!.click());
  await press("Preview Finals plays");
  await press("Import 3 plays");
  assert.match(document.querySelector('[role="alert"]')!.textContent!, /Confirmed 1 of 3/);
  assert.equal(completed.length, 0);
  await press("Retry");
  assert.equal(completed.length, 1);
  const titles = completed[0].map(clip => clip.source.title);
  assert.equal(new Set(titles).size, 3);
  assert.deepEqual(attempts, [titles[0], titles[1], titles[1], titles[2]]);
});

test("changing or losing the loaded video clears a draft before the user can save it", async t => {
  const localSheet = { ...sheet, columns: sheet.columns.filter(column => column !== "Video") };
  const requests: unknown[] = [];
  host(t, body => {
    requests.push(body);
    return body.action === "list" ? { sources: [localSheet] } : { source: localSheet };
  });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = "<main></main>";
  const root = createRoot(document.querySelector("main")!);
  t.after(async () => { await act(async () => root.unmount()); });
  function show(name?: string) {
    const video = name ? { file: new File(["fixture"], name), duration: 500 } : undefined;
    return act(async () => root.render(<FilmImport projectId={project} clips={[]} disabled={false} video={video}
      onImported={() => assert.fail("Unexpected import")} />));
  }
  const check = () => document.querySelector<HTMLInputElement>('[role="dialog"] input[type="checkbox"]');
  await show("First.mp4");
  await act(async () => document.querySelector("button")!.click());
  await act(async () => check()!.click());
  assert.equal(check()?.checked, true);
  await show("Second.mp4");
  assert.equal(check()?.checked, false);
  await act(async () => check()!.click());
  await show();
  assert.equal(check(), null);
  assert.deepEqual(requests, [{ action: "list", project_id: project }, { action: "get", id: sheet.id, revision: 2 }]);
});
