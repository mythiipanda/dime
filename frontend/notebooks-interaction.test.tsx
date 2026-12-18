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
      records.set(id, { object_id: id, kind: body.kind, title: body.title, payload: body.payload, schema_version: 1, created_at: now(), updated_at: now(), archived: false, read_token: `read-${id}` });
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
        Object.assign(record, body, { updated_at: now() });
        return Response.json({ ok: true });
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
  return () => { globalThis.fetch = previous; };
}

async function mount() {
  const dom = testDom;
  dom.window.document.body.innerHTML = "<div id='root'></div>";
  dom.window.localStorage.clear();
  Object.assign(globalThis, { localStorage: dom.window.localStorage, IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(dom.window.HTMLElement.prototype, { scrollIntoView() {} });
  const restoreFetch = installObjectFetch();
  const { NotebooksPanel } = await import("./components/NotebooksPanel");
  function Harness() { const [id, setId] = useState<string | null>(null); return <NotebooksPanel notebookId={id} onOpen={setId} />; }
  const root = createRoot(dom.window.document.getElementById("root")!);
  await act(async () => { root.render(<Harness />); await new Promise(resolve => setTimeout(resolve, 40)); });
  return {
    host: dom.window.document.getElementById("root")!,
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
  assert.equal(mounted.host.querySelectorAll("section[id^='nbcell-']").length, sectionsBefore, "Ctrl+Enter must not add or advance to another cell");
  await mounted.cleanup();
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
    const menuTrigger = mounted.host.querySelector("button[aria-label='Cell 1 · SQL actions']")!;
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
