import "./test-dom";
import assert from "node:assert/strict";
import { resolveObjectURL } from "node:buffer";
import test, { type TestContext } from "node:test";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { SelectionContext } from "./components/shell/ToolAgent";
import { FilmRoom } from "./components/sources/FilmRoom";
import { SourcesPanel } from "./components/sources/SourcesPanel";
import { filmClip, filmExport, filterClips, loadFilm, matchesFile, noteExcerpt, playheadTime, scoutingCells, sourcePath } from "./components/sources/film";
import type { SourceSnapshot } from "./lib/integrations";
import { validCell } from "./lib/notebooks";
import type { ViewContext } from "./lib/view-context";

const projectId = "a".repeat(32);
const video = "https://film.example.org/review?t=65&play=2";
const first: SourceSnapshot = {
  id: "b".repeat(32), project_id: projectId, kind: "film", title: "García on the wing", url: video, selection: "1:05",
  created_at: "2026-01-01", updated_at: "2026-01-02", revision: 2, row_count: 1, columns: ["timecode", "notes"],
  rows: [{ timecode: "1:05", notes: "Tags the roller, then closes out." }],
};
const next = { ...first, id: "c".repeat(32), title: "Corner switch", selection: "0:59",
  rows: [{ timecode: "0:59", notes: "The wing stays home." }] };
const file = { file_name: "Practice [2].mp4", file_size: 1234567, file_modified: 123456789 };
const local: SourceSnapshot = { ...first, url: null, columns: ["timecode", "notes", ...Object.keys(file)], rows: [{ ...first.rows[0], ...file }] };

function serve(t: TestContext, reply: (request: Record<string, unknown>, url: string) => unknown) {
  const previous = globalThis.fetch;
  const requests: Record<string, unknown>[] = [];
  window.localStorage.setItem("dime_client", "anon:scouting-test");
  globalThis.fetch = async (url, init) => {
    const request = JSON.parse(String(init?.body ?? "{}"));
    requests.push(request);
    const result = await reply(request, String(url));
    return result instanceof Response ? result : Response.json(result);
  };
  t.after(() => { globalThis.fetch = previous; });
  return requests;
}

async function mount(t: TestContext, element: ReactNode) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.history.replaceState({}, "", "/scout?project=" + projectId);
  document.body.innerHTML = "<main></main>";
  const root = createRoot(document.querySelector("main")!);
  t.after(async () => { await act(async () => root.unmount()); });
  await act(async () => root.render(element));
  return root;
}

async function click(text: string) {
  const container = document.querySelector('[role="dialog"]') ?? document;
  const button = [...container.querySelectorAll("button")].find(node => node.textContent === text || node.getAttribute("aria-label") === text);
  assert.ok(button && !button.disabled, text);
  await act(async () => button.click());
}

async function enter(selector: string, value: string) {
  const field = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
  assert.ok(field, selector);
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test("scouting lists only this project's clips and requests their exact versions", async t => {
  const requests = serve(t, request => request.action === "list" ? {
    sources: [first, { ...next, kind: "note" }, { ...next, project_id: "different" }, next],
  } : { source: request.id === first.id ? first : { ...next, revision: 3 } });
  const context: (ViewContext | undefined)[] = [];
  assert.match(renderToString(<FilmRoom projectId={projectId} />), /Loading film notes/);
  assert.equal(requests.length, 0);
  await mount(t, <SelectionContext.Provider value={selection => context.push(selection)}>
    <FilmRoom projectId={projectId} />
  </SelectionContext.Provider>);
  assert.deepEqual(requests, [{ action: "list", project_id: projectId },
    { action: "get", id: first.id, revision: 2 }, { action: "get", id: next.id, revision: 2 }]);
  assert.equal(document.querySelectorAll("li").length, 1);
  assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /1 film note/);
  assert.equal(document.querySelector("a")?.getAttribute("href"), video);
  assert.equal(document.querySelectorAll("a")[1].getAttribute("href"), sourcePath(first));
  assert.equal(context.at(-1)?.entities.table, `src_${first.id}_v2`);
  assert.equal(context.at(-1)?.entities.source_kind, "film");
  await enter('input[type="search"]', "no match");
  assert.equal(context.at(-1), undefined);
  await click("Clear search");
  assert.equal(document.activeElement?.getAttribute("type"), "search");
  assert.equal(requests.length, 3);
});

test("a new play reuses only the video and editing it keeps its timecode and history", async t => {
  const requests = serve(t, request => {
    if (request.action === "list") return { sources: [first] };
    if (request.action === "get") return { source: first };
    if (request.action === "import") return { source: next };
    return { source: { ...next, revision: 3, rows: [{ timecode: "0:59", notes: request.notes }] } };
  });
  await mount(t, <FilmRoom projectId={projectId} />);
  await click("Log another play");
  assert.equal(document.querySelector<HTMLInputElement>('input[type="url"]')?.value, video);
  assert.equal(document.querySelector<HTMLInputElement>('[name="timecode"]')?.value, "");
  assert.equal(document.querySelector("textarea")?.value, "");
  await enter('[name="timecode"]', "0:60");
  await enter('input[maxlength="160"]', next.title);
  await enter("textarea", next.rows[0].notes);
  await click("Save clip");
  assert.equal(requests.length, 2);
  assert.equal(document.querySelector('[name="timecode"]')?.getAttribute("aria-invalid"), "true");
  await enter('[name="timecode"]', next.selection);
  await click("Save clip");
  assert.deepEqual(requests[2], { action: "import", project_id: projectId, title: next.title,
    source: { kind: "film", url: video, notes: next.rows[0].notes, timecode: next.selection } });
  await click("Edit notes");
  assert.equal(document.querySelector('input[type="url"]'), null);
  assert.equal(document.querySelector('[name="timecode"]'), null);
  await enter("textarea", "Switch late.");
  await click("Save version");
  assert.deepEqual(requests[3], { action: "refresh", id: next.id, revision: 2, title: next.title, notes: "Switch late." });
  assert.equal(document.querySelectorAll("li").length, 2);
  assert.match(document.querySelectorAll("a")[1].href, /sourceRevision=3/);
});

test("local notes stay searchable by filename and keep a versioned reference in the notebook", () => {
  const clip = filmClip(local);
  assert.deepEqual(clip.file, file);
  assert.deepEqual(filterClips([filmClip(next), clip], "practice 1:05", "Recent"), [clip]);
  const [cell] = scoutingCells([clip], new Date());
  assert.ok(validCell(cell));
  assert.ok(cell.source.includes("Practice \\[2\\].mp4"));
  assert.ok(cell.source.includes("1:05"));
  assert.ok(cell.source.includes(sourcePath(local)));
  assert.doesNotMatch(cell.source, /Open video|file:|blob:|1234567/);
  assert.throws(() => filmClip({ ...local, rows: first.rows }), /incomplete/);
});

test("a local clip checks the selected file before seeking and never marks beyond the final frame", () => {
  const chosen = { name: file.file_name, size: file.file_size, lastModified: file.file_modified };
  assert.ok(matchesFile(chosen, file));
  for (const change of [{ name: "Wrong.mp4" }, { size: chosen.size + 1 }, { lastModified: chosen.lastModified + 1 }])
    assert.equal(matchesFile({ ...chosen, ...change }, file), false);
  const webkit = { ...chosen, lastModified: 123456000 };
  assert.ok(matchesFile(webkit, file));
  assert.ok(matchesFile(chosen, { ...file, file_modified: webkit.lastModified }));
  assert.equal(matchesFile({ ...chosen, lastModified: 123457000 }, file), false);
  assert.equal(playheadTime(0, 10), "00:00");
  assert.equal(playheadTime(10, 10), "00:09");
  assert.equal(playheadTime(68.8, 180), "01:08");
  assert.equal(playheadTime(3600.8, 3700), "1:00:00");
});

test("a local clip remains readable and editable after reload with no video attached", async t => {
  const requests = serve(t, request => {
    if (request.action === "list") return { sources: [local] };
    if (request.action === "get") return { source: local };
    return { source: { ...local, revision: 3, rows: [{ ...local.rows[0], notes: request.notes }] } };
  });
  await mount(t, <FilmRoom projectId={projectId} sourceId={local.id} sourceRevision="2" />);
  window.history.replaceState({}, "", sourcePath(local).replace("/sources", "/scout"));
  assert.equal(document.querySelector("video"), null);
  assert.equal(document.querySelectorAll("a").length, 1);
  assert.equal(document.querySelector("a")?.getAttribute("href"), sourcePath(local));
  assert.match(document.body.textContent ?? "", /Practice \[2\].mp4/);
  await click("Edit notes");
  await enter("textarea", "Tag earlier.");
  await click("Save version");
  assert.deepEqual(requests.at(-1), { action: "refresh", id: local.id, revision: 2, title: local.title, notes: "Tag earlier." });
  assert.match(document.body.textContent ?? "", /Tag earlier/);
  assert.equal(new URL(window.location.href).searchParams.get("sourceRevision"), "3");
});

async function attachVideo() {
  const picker = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  const selected = new File([new Uint8Array(file.file_size)], file.file_name, { type: "video/mp4", lastModified: file.file_modified });
  Object.defineProperty(picker, "files", { configurable: true, value: [selected] });
  await act(async () => picker.dispatchEvent(new Event("change", { bubbles: true })));
  const media = document.querySelector("video")!;
  const url = media.src;
  assert.equal(resolveObjectURL(url)?.size, selected.size);
  Object.defineProperties(media, {
    duration: { value: 90 }, videoWidth: { value: 640 },
    pause: { value() {} }, load: { value() {} },
  });
  await act(async () => media.dispatchEvent(new Event("loadedmetadata")));
  return { media, url };
}

test("a local play sends only file metadata and notes, and closing the player releases its object URL", async t => {
  const requests = serve(t, request => request.action === "list" ? { sources: [] } : { source: local });
  await mount(t, <FilmRoom projectId={projectId} />);
  const { media, url } = await attachVideo();
  media.currentTime = 64.3;
  await act(async () => media.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
  assert.equal(media.currentTime, 65);
  assert.equal(requests.length, 1);
  await click("Log this play");
  assert.match(document.querySelector('[role="dialog"]')?.textContent ?? "", /01:05/);
  await enter('input[maxlength="160"]', local.title);
  await enter("textarea", "Late tag.");
  await click("Save clip");
  assert.deepEqual(requests[1], { action: "import", project_id: projectId, title: local.title,
    source: { kind: "film", timecode: "01:05", notes: "Late tag.", ...file } });
  assert.equal(media.currentTime, 65);
  assert.match(document.querySelector('[aria-label="Clip review"]')?.textContent ?? "", /García on the wing/);
  await click("Close video");
  assert.equal(document.querySelector("video"), null);
  assert.equal(resolveObjectURL(url), undefined);
});

function localMark(id: string, timecode: string, title: string): SourceSnapshot {
  return { ...local, id: id.repeat(32), title, selection: timecode, rows: [{ ...file, timecode, notes: "Watch the help defender." }] };
}

test("one local file reviews only matching, playable notes in timecode order and keeps Ask on the same version", async t => {
  const earlier = localMark("c", "0:48", "Wing screen");
  const later = localMark("d", "1:11", "Wing cut");
  const other = localMark("e", "0:59", "Wing roll");
  other.rows[0].file_size = file.file_size + 1;
  const sources = [local, later, other, earlier, localMark("f", "0:55", "Switch"), localMark("1", "1:30", "Wing out of bounds"),
    { ...next, id: "2".repeat(32) }];
  const requests = serve(t, request => request.action === "list" ? { sources } : { source: sources.find(item => item.id === request.id) });
  const context: (ViewContext | undefined)[] = [];
  await mount(t, <SelectionContext.Provider value={selection => context.push(selection)}>
    <FilmRoom projectId={projectId} />
  </SelectionContext.Provider>);
  const search = 'input[type="search"]';
  await enter(search, "wing");
  await click("Locate video");
  const { media, url } = await attachVideo();
  const press = async (key: string, ctrlKey = false) => act(async () => {
    media.dispatchEvent(new window.KeyboardEvent("keydown", { key, ctrlKey, bubbles: true }));
  });
  const control = (name: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
  assert.equal(media.currentTime, 65);
  assert.equal(media.controls, true);
  await press("[", true);
  assert.equal(media.currentTime, 65);
  await press("[");
  assert.equal(media.currentTime, 48);
  assert.equal(context.at(-1)?.entities.table, `src_${earlier.id}_v2`);
  assert.equal(control("Previous clip").disabled, true);
  await act(async () => control("Next clip").click());
  await press("]");
  assert.equal(media.currentTime, 71);
  assert.equal(control("Next clip").disabled, true);
  assert.equal(context.at(-1)?.entities.table, `src_${later.id}_v2`);
  assert.equal(document.getElementById(`clip-${later.id}`)?.getAttribute("aria-expanded"), "true");
  await enter(search, "wing screen");
  assert.equal(media.currentTime, 71);
  assert.doesNotMatch(document.querySelector('[aria-label="Local video"]')!.textContent!, /Wing cut/);
  await click("Review 1 clip");
  assert.equal(media.currentTime, 48);
  assert.equal(document.querySelector("video")?.src, url);
  assert.equal(requests.length, sources.length + 1);
});

test("review selections survive a search change and include only chosen source versions", async t => {
  const earlier = localMark("c", "0:48", "Corner screen");
  const sources = [local, earlier, localMark("d", "0:59", "Switch")];
  const requests = serve(t, (request, url) => {
    if (url.endsWith("/api/objects")) return { object_id: "fixture-book", owner_token: "owner", read_token: "reader" };
    return request.action === "list" ? { sources } : { source: sources.find(item => item.id === request.id) };
  });
  await mount(t, <FilmRoom projectId={projectId} />);
  await click("Locate video");
  const { media } = await attachVideo();
  const include = async () => act(async () => {
    document.querySelector<HTMLInputElement>('[aria-label="Clip review"] input[type="checkbox"]')!.click();
  });
  await include();
  await click("Clear selection");
  await include();
  for (let i = 0; i < 2; i++) {
    await act(async () => media.dispatchEvent(new window.KeyboardEvent("keydown", { key: "[", bubbles: true })));
    await include();
    if (!i) await include();
  }
  await enter('input[type="search"]', "corner");
  assert.match(document.body.textContent ?? "", /1 outside this search/);
  await click("Close video");
  await click("Save to notebook");
  assert.equal(document.querySelectorAll('[role="dialog"] input[type="checkbox"]:checked').length, 2);
  await click("Create notebook");
  const { cells } = requests.at(-1)?.payload as { cells: { source: string }[] };
  assert.equal(cells.length, 2);
  assert.ok(cells[0].source.includes(sourcePath(earlier)));
  assert.ok(cells[1].source.includes(sourcePath(local)));
  assert.equal(window.location.pathname, "/notebooks");
});

test("marks at the same second stay distinct, and switching projects releases the file and selection", async t => {
  const second = localMark("c", "01:05", "Second angle");
  const sources = [local, second];
  serve(t, request => request.action === "list"
    ? { sources: request.project_id === projectId ? sources : [] }
    : { source: sources.find(item => item.id === request.id) });
  const root = await mount(t, <FilmRoom projectId={projectId} />);
  await click("Locate video");
  const { media, url } = await attachVideo();
  const checkbox = document.querySelector<HTMLInputElement>('[aria-label="Clip review"] input[type="checkbox"]')!;
  await act(async () => { checkbox.focus(); checkbox.click(); });
  await act(async () => checkbox.dispatchEvent(new window.KeyboardEvent("keydown", { key: "]", bubbles: true })));
  assert.equal(document.activeElement, checkbox);
  assert.equal(checkbox.checked, false);
  assert.equal(media.currentTime, 65);
  assert.equal(document.querySelector('[aria-label="Clip review"] h2')?.textContent, "Second angle");
  await act(async () => root.render(<FilmRoom projectId={"3".repeat(32)} />));
  assert.equal(resolveObjectURL(url), undefined);
  await act(async () => root.render(<FilmRoom projectId={projectId} />));
  assert.equal(document.querySelector("video"), null);
  assert.doesNotMatch(document.body.textContent ?? "", /selected for notebook/);
});

test("a retry that loses a selected note cannot silently include unrelated clips in the notebook", async t => {
  let retry = false;
  serve(t, request => {
    if (request.action === "list") return { sources: [local, next] };
    return { source: request.id === local.id && !retry ? local : request.id === next.id && retry ? next : null };
  });
  await mount(t, <FilmRoom projectId={projectId} />);
  await click("Locate video");
  await attachVideo();
  await act(async () => document.querySelector<HTMLInputElement>('[aria-label="Clip review"] input[type="checkbox"]')!.click());
  retry = true;
  await click("Try again");
  const create = [...document.querySelectorAll("button")].find(button => button.textContent === "Save to notebook")!;
  assert.ok(create.disabled);
  assert.match(document.body.textContent ?? "", /selection is incomplete/);
  await click("Clear selection");
  assert.equal(create.disabled, false);
});

test("a file URL pasted in the link form is rejected before sending the path", async t => {
  const requests = serve(t, () => ({ sources: [] }));
  await mount(t, <FilmRoom projectId={projectId} />);
  await enter('input[type="url"]', "file:///private/Practice.mp4");
  await enter('[name="timecode"]', "0:25");
  await enter('input[maxlength="160"]', "Rotation");
  await enter("textarea", "Cut to the corner.");
  await click("Save clip");
  assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /HTTPS/);
  assert.equal(requests.length, 1);
});

test("a conflicting edit keeps the draft and requires another save against the newer revision", async t => {
  const latest = { ...first, revision: 3, rows: [{ timecode: first.selection, notes: "Other tab" }] };
  const requests = serve(t, request => {
    if (request.action === "list") return { sources: [first] };
    if (request.action === "get") return { source: request.revision ? first : latest };
    if (request.revision === first.revision) return Response.json({ detail: "Source changed" }, { status: 409 });
    return { source: { ...latest, revision: 4, rows: [{ timecode: first.selection, notes: request.notes }] } };
  });
  await mount(t, <FilmRoom projectId={projectId} />);
  await click("Edit notes");
  await enter("textarea", "My draft");
  await click("Save version");
  assert.equal(document.querySelector("textarea")?.value, "My draft");
  assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /Other tab/);
  assert.equal(requests.filter(request => request.action === "refresh").length, 1);
  await click("Save as version 4");
  assert.equal(requests.at(-1)?.revision, 3);
  assert.equal(requests.at(-1)?.notes, "My draft");
  assert.match(document.querySelectorAll("a")[1].href, /sourceRevision=4/);
});

test("collapsed observations show the search hit even when it is near the end of a long note", () => {
  const notes = "Watch the screen. ".repeat(400) + "He slips to the rim.";
  const snippet = noteExcerpt(notes, "  guard   SLIPS ", false);
  assert.equal(snippet.hit, "slips");
  assert.ok(snippet.before.startsWith("…"));
  const full = noteExcerpt(notes, "slips", true);
  assert.equal(full.before + full.hit + full.rest, notes);
});

test("search highlights the original spelling across languages and combining accents", () => {
  const notes = "Garci\u0301a 림 guard SLIP";
  for (const [query, expected] of [["garcia", "Garci\u0301a"], ["림", "림"], ["slip", "SLIP"]]) {
    const { before, hit, rest } = noteExcerpt(notes, query, true);
    assert.equal(hit, expected);
    assert.equal(before + hit + rest, notes);
  }
});

test("search crosses titles, notes and times, and the notebook contains only checked plays", async t => {
  const clips = [filmClip(first), filmClip(next)];
  assert.deepEqual(filterClips(clips, "garcia ROLLER 1:05", "Recent"), [clips[0]]);
  assert.deepEqual(filterClips(clips, "", "Timecode"), [clips[1], clips[0]]);
  const requests = serve(t, (request, url) => {
    if (url.endsWith("/api/objects")) return { object_id: "fixture-book", owner_token: "owner", read_token: "reader" };
    if (request.action === "list") return { sources: [first, next] };
    return { source: request.id === first.id ? first : next };
  });
  await mount(t, <FilmRoom projectId={projectId} />);
  await enter('input[type="search"]', "wing");
  await click("Save to notebook");
  await click("Clear all");
  const checkbox = document.querySelector<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')!;
  await act(async () => checkbox.click());
  await click("Create notebook");
  assert.equal(requests.length, 4);
  const book = requests[3];
  assert.equal(book.kind, "notebook");
  assert.equal(book.project_id, projectId);
  const { cells } = book.payload as { cells: { source: string }[] };
  assert.equal(cells.length, 1);
  assert.ok(validCell(cells[0]));
  assert.ok(cells[0].source.includes(sourcePath(first)));
  assert.ok(cells[0].source.includes("1:05"));
  assert.equal(window.location.pathname, "/notebooks");
});

test("pick a linked play for a notebook independently of the expanded clip and search", async t => {
  serve(t, request => request.action === "list" ? { sources: [first, next] } : { source: request.id === first.id ? first : next });
  await mount(t, <FilmRoom projectId={projectId} />);
  const boxes = document.querySelectorAll<HTMLInputElement>('[aria-label="Film notes"] input[type="checkbox"]');
  assert.equal(boxes.length, 2);
  await act(async () => boxes[1].click());
  assert.equal(document.querySelector("a")?.getAttribute("href"), video);
  await enter('input[type="search"]', "garcia");
  assert.match(document.body.textContent!, /1 selected for notebook · 1 outside this search/);
  await click("Save to notebook");
  assert.equal(document.querySelectorAll('[role="dialog"] input[type="checkbox"]:checked').length, 1);
  assert.ok(document.querySelector('[role="dialog"]')?.textContent?.includes(next.title));
  assert.ok(!document.querySelector('[role="dialog"]')?.textContent?.includes(first.title));
});

test("film notebooks escape embedded Markdown and carry source links through long notes", () => {
  const clip = filmClip({ ...first, rows: [{ timecode: first.selection, notes: "![image](https://example.org) " + "Rotate. ".repeat(1400) }] });
  const cells = scoutingCells([clip], new Date());
  assert.ok(cells.length > 1);
  assert.ok(cells.every(cell => validCell(cell) && cell.source.includes(sourcePath(first))));
  assert.ok(!cells[0].source.includes("![image]"));
  assert.throws(() => scoutingCells(Array(41).fill(filmClip(first)), new Date()), /fewer clips/);
  assert.throws(() => filmClip({ ...first, url: "file:///video" }), /unavailable/);
});

test("jersey numbers at line starts stay literal instead of becoming a numbered list", () => {
  const notes = "23. Tracks the ball.\n14. Switch at the nail.\n---\n&copy;";
  const clip = filmClip({ ...first, rows: [{ timecode: first.selection, notes }] });
  const [cell] = scoutingCells([clip], new Date());
  assert.ok(cell.source.includes("23\\. Tracks the ball.  \n14\\. Switch at the nail.  \n\\---  \n\\&copy;"));
});

test("an interrupted load never schedules the next batch or publishes to the new project", async t => {
  const abort = new AbortController();
  const requests = serve(t, request => {
    if (request.action === "list") return { sources: Array(9).fill(first) };
    abort.abort();
    return { source: first };
  });
  await assert.rejects(loadFilm(projectId, abort.signal, () => assert.fail()), { name: "AbortError" });
  assert.equal(requests.filter(request => request.action === "get").length, 4);
});

test("a link to an old note cannot silently show the current version", async t => {
  const requests = serve(t, request => request.action === "list" ? { sources: [first] }
    : { source: { ...first, revision: 1, rows: [{ timecode: first.selection, notes: "First read" }] } });
  const view = (version: string) => <SourcesPanel projectId={projectId} sourceId={first.id} sourceRevision={version} onOpen={() => {}} />;
  const root = await mount(t, view("1"));
  assert.match(document.body.textContent ?? "", /First read/);
  assert.equal(requests[1].revision, 1);
  for (const revision of ["0", "", "3", "1.5", "invalid", "2"]) {
    await act(async () => root.render(view(revision)));
    assert.ok(document.querySelector('[role="alert"]'));
    assert.doesNotMatch(document.body.textContent ?? "", /First read/);
  }
  assert.equal(requests.filter(request => request.action === "get").length, 2);
});

test("a single film export preserves a video URL with query parameters and omits unusable or private references", () => {
  const text = filmExport({ ...first, title: "Compare [two] clips" });
  assert.match(text, /## Compare \\\[two\\\] clips/);
  assert.ok(text.includes("[Open video](<https://film.example.org/review?t=65&amp;play=2>)"));
  assert.ok(text.includes("1:05 · Film note · version 2"));
  assert.doesNotMatch(text, /project=|sourceRevision/);
  assert.equal(filmExport({ ...first, url: "file:///tmp/test.mp4" }), "");
  assert.equal(filmExport({ ...local, rows: [{ ...local.rows[0], file_name: "private/test.mp4" }] }), "");
});

test("a film source exports the observation with its own filename, time and version, and opens the same cue", async t => {
  const requests = serve(t, request => request.action === "list" ? { sources: [local] } : { source: local });
  await mount(t, <SourcesPanel projectId={projectId} sourceId={local.id} sourceRevision="2" onOpen={() => {}} />);
  await click("Export");
  const text = document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!.value;
  assert.ok(text.includes(first.rows[0].notes as string));
  assert.ok(text.includes("Practice \\[2\\].mp4"));
  assert.ok(text.includes("1:05 · Film note · version 2"));
  assert.doesNotMatch(text, /sourceRevision|project=|file:|blob:|1234567/);
  assert.equal(requests.length, 2);
  await click("Cancel");
  await click("Review in Scouting");
  const url = new URL(window.location.href);
  assert.equal(url.pathname, "/scout");
  assert.equal(url.searchParams.get("source"), local.id);
  assert.equal(url.searchParams.get("sourceRevision"), "2");
  assert.equal(url.searchParams.get("files"), "1");
});

test("Scouting opens the exact historical observation, seeks only after file choice and keeps other clips in sequence", async t => {
  const prior = { ...local, revision: 1, rows: [{ ...local.rows[0], notes: "Original tag" }] };
  const newer = localMark("d", "00:12", "Newer clip");
  const requests = serve(t, request => request.action === "list" ? { sources: [newer, local] } :
    { source: request.id === newer.id ? newer : request.revision === 1 ? prior : local });
  const selection: (ViewContext | undefined)[] = [];
  const view = (version: string) => <SelectionContext.Provider value={value => selection.push(value)}>
    <FilmRoom projectId={projectId} sourceId={local.id} sourceRevision={version} />
  </SelectionContext.Provider>;
  const root = await mount(t, view("1"));
  assert.ok(requests.some(r => r.id === local.id && r.revision === 1));
  assert.equal(document.querySelector("video"), null);
  assert.equal(document.activeElement?.id, "clip-" + local.id);
  assert.equal(selection.at(-1)?.entities.revision, 1);
  assert.match(document.body.textContent ?? "", /Original tag/);
  assert.doesNotMatch(document.body.textContent ?? "", /Edit notes/);
  await click("Open local video");
  const { media, url } = await attachVideo();
  assert.equal(media.currentTime, 65);
  assert.match(document.querySelector('[aria-label="Clip review"]')?.textContent ?? "", /Original tag/);
  assert.match(document.querySelector('[aria-label="Clip review"]')?.textContent ?? "", /v1 of 2/);
  await click("Download subtitles");
  const preview = document.querySelector('[role="dialog"]')!;
  assert.match(preview.textContent!, /v1 of 2/);
  assert.match(preview.textContent!, /1 of 2 included/);
  assert.doesNotMatch(preview.textContent!, /Original tag/);
  await click("Cancel");
  await click("Previous clip");
  assert.equal(media.currentTime, 12);
  await click("Next clip");
  await click("View version 2");
  assert.equal(new URL(window.location.href).searchParams.get("sourceRevision"), "2");
  await act(async () => root.render(view("2")));
  assert.equal(resolveObjectURL(url), undefined);
  assert.match(document.body.textContent ?? "", /Edit notes/);
  assert.doesNotMatch(document.body.textContent ?? "", /Original tag/);
});

test("an unavailable pinned clip never redirects the scout to a different possession", async t => {
  const requests = serve(t, request => request.action === "list" ? { sources: [next, local] } : { source: next });
  const view = (revision: string) => <FilmRoom projectId={projectId} sourceId={local.id} sourceRevision={revision} />;
  const root = await mount(t, view("3"));
  for (const version of ["3", "01", "0", "1.0", "1e0"]) {
    await act(async () => root.render(view(version)));
    assert.ok(document.querySelector('[role="alert"]'));
    assert.equal(document.querySelectorAll("li").length, 0);
  }
  assert.ok(requests.every(r => r.action === "list"));
  await act(async () => root.render(view("1")));
  assert.ok(document.querySelector('[role="alert"]'));
  assert.doesNotMatch(document.body.textContent ?? "", /Corner switch/);
  await click("All film notes");
  assert.equal(new URL(window.location.href).searchParams.get("source"), null);
});

test("an unconfirmed creation keeps the selection and warns against a duplicate notebook", async t => {
  const requests = serve(t, (request, url) => {
    if (url.endsWith("/api/objects")) return new Response(null, { status: 503 });
    return request.action === "list" ? { sources: [local] } : { source: local };
  });
  await mount(t, <FilmRoom projectId={projectId} />);
  await click("Save to notebook");
  await click("Create notebook");
  assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /Check Notebooks before trying again/);
  assert.equal(document.querySelectorAll('[role="dialog"] input:checked').length, 1);
  assert.equal(requests.filter(request => request.payload).length, 1);
  assert.equal(window.location.pathname, "/scout");
});

test("adding clips filters projects, skips exact revisions and preserves a newer notebook after a conflict", async t => {
  const dates = { created_at: first.created_at, updated_at: first.updated_at };
  const project = { ...dates, id: projectId, name: "Team", member_thread_ids: [], member_object_ids: ["staff"] };
  const other = { ...project, id: "d".repeat(32), member_object_ids: ["private"] };
  const summary = { ...dates, object_id: "staff", kind: "notebook", title: "Scouting report", archived: false };
  const previous = scoutingCells([filmClip(next), filmClip({ ...local, revision: 1 })], new Date());
  const updated = [...previous, { id: "coach", kind: "markdown", source: "The coach’s edit" }];
  const writes: Record<string, unknown>[] = [];
  let lists = 0;
  serve(t, (request, url) => {
    if (url.includes("/api/objects?")) {
      if (!lists++) return new Response(null, { status: 503 });
      return { objects: [summary, { ...summary, object_id: "private", title: "Other project" }] };
    }
    if (url.endsWith("/regrant")) return { object_id: "staff", owner_token: "test-owner" };
    if (url.endsWith("/objects/staff")) {
      if (request.payload) {
        writes.push(request);
        if (writes.length === 1) return new Response(null, { status: 409 });
        return { ...summary, revision: 3, title: request.title, payload: request.payload };
      }
      return { ...summary, revision: writes.length + 1, title: writes.length ? "Edited report" : summary.title,
        payload: { cells: writes.length ? updated : previous } };
    }
    return request.action === "list" ? { sources: [local, next] } : { source: request.id === local.id ? local : next };
  });
  await mount(t, <FilmRoom projectId={projectId} projects={[project, other]} />);
  await click("Save to notebook");
  assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /load this project/);
  await click("Retry");
  await click("New notebook");
  const choices = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')];
  assert.deepEqual(choices.map(node => node.textContent), ["New notebook", "Scouting report"]);
  await act(async () => choices[1].click());
  assert.equal(document.querySelectorAll('[role="dialog"] input:checked').length, 1);
  assert.match(document.body.textContent ?? "", /Already included/);
  await click("Add to notebook");
  assert.equal(writes[0]?.expected_revision, 1);
  assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /notebook changed/);
  assert.match(document.querySelector('[role="dialog"]')?.textContent ?? "", /Already included/);
  await click("Reload notebook");
  assert.equal(writes.length, 1);
  assert.match(document.querySelector('[role="dialog"]')?.textContent ?? "", /Edited report/);
  await click("Add to notebook");
  assert.equal(writes[1]?.expected_revision, 2);
  assert.equal(writes[1]?.title, "Edited report");
  const { cells } = writes[1].payload as { cells: { source: string }[] };
  assert.deepEqual(cells.slice(0, -1), updated);
  assert.ok(cells.at(-1)?.source.includes(sourcePath(local)));
  assert.equal(new URL(window.location.href).searchParams.get("nb"), "staff");
});
