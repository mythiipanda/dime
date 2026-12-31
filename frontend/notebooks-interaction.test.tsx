import { notebookDrafts } from "./lib/notebook-drafts";
import { testDom } from "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";

const requests: { path: string; method: string; body: Record<string, unknown> }[] = [];
const now = () => new Date().toISOString();

function installObjectFetch() {
  const records = new Map<string, Record<string, unknown>>();
  const previous = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname;
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    requests.push({ path, method, body });
    if (path === "/api/objects" && method === "POST") {
      const id = `obj-${records.size + 1}`;
      records.set(id, { object_id: id, kind: body.kind, title: body.title, payload: body.payload, schema_version: 1, revision: 1, created_at: now(), updated_at: now(), archived: false, read_token: `read-${id}` });
      return Response.json({ object_id: id, read_token: `read-${id}`, owner_token: `owner-${id}` });
    }
    if (path === "/api/objects" && method === "GET") {
      const objects = [...records.values()].filter(record => record.kind === url.searchParams.get("kind") && !record.archived).map(({ payload, ...record }) => record);
      return Response.json({ objects });
    }
    const objectMatch = path.match(/^\/api\/objects\/([^/]+)$/);
    if (objectMatch) {
      const record = records.get(objectMatch[1]);
      if (!record) return Response.json({ detail: "missing" }, { status: 404 });
      if (method === "PATCH") {
        if (body.expected_revision !== undefined && body.expected_revision !== record.revision)
          return Response.json({ revision: record.revision }, { status: 409 });
        Object.assign(record, body, { updated_at: now(), revision: Number(record.revision) + 1 });
        return Response.json(record);
      }
      return Response.json(record);
    }
    if (path.endsWith("/pin-share")) return Response.json({ ok: true });
    if (path === "/api/warehouse/tables") return Response.json({ ok: true, tables: [{ name: "gold_player_game", row_count: 1200, columns: [{ name: "player", type: "VARCHAR" }, { name: "pts", type: "DOUBLE" }] }] });
    if (path === "/api/sql/rerun") {
      if (String(body.sql).includes("SLOW")) await new Promise(resolve => setTimeout(resolve, 400));
      const rows = Array.from({ length: 25 }, (_, i) => ({ player: `Player ${i + Number(body.offset ?? 0)}`, pts: i }));
      return Response.json({ ok: true, rows: { columns: ["player", "pts"], rows, ms: 12, capped: true, total_rows: 30, offset: Number(body.offset ?? 0), limit: Number(body.limit ?? 25), returned_rows: rows.length } });
    }
    if (path === "/api/v2/chat/stream") {
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(`event: final_answer\ndata: ${JSON.stringify({ text: "A confident fictional answer." })}\n\n`));
          controller.enqueue(encoder.encode(`event: graph_end\ndata: {}\n\n`));
          controller.close();
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    return Response.json({ ok: true });
  };
  return { records, restoreFetch: () => { globalThis.fetch = previous; } };
}

async function mount() {
  const dom = testDom;
  dom.window.document.body.innerHTML = "<div id='root'></div>";
  dom.window.localStorage.clear();
  dom.window.sessionStorage.clear();
  Object.assign(globalThis, { localStorage: dom.window.localStorage, IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(dom.window.HTMLElement.prototype, { scrollIntoView() {} });
  const { records, restoreFetch } = installObjectFetch();
  const { NotebooksPanel } = await import("./components/NotebooksPanel");
  function Harness() { const [id, setId] = useState<string | null>(null); return <NotebooksPanel notebookId={id} onOpen={setId} />; }
  const root = createRoot(dom.window.document.getElementById("root")!);
  await act(async () => { root.render(<Harness />); await new Promise(resolve => setTimeout(resolve, 40)); });
  return {
    host: dom.window.document.getElementById("root")!,
    records,
    cleanup: async () => { await act(async () => { root.unmount(); }); restoreFetch(); },
  };
}

const button = (host: ParentNode, text: string) => [...host.querySelectorAll("button")].find(candidate => candidate.textContent?.includes(text));
const activeElement = () => testDom.window.document.activeElement;
async function click(element: Element | undefined, wait = 80) { assert.ok(element); await act(async () => { (element as HTMLElement).click(); await new Promise(resolve => setTimeout(resolve, wait)); }); }
async function type(element: Element, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set! as (this: Element, value: string) => void;
  await act(async () => { setter.call(element, value); element.dispatchEvent(new Event("input", { bubbles: true })); await new Promise(resolve => setTimeout(resolve, 30)); });
}
async function press(element: Element, key: string, init: Record<string, unknown> = {}) {
  const view = element.ownerDocument.defaultView!;
  await act(async () => { element.dispatchEvent(new view.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })); await new Promise(resolve => setTimeout(resolve, 60)); });
}

function prepareClose() {
  const saves: Promise<boolean>[] = [];
  window.dispatchEvent(new CustomEvent("dime:prepare-close", {
    detail: { waitUntil: (save: Promise<boolean>) => saves.push(save) },
  }));
  return saves;
}

test("a second click while creating a notebook does not create another object", async () => {
  const mounted = await mount();
  let release!: () => void;
  const paused = new Promise<void>(resolve => { release = resolve; });
  try {
    const serve = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      if (new URL(String(input)).pathname === "/api/objects" && init?.method === "POST") await paused;
      return serve(input, init);
    };
    const create = button(mounted.host, "Create notebook")!;
    await click(create, 0);
    await click(create, 0);
    await act(async () => { release(); });
    assert.equal(mounted.records.size, 1);
    assert.ok(mounted.host.querySelector("[aria-label='Notebook title']"));
  } finally {
    release();
    await mounted.cleanup();
  }
});

test("adding a cell moves focus into the new cell editor", async () => {
  requests.length = 0;
  const mounted = await mount();
  await click(button(mounted.host, "Create notebook") ?? button(mounted.host, "New notebook"), 200);
  await click(button(mounted.host, "SQL cell"), 700);
  const sqlEditor = mounted.host.querySelector("textarea[aria-label='SQL cell source']");
  assert.ok(sqlEditor);
  assert.equal(activeElement(), sqlEditor, "empty-state SQL cell button should focus the new editor");
  await click(button(mounted.host, "Ask cell"), 700);
  const askEditor = [...mounted.host.querySelectorAll("textarea[aria-label='Question cell source']")].pop();
  assert.ok(askEditor);
  assert.equal(activeElement(), askEditor, "bottom-bar Ask cell button should focus the new editor");
  await click(button(mounted.host, "Note cell"), 700);
  const noteEditor = [...mounted.host.querySelectorAll("textarea[aria-label='Note cell source']")].pop();
  assert.ok(noteEditor);
  assert.equal(activeElement(), noteEditor, "bottom-bar Note cell button should focus the new editor");
  await mounted.cleanup();
});

test("editing an ask cell clears the stale answer and error output", async () => {
  requests.length = 0;
  const mounted = await mount();
  await click(button(mounted.host, "Create notebook") ?? button(mounted.host, "New notebook"), 200);
  await click(button(mounted.host, "Ask cell"), 300);
  const editor = mounted.host.querySelector("textarea[aria-label='Question cell source']")!;
  await type(editor, "Who leads the league in scoring?");
  await press(editor, "Enter", { ctrlKey: true });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
  assert.match(mounted.host.textContent ?? "", /A confident fictional answer/);
  const staleEditor = mounted.host.querySelector("textarea[aria-label='Question cell source']")!;
  await type(staleEditor, "Who leads the league in scoring this month?");
  assert.doesNotMatch(mounted.host.textContent ?? "", /A confident fictional answer/);
  await mounted.cleanup();
});

test("Ctrl+Enter runs an ask cell without advancing", async () => {
  requests.length = 0;
  const mounted = await mount();
  await click(button(mounted.host, "Create notebook") ?? button(mounted.host, "New notebook"), 200);
  await click(button(mounted.host, "Ask cell"), 300);
  const editor = mounted.host.querySelector("textarea[aria-label='Question cell source']")!;
  await type(editor, "How good is the Wolves defense?");
  const sectionsBefore = mounted.host.querySelectorAll("section[id^='nbcell-']").length;
  await press(editor, "Enter", { ctrlKey: true });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
  assert.match(mounted.host.textContent ?? "", /A confident fictional answer/);
  const turn = requests.find(request => request.path === "/api/v2/chat/stream")?.body;
  assert.equal(turn?.q, "How good is the Wolves defense?");
  assert.equal((turn?.context as { kind?: string }).kind, "notebook_cell");
  assert.equal(activeElement()?.getAttribute("aria-label"), "Run ask cell");
  assert.equal(mounted.host.querySelectorAll("section[id^='nbcell-']").length, sectionsBefore, "Ctrl+Enter must not add or advance to another cell");
  await mounted.cleanup();
});

test("an empty question describes its own error and keeps keyboard focus in the editor", async () => {
  const mounted = await mount();
  try {
    await click(button(mounted.host, "Create notebook"));
    await click(button(mounted.host, "Ask cell"));
    const editor = mounted.host.querySelector("[aria-label='Question cell source']")!;
    await press(editor, "Enter", { shiftKey: true });
    assert.equal(activeElement()?.getAttribute("aria-label"), "Question cell source");
    const error = document.getElementById(editor.getAttribute("aria-describedby")!);
    assert.match(error?.textContent ?? "", /Question required/);
    assert.equal(mounted.host.querySelectorAll("section[id^='nbcell-']").length, 1);
  } finally {
    await mounted.cleanup();
  }
});

test("deleting a running cell aborts its query and removes it cleanly", async () => {
  requests.length = 0;
  const mounted = await mount();
  await click(button(mounted.host, "Create notebook") ?? button(mounted.host, "New notebook"), 200);
  await click(button(mounted.host, "SQL cell"), 300);
  const editor = mounted.host.querySelector("textarea[aria-label='SQL cell source']")!;
  await type(editor, "select SLOW player from gold_player_game");
  await click(mounted.host.querySelector("button[aria-label='Run SQL cell']") ?? undefined, 60);
  assert.match(mounted.host.textContent ?? "", /Running/);
  const confirms: string[] = [];
  const previousConfirm = testDom.window.confirm;
  testDom.window.confirm = (message?: string) => { confirms.push(String(message)); return true; };
  try {
    const menuTrigger = mounted.host.querySelector("button[aria-label='SQL cell 1 actions']")!;
    await click(menuTrigger, 60);
    const deleteItem = [...testDom.window.document.querySelectorAll("[role='menuitem'],button")].find(candidate => candidate.textContent?.includes("Delete cell"));
    assert.ok(deleteItem, "delete menu item should exist");
    await click(deleteItem as Element, 300);
  } finally {
    testDom.window.confirm = previousConfirm;
  }
  assert.equal(mounted.host.querySelectorAll("section[id^='nbcell-']").length, 0, "the cell should be removed");
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 500)); });
  assert.doesNotMatch(mounted.host.textContent ?? "", /Showing rows/, "the aborted query must not resurrect output for a deleted cell");
  assert.equal(mounted.host.querySelectorAll("section[id^='nbcell-']").length, 0, "the deleted cell must not reappear when the query settles");
  await mounted.cleanup();
});

test("edits typed during a save advance only from the acknowledged revision", async () => {
  requests.length = 0;
  const mounted = await mount();
  let release!: () => void;
  const paused = new Promise<void>(resolve => { release = resolve; });
  try {
    await click(button(mounted.host, "Create notebook"));
    const title = mounted.host.querySelector<HTMLTextAreaElement>("[aria-label='Notebook title']")!;
    const serve = globalThis.fetch;
    let waiting = false;
    globalThis.fetch = async (input, init) => {
      if (init?.method === "PATCH") {
        waiting = true;
        await paused;
      }
      return serve(input, init);
    };
    await type(title, "First title");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 500)); });
    assert.ok(waiting);
    await type(title, "Second title");
    await act(async () => { release(); });
    assert.equal(title.value, "Second title");
    assert.equal(mounted.records.get("obj-1")?.title, "Second title");
    assert.deepEqual(requests.filter(item => item.method === "PATCH").map(item => item.body.expected_revision), [1, 2]);
    assert.equal(notebookDrafts().has("obj-1"), false);
  } finally {
    release();
    await mounted.cleanup();
  }
  assert.equal(requests.filter(item => item.method === "PATCH").length, 2, "cleanup should not save the same draft twice");
});

test("saving a copy after a failed write leaves the original untouched when the editor closes", async () => {
  const mounted = await mount();
  try {
    await click(button(mounted.host, "Create notebook"));
    const serve = globalThis.fetch;
    let writes = 0;
    globalThis.fetch = async (input, init) => {
      if (init?.method === "PATCH" && ++writes === 1) return new Response(null, { status: 503 });
      return serve(input, init);
    };
    await type(mounted.host.querySelector("[aria-label='Notebook title']")!, "Revised payroll");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 500)); });
    await click(button(mounted.host, "Save as copy"));
    assert.equal(mounted.records.get("obj-2")?.title, "Revised payroll (copy)");
    assert.equal(mounted.records.get("obj-1")?.title, "Untitled notebook");
    assert.equal(writes, 1);
    assert.equal(notebookDrafts().has("obj-1"), false);
  } finally {
    await mounted.cleanup();
  }
});

test("preparing to close saves a pending edit once and joins the same in-flight write", async () => {
  requests.length = 0;
  const mounted = await mount();
  try {
    await click(button(mounted.host, "Create notebook"));
    assert.equal(prepareClose().length, 0);
    await type(mounted.host.querySelector("[aria-label='Notebook title']")!, "Saved on quit");
    await act(async () => {
      const saves = [...prepareClose(), ...prepareClose()];
      assert.equal(saves.length, 2, "both requests must register synchronously");
      assert.deepEqual(await Promise.all(saves), [true, true]);
    });
    assert.equal(prepareClose().length, 0);
    assert.equal(mounted.records.get("obj-1")?.title, "Saved on quit");
  } finally {
    await mounted.cleanup();
  }
  assert.equal(requests.filter(item => item.method === "PATCH").length, 1);
});

test("preparing to close blocks on a rejected write and leaves retry to the analyst", async () => {
  const mounted = await mount();
  try {
    await click(button(mounted.host, "Create notebook"));
    const serve = globalThis.fetch;
    let writes = 0;
    globalThis.fetch = async (input, init) => {
      if (init?.method === "PATCH" && ++writes === 1) return new Response(null, { status: 503 });
      return serve(input, init);
    };
    await type(mounted.host.querySelector("[aria-label='Notebook title']")!, "Keep this draft");
    await act(async () => { assert.deepEqual(await Promise.all(prepareClose()), [false]); });
    await act(async () => { assert.deepEqual(await Promise.all(prepareClose()), [false]); });
    assert.equal(writes, 1);
    const retry = button(mounted.host, "Retry save")!;
    retry.focus();
    await click(retry);
    assert.equal(writes, 2);
    assert.equal(mounted.records.get("obj-1")?.title, "Keep this draft");
    assert.equal(activeElement()?.textContent, "Saved");
    assert.equal(prepareClose().length, 0);
  } finally {
    await mounted.cleanup();
  }
});

test("an oversized note survives a restart outside the editor and saves only after shortening", async () => {
  const mounted = await mount();
  try {
    await click(button(mounted.host, "Create notebook"));
    await click(button(mounted.host, "Note cell"));
    const note = () => mounted.host.querySelector<HTMLTextAreaElement>("[aria-label='Note cell source']")!;
    const source = "x".repeat(8000) + " closing argument";
    await type(note(), source);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 500)); });
    assert.equal(note().value.length, source.length);
    assert.equal(note().getAttribute("aria-invalid"), "true");
    assert.match(mounted.host.textContent!, /8,000 characters/);
    assert.deepEqual(mounted.records.get("obj-1")?.payload, { cells: [] });
    await click(button(mounted.host, "Back to notebooks"));
    testDom.window.sessionStorage.clear();
    assert.match(mounted.host.textContent!, /Unsaved draft/);
    await click(button(mounted.host, "Unsaved draft"));
    assert.equal(note().value.length, source.length);
    assert.ok(note().value.endsWith("closing argument"));
    await type(note(), "Shorter argument");
    assert.equal(note().closest("details")!.open, true, "shortening the draft must leave its editor open");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 500)); });
    const saved = mounted.records.get("obj-1")?.payload as { cells: { source: string }[] };
    assert.equal(saved.cells[0].source, "Shorter argument");
    await click(button(mounted.host, "Back to notebooks"));
    assert.doesNotMatch(mounted.host.textContent!, /Unsaved draft/);
    assert.equal(Object.values(testDom.window.localStorage).some(item => item.includes("closing argument")), false);
  } finally {
    await mounted.cleanup();
  }
});

test("a long film note can be kept in full without an extra edit or a duplicated paragraph", async () => {
  const mounted = await mount();
  try {
    await click(button(mounted.host, "Create notebook"));
    await click(button(mounted.host, "Note cell"));
    const first = "Review the screen.\n\n".repeat(385);
    const second = "Cover the corner. ".repeat(28);
    await type(mounted.host.querySelector("[aria-label='Note cell source']")!, first + second);
    await click(button(mounted.host, "Split into 2 notes"));
    await act(async () => { await Promise.all(prepareClose()); });
    const saved = mounted.records.get("obj-1")?.payload as { cells: { id: string; source: string }[] };
    assert.deepEqual(saved.cells.map(cell => cell.source), [first, second]);
    assert.notEqual(saved.cells[0].id, saved.cells[1].id);
    assert.equal(notebookDrafts().size, 0);
  } finally { await mounted.cleanup(); }
});

test("a recovered notebook draft never overwrites a newer version on open", async () => {
  const mounted = await mount();
  try {
    await click(button(mounted.host, "Create notebook"));
    const serve = globalThis.fetch;
    globalThis.fetch = async (url, init) => init?.method === "PATCH" ? new Response(null, { status: 503 }) : serve(url, init);
    await type(mounted.host.querySelector("[aria-label='Notebook title']")!, "Offline film review");
    await act(async () => { assert.deepEqual(await Promise.all(prepareClose()), [false]); });
    await click(button(mounted.host, "Back to notebooks"));
    globalThis.fetch = serve;
    testDom.window.sessionStorage.clear();
    const book = mounted.records.get("obj-1")!;
    Object.assign(book, { revision: 2, title: "Revised by agent" });
    const before = requests.length;
    await click(button(mounted.host, "Unsaved draft"));
    assert.equal(mounted.host.querySelector<HTMLTextAreaElement>('[aria-label="Notebook title"]')!.value, "Offline film review");
    assert.match(mounted.host.textContent!, /newer version/i);
    assert.ok(requests.slice(before).every(request => request.method !== "PATCH"));
    await click(button(mounted.host, "Save as copy"));
    assert.equal(book.title, "Revised by agent");
    assert.equal(mounted.records.get("obj-2")?.title, "Offline film review (copy)");
    assert.equal(Object.values(testDom.window.localStorage).some(item => item.includes("Offline film review")), false);
  } finally {
    await mounted.cleanup();
  }
});

test("an unsaved note stays reachable and prevents closing when device storage is full", async () => {
  const mounted = await mount();
  const store = testDom.window.Storage.prototype;
  const write = store.setItem;
  try {
    await click(button(mounted.host, "Create notebook"));
    await click(button(mounted.host, "Note cell"));
    const note = () => mounted.host.querySelector<HTMLTextAreaElement>("[aria-label='Note cell source']")!;
    store.setItem = function (key, value) {
      if (key.startsWith("dime.notebook-draft:")) throw new DOMException("Full", "QuotaExceededError");
      write.call(this, key, value);
    };
    await type(note(), "x".repeat(8111));
    assert.match(mounted.host.textContent!, /storage is full/);
    await click(button(mounted.host, "Back to notebooks"));
    assert.deepEqual(await Promise.all(prepareClose()), [false]);
    await click(button(mounted.host, "Unsaved draft"));
    assert.equal(note().value.length, 8111);
    store.setItem = write;
    await type(note(), "Saved after freeing space");
    await act(async () => { assert.deepEqual(await Promise.all(prepareClose()), [true]); });
    assert.equal(prepareClose().length, 0);
    assert.equal(notebookDrafts().size, 0);
  } finally {
    store.setItem = write;
    await mounted.cleanup();
  }
});

test("an agent run refreshes clean work, while a stale draft stays available to save as a copy", async () => {
  requests.length = 0;
  const mounted = await mount();
  try {
    await click(button(mounted.host, "Create notebook"));
    const title = mounted.host.querySelector<HTMLTextAreaElement>("[aria-label='Notebook title']")!;
    const record = mounted.records.get("obj-1")!;
    Object.assign(record, { title: "Agent change", revision: 2 });
    await act(async () => { window.dispatchEvent(new Event("dime:work-changed")); });
    assert.equal(title.value, "Agent change");
    await type(title, "My draft");
    Object.assign(record, { title: "Newer change", revision: 3 });
    await act(async () => {
      window.dispatchEvent(new Event("dime:work-changed"));
      await new Promise(resolve => setTimeout(resolve, 500));
    });
    assert.equal(title.value, "My draft");
    assert.match(mounted.host.textContent ?? "", /A newer version was saved/);
    await act(async () => { assert.deepEqual(await Promise.all(prepareClose()), [false]); });
    await type(title, "My final draft");
    await click(button(mounted.host, "Save as copy"));
    assert.equal(mounted.records.get("obj-2")?.title, "My final draft (copy)");
    assert.equal(record.title, "Newer change");
    assert.equal(requests.filter(item => item.method === "PATCH").length, 1);
    assert.equal(notebookDrafts().has("obj-1"), false);
  } finally {
    await mounted.cleanup();
  }
});

test("history previews an attributed snapshot and restores from the displayed revision", async () => {
  const mounted = await mount();
  try {
    await click(button(mounted.host, "Create notebook"));
    const record = mounted.records.get("obj-1")!;
    const current = { object_id: record.object_id, title: record.title, revision: 1, seq: 3, actor: "user", trigger: "edit", captured_at: now() };
    const earlier = { ...current, title: "Earlier plan", revision: null, seq: 2, actor: "agent", trigger: "edit" };
    const payload = { cells: [{ id: "note", kind: "markdown", source: "Earlier reasoning" }] };
    const serve = globalThis.fetch;
    const restores: unknown[] = [];
    globalThis.fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith("/versions")) return Response.json({ revision: 1, versions: [current, earlier] });
      if (path.endsWith("/versions/2")) return Response.json({ ...earlier, payload });
      if (path.endsWith("/versions/2/restore")) {
        restores.push(JSON.parse(String(init?.body)));
        Object.assign(record, { revision: 2, title: earlier.title, payload });
        return Response.json(record);
      }
      return serve(input, init);
    };
    await click(button(mounted.host, "History"));
    const dialog = testDom.window.document.querySelector("[role='dialog']")!;
    assert.match(dialog.textContent ?? "", /Dime/);
    await click(button(dialog, "Version 2"));
    assert.match(dialog.textContent ?? "", /Earlier reasoning/);
    assert.equal(restores.length, 0);
    await click(button(dialog, "Restore this version"));
    assert.deepEqual(restores, [{ expected_revision: 1 }]);
    assert.equal(mounted.host.querySelector<HTMLTextAreaElement>("[aria-label='Notebook title']")?.value, "Earlier plan");
    assert.match(mounted.host.textContent ?? "", /Earlier reasoning/);
  } finally {
    await mounted.cleanup();
  }
});
