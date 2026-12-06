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
    if (path === "/api/fork" && method === "POST") {
      const source = records.get(String(body.object_id));
      const id = `obj-${records.size + 1}`;
      records.set(id, { ...source, object_id: id, title: `${source?.title} copy`, created_at: now(), updated_at: now(), read_token: `read-${id}` });
      return Response.json({ object_id: id, owner_token: `owner-${id}`, read_token: `read-${id}`, forked_from: body.object_id });
    }
    if (path.endsWith("/pin-share")) return Response.json({ ok: true });
    if (path === "/api/warehouse/tables") return Response.json({ ok: true, tables: [{ name: "gold_player_game", row_count: 1200, columns: [{ name: "player", type: "VARCHAR" }, { name: "pts", type: "DOUBLE" }] }] });
    if (path === "/api/sql/rerun") {
      if (String(body.sql).includes("SLOW")) await new Promise(resolve => setTimeout(resolve, 180));
      if (String(body.sql).includes("DELETE")) return Response.json({ ok: false, error: "write operations are not allowed", error_kind: "read_only" });
      if (String(body.sql).includes("FAIL")) return Response.json({ ok: false, error: "Parser Error: syntax error", error_kind: "validation", error_line: 1, error_column: 7 });
      const rows = Array.from({ length: 25 }, (_, i) => ({ player: `Player ${i + Number(body.offset ?? 0)}`, pts: i }));
      return Response.json({ ok: true, rows: { columns: ["player", "pts"], rows, ms: 12, capped: true, total_rows: 30, offset: Number(body.offset ?? 0), limit: Number(body.limit ?? 25), returned_rows: rows.length } });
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
const buttonByLabel = (host: ParentNode, label: string) => host.querySelector(`button[aria-label='${label}']`) ?? undefined;
async function click(element: Element | undefined, wait = 80) { assert.ok(element); await act(async () => { (element as HTMLElement).click(); await new Promise(resolve => setTimeout(resolve, wait)); }); }
async function type(element: Element, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set! as (this: Element, value: string) => void;
  await act(async () => { setter.call(element, value); element.dispatchEvent(new Event("input", { bubbles: true })); await new Promise(resolve => setTimeout(resolve, 30)); });
}
async function press(element: Element, key: string, init: KeyboardEventInit = {}) {
  const view = element.ownerDocument.defaultView;
  assert.ok(view);
  await act(async () => { element.dispatchEvent(new view.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })); await new Promise(resolve => setTimeout(resolve, 40)); });
}

test("notebooks create, edit, run SQL, page results and persist through object storage", async () => {
  requests.length = 0;
  const mounted = await mount();
  assert.match(mounted.host.textContent ?? "", /No notebooks yet/);
  await click(button(mounted.host, "New notebook") ?? button(mounted.host, "Create notebook"), 160);
  await click(button(mounted.host, "SQL cell"), 80);
  const editor = mounted.host.querySelector("textarea[aria-label='SQL cell source']");
  assert.ok(editor);
  await type(editor, "select player, pts from gold_player_game order by pts desc");
  await click(buttonByLabel(mounted.host, "Run cell (Ctrl+Enter)"), 180);
  assert.match(mounted.host.textContent ?? "", /Showing rows 1 to 25 of 30/);
  assert.match(mounted.host.textContent ?? "", /Player 0/);
  assert.ok(requests.some(request => request.path === "/api/sql/rerun" && request.body.offset === 0 && request.body.limit === 25));
  await click(mounted.host.querySelector("button[aria-label='Next result page']") ?? undefined, 180);
  assert.ok(requests.some(request => request.path === "/api/sql/rerun" && request.body.offset === 25));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 600)); });
  assert.ok(requests.some(request => request.method === "PATCH" && Array.isArray((request.body.payload as { cells?: unknown[] })?.cells)));
  await mounted.cleanup();
});

test("SQL errors are typed and read-only mutations stay visible", async () => {
  requests.length = 0;
  const mounted = await mount();
  await click(button(mounted.host, "New notebook") ?? button(mounted.host, "Create notebook"), 160);
  await click(button(mounted.host, "SQL cell"), 80);
  const editor = mounted.host.querySelector("textarea[aria-label='SQL cell source']");
  assert.ok(editor);
  await type(editor, "DELETE FROM gold_player_game");
  await click(buttonByLabel(mounted.host, "Run cell (Ctrl+Enter)"), 180);
  assert.match(mounted.host.textContent ?? "", /Only read-only SQL can run/);
  assert.match(mounted.host.textContent ?? "", /write operations are not allowed/);
  await type(editor, "select FAIL");
  await click(buttonByLabel(mounted.host, "Run cell (Ctrl+Enter)"), 180);
  assert.match(mounted.host.textContent ?? "", /Line 1, column 7/);
  await mounted.cleanup();
});

test("SQL editor keeps completion caret, passive overlay and Ctrl+Enter run", async () => {
  requests.length = 0;
  const mounted = await mount();
  await click(button(mounted.host, "New notebook") ?? button(mounted.host, "Create notebook"), 160);
  await click(button(mounted.host, "SQL cell"), 80);
  const editor = mounted.host.querySelector("textarea[aria-label='SQL cell source']");
  assert.ok(editor instanceof testDom.window.HTMLTextAreaElement);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 220)); });
  assert.ok(mounted.host.querySelector(".nb-sql-highlight pre"));
  assert.equal(mounted.host.querySelector(".nb-sql-highlight pre")?.hasAttribute("tabindex"), false);
  assert.match(mounted.host.querySelector(".nb-sql-highlight")?.className ?? "", /pointer-events-none/);
  assert.match(editor.className, /text-transparent/);
  await type(editor, "gold");
  assert.ok(mounted.host.querySelector("[role='option']"));
  await press(editor, "Enter");
  assert.equal((editor as HTMLTextAreaElement).value, "gold_player_game");
  assert.equal((editor as HTMLTextAreaElement).selectionStart, "gold_player_game".length);
  await type(editor, "select player from gold_player_game");
  await press(editor, "Enter", { ctrlKey: true });
  assert.ok(requests.some(request => request.path === "/api/sql/rerun" && request.body.offset === 0));
  await mounted.cleanup();
});

test("running SQL cells expose cancel and dim the editor shell", async () => {
  requests.length = 0;
  const mounted = await mount();
  await click(button(mounted.host, "New notebook") ?? button(mounted.host, "Create notebook"), 160);
  await click(button(mounted.host, "SQL cell"), 80);
  const editor = mounted.host.querySelector("textarea[aria-label='SQL cell source']");
  assert.ok(editor);
  await type(editor, "select player from gold_player_game SLOW");
  await click(buttonByLabel(mounted.host, "Run cell (Ctrl+Enter)"), 20);
  assert.ok(buttonByLabel(mounted.host, "Cancel query"));
  assert.equal((editor as HTMLTextAreaElement).disabled, true);
  assert.match(mounted.host.querySelector(".nb-sql-shell")?.className ?? "", /opacity-70/);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 240)); });
  await mounted.cleanup();
});
