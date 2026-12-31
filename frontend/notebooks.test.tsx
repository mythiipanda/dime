import { testDom } from "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import type { NotebookCell } from "./lib/notebooks";

const requests: { path: string; method: string; body: Record<string, unknown> }[] = [];
const now = () => new Date().toISOString();

function installObjectFetch(initialCells?: NotebookCell[]) {
  const records = new Map<string, Record<string, unknown>>();
  const previous = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname;
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    requests.push({ path, method, body });
    if (path === "/api/integrations") return Response.json({ sources: [{
      id: "f".repeat(32), project_id: "home", title: "Boston contracts", revision: 3,
      columns: ["Player", "Cap hit"], row_count: 8,
    }] });
    if (path === "/api/objects" && method === "POST") {
      const id = `obj-${records.size + 1}`;
      const payload = initialCells ? { cells: initialCells } : body.payload;
      records.set(id, { object_id: id, kind: body.kind, title: body.title, payload, schema_version: 1, created_at: now(), updated_at: now(), archived: false, read_token: `read-${id}` });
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
      const offset = Number(body.offset ?? 0);
      const size = body.sql === "SELECT notes FROM clips" ? (offset ? 6 : 12) : 25;
      const rows = Array.from({ length: Math.min(size, 30 - offset) }, (_, i) => ({ player: `Player ${i + offset}`, pts: i }));
      return Response.json({ ok: true, rows: { columns: ["player", "pts"], rows, ms: 12, capped: true, total_rows: 30, offset: Number(body.offset ?? 0), limit: Number(body.limit ?? 25), returned_rows: rows.length } });
    }
    return Response.json({ ok: true });
  };
  return () => { globalThis.fetch = previous; };
}

async function mount(importsOnly = false, initialCells?: NotebookCell[], projectId?: string) {
  const dom = testDom;
  dom.window.document.body.innerHTML = "<div id='root'></div>";
  dom.window.localStorage.clear();
  dom.window.sessionStorage.clear();
  Object.assign(globalThis, { localStorage: dom.window.localStorage, IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(dom.window.HTMLElement.prototype, { scrollIntoView() {} });
  const restoreFetch = installObjectFetch(initialCells);
  const { NotebooksPanel } = await import("./components/NotebooksPanel");
  function Harness() {
    const [id, setId] = useState<string | null>(null);
    const [dashboard, setDashboard] = useState(false);
    return <NotebooksPanel notebookId={id} onOpen={setId} importsOnly={importsOnly} projectId={projectId}
      dashboard={dashboard} onSwitch={() => setDashboard(value => !value)} />;
  }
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

test("named numeric results keep units, source version, CSV and editable SQL without a one-cell table", async () => {
  const id = "c".repeat(32);
  const table = `src_${id}_v2`;
  const origins = [{ id, table, project_id: "home", title: "Boston contracts", revision: 2, row_count: 14, updated_at: now() }];
  const mounted = await mount(true, [{
    id: "pay", kind: "sql", source: `SELECT SUM(salary) / 1000000 AS "USD millions" FROM ${table}`,
    dashboard: { title: "Payroll before team options", display: "metric" }, ran_at: now(),
    result: { columns: ["USD millions"], rows: [[190.9]], sources: origins, ms: 8 },
  }, {
    id: "zero", kind: "sql", source: "SELECT 0 AS players", result: { columns: ["players"], rows: [[0]] },
  }]);
  try {
    await click(button(mounted.host, "New notebook") ?? button(mounted.host, "Create notebook"), 160);
    const first = mounted.host.querySelector("#nbcell-pay")!;
    assert.equal(first.querySelector("h2")?.textContent, "Payroll before team options");
    assert.equal(first.querySelector(".notebook-cell-metric")?.textContent, "$190.90M");
    assert.equal(first.querySelector("table"), null);
    assert.ok(first.querySelector('button[aria-label="Download SQL result as CSV"]'));
    const details = first.querySelector("details")!;
    assert.ok(!details.open);
    assert.match(details.querySelector("summary")!.textContent!, /Boston contracts · v2/);
    assert.match(details.textContent!, /8 ms/);
    assert.equal(mounted.host.querySelector("#nbcell-zero strong")?.textContent, "0");
    assert.match(mounted.host.querySelector("#nbcell-zero .notebook-cell-metric")!.textContent!, /players/);
    await click(details.querySelector("summary")!);
    const sql = details.querySelector("textarea")!;
    sql.focus();
    await type(sql, "SELECT 1");
    assert.equal(testDom.window.document.activeElement, sql);
    assert.ok(details.open);
    assert.equal(first.querySelector(".notebook-cell-metric"), null);
  } finally {
    await mounted.cleanup();
  }
});

test("paged results, nulls and multi-column results preserve the table and CSV controls", async () => {
  const mounted = await mount(true, [
    { id: "page", kind: "sql", source: "SELECT salary", result: { columns: ["Salary"], rows: [[120]], offset: 25, total_rows: 26 } },
    { id: "null", kind: "sql", source: "SELECT NULL", result: { columns: ["Missing"], rows: [[null]] } },
    { id: "row", kind: "sql", source: "SELECT 1, 2", result: { columns: ["Player", "Salary"], rows: [["Wing", 120]] } },
  ]);
  try {
    await click(button(mounted.host, "New notebook") ?? button(mounted.host, "Create notebook"), 160);
    assert.equal(mounted.host.querySelectorAll(".notebook-cell-metric").length, 0);
    assert.equal(mounted.host.querySelectorAll("table").length, 3);
    assert.equal(mounted.host.querySelectorAll('button[aria-label="Download SQL result as CSV"]').length, 3);
    assert.match(mounted.host.textContent!, /Showing row 26 of 26/);
    assert.equal(mounted.host.querySelector<HTMLButtonElement>('[aria-label="Previous result page"]')?.disabled, false);
    assert.equal(mounted.host.querySelector<HTMLButtonElement>('[aria-label="Next result page"]')?.disabled, true);
  } finally {
    await mounted.cleanup();
  }
});

test("notebooks create, edit, run SQL, page results and persist through object storage", async () => {
  requests.length = 0;
  const mounted = await mount();
  assert.match(mounted.host.textContent ?? "", /No notebooks yet/);
  await click(button(mounted.host, "New notebook") ?? button(mounted.host, "Create notebook"), 160);
  await click(button(mounted.host, "SQL cell"), 80);
  const editor = mounted.host.querySelector("textarea[aria-label='SQL cell source']");
  assert.ok(editor);
  await type(editor, "select player, pts from gold_player_game order by pts desc");
  await click(buttonByLabel(mounted.host, "Run SQL cell"), 180);
  assert.match(mounted.host.textContent ?? "", /Showing rows 1 to 25 of 30/);
  assert.match(mounted.host.textContent ?? "", /Player 0/);
  assert.ok(requests.some(request => request.path === "/api/sql/rerun" && request.body.offset === 0 && request.body.limit === 25));
  await click(mounted.host.querySelector("button[aria-label='Next result page']") ?? undefined, 180);
  assert.ok(requests.some(request => request.path === "/api/sql/rerun" && request.body.offset === 25));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 600)); });
  assert.ok(requests.some(request => request.method === "PATCH" && Array.isArray((request.body.payload as { cells?: unknown[] })?.cells)));
  await mounted.cleanup();
});

test("variable-length result pages visit every row and go back to the correct start", async () => {
  const mounted = await mount(true, [{ id: "clips", kind: "sql", source: "SELECT notes FROM clips",
    result: { columns: ["notes"], rows: Array.from({ length: 12 }, (_, i) => [i]), offset: 0, total_rows: 30, bytes_capped: true } }]);
  try {
    await click(button(mounted.host, "New notebook") ?? button(mounted.host, "Create notebook"), 160);
    requests.length = 0;
    for (const direction of ["Next", "Next", "Next", "Previous", "Previous", "Previous"]) {
      await click(buttonByLabel(mounted.host, direction + " result page"), 100);
    }
    assert.deepEqual(requests.filter(request => request.path === "/api/sql/rerun").map(request => request.body.offset), [12, 18, 24, 18, 12, 0]);
    assert.match(mounted.host.textContent ?? "", /Showing rows 1 to 12 of 30/);
  } finally {
    await mounted.cleanup();
  }
});

test("SQL errors are typed and read-only mutations stay visible", async () => {
  requests.length = 0;
  const mounted = await mount();
  await click(button(mounted.host, "New notebook") ?? button(mounted.host, "Create notebook"), 160);
  await click(button(mounted.host, "SQL cell"), 80);
  const editor = mounted.host.querySelector("textarea[aria-label='SQL cell source']");
  assert.ok(editor);
  await type(editor, "DELETE FROM gold_player_game");
  await click(buttonByLabel(mounted.host, "Run SQL cell"), 180);
  assert.match(mounted.host.textContent ?? "", /Only read-only SQL can run/);
  assert.match(mounted.host.textContent ?? "", /write operations are not allowed/);
  await type(editor, "select FAIL");
  await click(buttonByLabel(mounted.host, "Run SQL cell"), 180);
  assert.match(mounted.host.textContent ?? "", /Line 1, column 7/);
  await mounted.cleanup();
});

test("imports-only SQL completion navigates metadata locally and pins or follows an imported table", async () => {
  requests.length = 0;
  const mounted = await mount(true);
  try {
    await click(button(mounted.host, "New notebook") ?? button(mounted.host, "Create notebook"), 160);
    await click(button(mounted.host, "SQL cell"), 80);
    const editor = mounted.host.querySelector<HTMLTextAreaElement>("textarea[aria-label='SQL cell source']")!;
    const table = "src_" + "f".repeat(32);
    await type(editor, "SELECT * FROM Boston con");
    const options = mounted.host.querySelectorAll('[role="option"]');
    assert.equal(options.length, 2);
    assert.match(options[0].textContent!, /Boston contracts.*Latest/);
    assert.match(options[1].textContent!, /Pinned v3/);
    assert.equal(editor.getAttribute("aria-activedescendant"), options[0].id);
    await press(editor, "ArrowDown");
    assert.equal(editor.getAttribute("aria-activedescendant"), options[1].id);
    await press(editor, "Enter");
    assert.equal(editor.value, "SELECT * FROM " + table + "_v3");
    assert.equal(editor.selectionStart, editor.value.length);
    await type(editor, "SELECT * FROM Bos");
    await press(editor, "Tab");
    assert.equal(editor.value, "SELECT * FROM " + table);
    await type(editor, "SELECT " + table + ".Ca");
    await press(editor, "Enter");
    assert.equal(editor.value, "SELECT " + table + '."Cap hit"');
    assert.deepEqual(requests.filter(r => r.path === "/api/integrations").map(r => r.body), [{ action: "list" }]);
    assert.ok(!requests.some(r => ["/api/warehouse/tables", "/api/sql/rerun", "/api/v2/chat/stream"].includes(r.path)));
  } finally {
    await mounted.cleanup();
  }
});

test("a project source starts an editable, versioned query without running SQL or contacting a model", async () => {
  requests.length = 0;
  const mounted = await mount(true, [], "home");
  try {
    await click(button(mounted.host, "Create notebook"));
    assert.match(mounted.host.textContent!, /Boston contracts/);
    assert.match(mounted.host.textContent!, /Version 3 · 8 rows/);
    assert.match(mounted.host.textContent!, /Player, Cap hit/);
    await click(button(mounted.host, "Add query"));
    const editor = mounted.host.querySelector<HTMLTextAreaElement>("[aria-label='SQL cell source']")!;
    assert.equal(testDom.window.document.activeElement, editor);
    assert.equal(editor.value, "SELECT *\nFROM src_" + "f".repeat(32) + "_v3");
    assert.match(mounted.host.textContent!, /Boston contracts · Pinned v3/);
    assert.equal(requests.filter(r => r.path === "/api/integrations").length, 1);
    assert.ok(!requests.some(r => ["/api/sql/rerun", "/api/v2/chat/stream", "/api/warehouse/tables"].includes(r.path)));
    await press(editor, "Enter", { ctrlKey: true });
    assert.equal(requests.find(r => r.path === "/api/sql/rerun")?.body.sql, editor.value);
    assert.equal(testDom.window.document.activeElement, buttonByLabel(mounted.host, "Run SQL cell"));
  } finally {
    await mounted.cleanup();
  }
});

test("the SQL download keeps table sort and raw precision and protects spreadsheet text", async t => {
  const mounted = await mount(true, [
    { id: "salary", kind: "sql", source: "SELECT * FROM contracts", result: {
      columns: ["@Player", "Salary"],
      rows: [[" @reserve", -11.24567], ["=starter", 2001000.1155], ['Name, "quoted"', null]],
    } },
  ]);
  let csv: Blob | undefined;
  t.mock.method(URL, "createObjectURL", (blob: Blob) => { csv = blob; return "blob:csv"; });
  t.mock.method(testDom.window.HTMLAnchorElement.prototype, "click", () => {});
  try {
    await click(button(mounted.host, "Create notebook"));
    const region = mounted.host.querySelector<HTMLElement>(".artifact-table-region")!;
    region.scrollTo = () => {};
    await click(button(region, "Salary"));
    assert.equal(mounted.host.querySelectorAll(".notebook-cell-table [aria-label$='as CSV']").length, 0);
    await click(buttonByLabel(mounted.host, "Download SQL result as CSV"));
    assert.equal(await csv?.text(), ['"\'@Player","Salary"', '"\'=starter","2001000.1155"', '"\' @reserve","-11.24567"', '"Name, ""quoted""",""'].join("\r\n"));
  } finally {
    await mounted.cleanup();
  }
});

test("a blank notebook only suggests sources from its project", async () => {
  const mounted = await mount(true, [], "away");
  try {
    await click(button(mounted.host, "Create notebook"));
    assert.doesNotMatch(mounted.host.textContent!, /Boston contracts/);
    assert.ok(button(mounted.host, "Open Sources"));
    assert.ok(button(mounted.host, "SQL cell"));
  } finally {
    await mounted.cleanup();
  }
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
  await click(buttonByLabel(mounted.host, "Run SQL cell"), 20);
  assert.ok(buttonByLabel(mounted.host, "Cancel query"));
  assert.equal((editor as HTMLTextAreaElement).disabled, true);
  assert.match(mounted.host.querySelector(".nb-sql-shell")?.className ?? "", /opacity-70/);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 240)); });
  await mounted.cleanup();
});

test("notebook evidence links open the pinned source in place while external links still require confirmation", async () => {
  const path = `/sources?source=${"a".repeat(32)}&sourceRevision=2&project=${"b".repeat(32)}`;
  const mounted = await mount(true, [{
    id: "film", kind: "markdown", source: `[Film note · version 2](${path}) · [Video](https://example.com/watch) · [Other](//example.com${path}) · ![Possession](https://example.com/image) · [![Box score](https://example.com/preview)](https://example.com/report)`,
    dashboard: { title: "Film note", display: "auto" },
  }]);
  try {
    await import("streamdown");
    await click(button(mounted.host, "Create notebook"));
    for (const mode of ["Notebook", "Dashboard"]) {
      if (mode === "Dashboard") await click(button(mounted.host, "Dashboard"));
      const link = mounted.host.querySelector(".answer-markdown a");
      assert.equal(link?.getAttribute("href"), path);
      assert.equal(link?.hasAttribute("target"), false);
      assert.deepEqual([...mounted.host.querySelectorAll(".answer-markdown a")].map(a => a.getAttribute("href")), [path]);
      assert.ok(button(mounted.host, "Video"));
      assert.ok(button(mounted.host, "Possession"));
      assert.ok(button(mounted.host, "Box score"));
      assert.equal(mounted.host.querySelector(".answer-markdown img, .answer-markdown button button"), null);
    }
    await click(button(mounted.host, "Possession"));
    assert.match(document.body.textContent!, /Open external link/);
    assert.match(document.body.textContent!, /example.com\/image/);
  } finally {
    await mounted.cleanup();
  }
});

test("paging an unpinned query keeps its saved rows until the renamed source is reviewed", async () => {
  const id = "f".repeat(32);
  const table = "src_" + id;
  const saved = { id, table, project_id: "home", title: "Boston offers", revision: 2, row_count: 7, updated_at: now() };
  const mounted = await mount(true, [{
    id: "offers", kind: "sql", source: "SELECT Player FROM " + table,
    result: { columns: ["Player"], rows: [["Arlo"]], offset: 0, total_rows: 7, sources: [saved], tables: [table] },
  }]);
  try {
    await click(button(mounted.host, "Create notebook"));
    assert.match(mounted.host.textContent!, /Boston offers · v2 → Boston contracts · v3/);
    const serve = globalThis.fetch;
    const offsets: number[] = [];
    globalThis.fetch = async (input, init) => {
      if (new URL(String(input)).pathname !== "/api/sql/rerun") return serve(input, init);
      const { offset } = JSON.parse(String(init?.body));
      offsets.push(offset);
      return Response.json({ rows: {
        columns: ["Player"], rows: [{ Player: offset ? "Cory" : "Jade" }], offset, total_rows: 8, tables: [table],
        sources: [{ ...saved, title: "Boston contracts", revision: 3, row_count: 8 }],
      } });
    };
    requests.length = 0;
    await click(buttonByLabel(mounted.host, "Next result page"));
    assert.match(mounted.host.textContent!, /saved result is unchanged/);
    assert.match(mounted.host.textContent!, /Arlo/);
    assert.doesNotMatch(mounted.host.textContent!, /Cory/);
    const review = () => click(buttonByLabel(mounted.host, "Review source update for cell 1"));
    const dialog = () => document.querySelector("[role='dialog']")!;
    await review();
    assert.match(dialog().textContent!, /Boston offers · v2 → Boston contracts · v3/);
    assert.match(dialog().textContent!, /Arlo/);
    assert.match(dialog().textContent!, /Jade/);
    await click(button(dialog(), "Cancel"));
    assert.equal(requests.filter(request => request.method === "PATCH").length, 0);
    await review();
    await click(button(dialog(), "Update 1 cell"));
    assert.deepEqual(offsets, [1, 0, 0]);
    const saves = requests.filter(request => request.method === "PATCH");
    assert.equal(saves.length, 1);
    const [updated] = (saves[0].body.payload as { cells: NotebookCell[] }).cells;
    assert.equal(updated.dashboard, undefined);
    assert.deepEqual(updated.result?.rows, [["Jade"]]);
    assert.deepEqual(updated.result?.tables, [table]);
    assert.equal(updated.result?.sources?.[0].revision, 3);
    assert.doesNotMatch(mounted.host.textContent!, /saved result is unchanged|Boston offers/);
    await act(async () => { await new Promise(requestAnimationFrame); });
    assert.equal(document.activeElement?.id, "nb-run-offers");
  } finally {
    await mounted.cleanup();
  }
});

test("dashboard refresh keeps the saved batch when a floating source changes after the version check", async () => {
  const id = "f".repeat(32);
  const table = "src_" + id;
  const origin = { id, table, project_id: "home", title: "Boston contracts", revision: 3, row_count: 8, updated_at: now() };
  const mounted = await mount(true, [
    { id: "earlier", kind: "sql", source: "SELECT 1", result: { columns: ["A"], rows: [[1]] }, dashboard: { title: "Earlier query", display: "metric" } },
    { id: "total", kind: "sql", source: "SELECT COUNT(*) AS Players FROM " + table, result: { columns: ["Players"], rows: [[8]], sources: [origin] },
      dashboard: { title: "Player count", display: "metric" } },
  ]);
  try {
    await click(button(mounted.host, "Create notebook"));
    await click(button(mounted.host, "Dashboard"));
    const serve = globalThis.fetch;
    const changed = { ...origin, revision: 4, row_count: 9 };
    globalThis.fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path === "/api/integrations") return Response.json({ sources: [{ ...changed, columns: ["Player"] }] });
      if (path === "/api/sql/rerun" && String(init?.body).includes(table))
        return Response.json({ rows: { columns: ["Players"], rows: [{ Players: 9 }], sources: [changed] } });
      return serve(input, init);
    };
    requests.length = 0;
    await click(button(mounted.host, "Refresh queries"));
    assert.equal(requests.filter(request => request.method === "PATCH").length, 0);
    assert.match(mounted.host.textContent!, /Boston contracts · v3/);
    assert.match(mounted.host.textContent!, /Review updates \(1\)/);
    await click(button(mounted.host, "Review updates (1)"));
    const preview = testDom.window.document.querySelector("[role='dialog']")!;
    assert.match(preview.textContent!, /v3 → v4/);
    assert.match(preview.textContent!, /\+1/);
    await click(button(preview, "Update 1 tile"));
    assert.equal(requests.filter(request => request.method === "PATCH").length, 1);
    assert.match(mounted.host.textContent!, /Boston contracts · v4/);
    assert.equal(mounted.host.querySelector("[aria-label='Earlier query'] strong")?.textContent, "1");
    await act(async () => { await new Promise(requestAnimationFrame); });
    assert.equal(document.activeElement?.textContent, "Refresh queries");
  } finally {
    await mounted.cleanup();
  }
});

test("opening a dashboard calculation reveals and focuses its exact notebook cell", async () => {
  const mounted = await mount(true, [
    { id: "first", kind: "sql", source: "SELECT 3" },
    { id: "second", kind: "sql", source: "SELECT 4", result: { columns: ["Players"], rows: [[4]] },
      dashboard: { title: "Players", display: "metric" } },
  ]);
  try {
    await click(button(mounted.host, "Create notebook"));
    await click(button(mounted.host, "Dashboard"));
    await click(mounted.host.querySelector("article footer summary")!);
    await click(button(mounted.host, "Edit in notebook"));
    assert.ok(mounted.host.querySelector<HTMLDetailsElement>("#nbcell-second details")?.open);
    assert.equal(testDom.window.document.activeElement, mounted.host.querySelector("#nbcell-second textarea"));
  } finally {
    await mounted.cleanup();
  }
});

test("a partial page cannot masquerade as a single dashboard value or an empty query", async () => {
  const mounted = await mount(true, [
    { id: "last", kind: "sql", source: "SELECT Salary FROM contracts",
      result: { columns: ["Salary"], rows: [[120]], offset: 25, total_rows: 26 },
      dashboard: { title: "Contract salaries", display: "metric" } },
    { id: "large", kind: "sql", source: "SELECT Notes FROM contracts",
      result: { columns: ["Notes"], rows: [], capped: true, total_rows: 2 },
      dashboard: { title: "Contract notes", display: "table" } },
  ]);
  try {
    await click(button(mounted.host, "Create notebook"));
    await click(button(mounted.host, "Dashboard"));
    assert.match(mounted.host.textContent!, /Rows 26–26 of 26/);
    assert.equal(mounted.host.querySelector(".dashboard-metric"), null);
    assert.match(mounted.host.querySelector("article table")!.textContent!, /120/);
    assert.doesNotMatch(mounted.host.textContent!, /returned no rows/);
    assert.match(mounted.host.textContent!, /size limit/);
  } finally {
    await mounted.cleanup();
  }
});
