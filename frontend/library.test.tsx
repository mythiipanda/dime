import { testDom } from "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { LibraryView } from "./components/shell/WorkspaceViews";
import type { Project } from "./lib/analyst-projects";
import { getClientId } from "./lib/api";
import { newBoard, registerBrowserBoards, saveBoard } from "./lib/boards";

const saved = { created_at: "2026-12-01", updated_at: "2026-12-08" };
const notebook = { ...saved, object_id: "obj-" + "b".repeat(32), title: "Payroll model", kind: "notebook", dashboard_cells: 2, archived: false };
const first: Project = { ...saved, id: "1".repeat(32), name: "Draft", member_object_ids: [], member_thread_ids: [] };
const project: Project = { ...saved, id: "2".repeat(32), name: "Roster", member_object_ids: [notebook.object_id], member_thread_ids: ["roster-chat"] };
const source = { ...saved, id: "a".repeat(32), title: "Salary bands", project_id: project.id, revision: 2, kind: "csv", row_count: 3 };

async function mount() {
  const { window } = testDom;
  const host = window.document.createElement("div");
  window.document.body.replaceChildren(host);
  window.localStorage.clear();
  Object.assign(globalThis, { localStorage: window.localStorage, IS_REACT_ACT_ENVIRONMENT: true });
  const previous = globalThis.fetch;
  const root = createRoot(host);
  const render = async (current = project) => {
    window.history.replaceState({}, "", "/library?project=" + current.id);
    const index = { projects: [first, project], current, error: "", reload() {} };
    await act(async () => root.render(<LibraryView index={index} onThread={() => {}} />));
  };
  const click = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find(item => (item.getAttribute("aria-label") ?? item.textContent)?.includes(label));
    assert.ok(button, label);
    await act(async () => button.click());
  };
  const cleanup = async () => {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
  };
  return { host, window, render, click, cleanup };
}

test("Library opens the selected project's notebook, dashboard and source without duplicating work", async () => {
  const { host, window, render, click, cleanup } = await mount();
  const requests: string[] = [];
  let requestedSources;
  let owner;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input), window.location.href);
    requests.push(url.pathname + url.search);
    if (url.pathname === "/api/objects") {
      const objects = [notebook, { ...notebook, object_id: "obj-draft", title: "Draft list" }];
      return Response.json({ objects: objects.filter(row => !url.searchParams.has("kind") || row.kind === url.searchParams.get("kind")) });
    }
    if (url.pathname === "/api/integrations") {
      owner = new Headers(init?.headers).get("x-dime-owner");
      requestedSources = JSON.parse(String(init?.body));
      return Response.json({ sources: [source, { ...source, project_id: first.id, id: "e".repeat(32), title: "Draft grades" }] });
    }
    return Response.json({ threads: [], projects: [] });
  };
  try {
    await render();
    assert.match(host.textContent!, /Payroll model/);
    assert.match(host.textContent!, /Salary bands/);
    assert.match(host.textContent!, /All work \(2\)/);
    assert.doesNotMatch(host.textContent!, /Draft list|Draft grades|Nothing saved yet|Projects \(/);
    assert.equal(requests.some(path => path.startsWith("/api/projects")), false);
    assert.equal(requests.filter(path => path.startsWith("/api/objects")).length, 1);
    assert.deepEqual(requestedSources, { action: "list", project_id: project.id });
    assert.equal(owner, getClientId());
    await click("Payroll model");
    assert.equal(window.location.pathname, "/notebooks");
    assert.equal(new URLSearchParams(window.location.search).get("nb"), notebook.object_id);
    await click("Open dashboard");
    assert.equal(window.location.pathname, "/dashboards");
    assert.equal(new URLSearchParams(window.location.search).get("nb"), notebook.object_id);
    await click("List view");
    await click("Sources");
    assert.doesNotMatch(host.textContent!, /Payroll model/);
    await click("Salary bands");
    assert.equal(window.location.pathname, "/sources");
    assert.equal(new URLSearchParams(window.location.search).get("source"), source.id);
    assert.equal(new URLSearchParams(window.location.search).get("project"), project.id);
    await click("All work");
    await render(first);
    assert.doesNotMatch(host.textContent!, /Payroll model|Salary bands/);
    assert.match(host.textContent!, /Draft list/);
    assert.match(host.textContent!, /Draft grades/);
  } finally { await cleanup(); }
});

test("Library keeps valid work available while source loading fails and retries without a false count", async () => {
  const { host, render, click, cleanup } = await mount();
  let failed = true;
  globalThis.fetch = async input => {
    const path = String(input);
    if (path.includes("/objects")) return Response.json({ objects: [notebook] });
    if (path.includes("/integrations")) return failed ? new Response(null, { status: 503 }) : Response.json({ sources: [source] });
    return Response.json({ threads: [] });
  };
  try {
    await render();
    assert.match(host.textContent!, /Payroll model/);
    assert.match(host.querySelector('[role="alert"]')!.textContent!, /Sources could not be loaded/);
    await click("Sources");
    assert.doesNotMatch(host.textContent!, /No sources|No saved work|All work \(/);
    failed = false;
    await click("Try again");
    assert.match(host.textContent!, /Salary bands/);
    assert.match(host.textContent!, /All work \(2\)/);
    assert.equal(host.querySelector('[role="alert"]'), null);
    await click("Boards");
    assert.match(host.textContent!, /No boards in this project/);
    await click("Show all work");
    assert.match(host.textContent!, /Payroll model/);
  } finally { await cleanup(); }
});

test("Library deduplicates mapped boards and separates archived, shared and other project rows", async () => {
  const { host, window, render, click, cleanup } = await mount();
  window.history.replaceState({}, "", "/boards");
  const board = saveBoard(newBoard());
  window.localStorage.setItem("dime_board_object:" + board.id, notebook.object_id);
  registerBrowserBoards([first, project]);
  const report = { ...notebook, object_id: "obj-report", title: "Cap summary", kind: "report", dashboard_cells: 0 };
  const thread = { id: "roster-chat", updated: saved.updated_at, turns: 1, title: "Trade budget" };
  globalThis.fetch = async input => {
    const path = String(input);
    if (path.includes("/objects")) return Response.json({ objects: [
      { ...notebook, kind: "board", title: "Duplicate board" },
      report,
      { ...report, object_id: "obj-grant", kind: "thread_grant", title: "Shared link" },
      { ...report, object_id: "obj-archived", archived: true, title: "Old report" },
    ] });
    if (path.includes("/integrations")) return Response.json({ sources: [] });
    return Response.json({ threads: [thread, { ...thread, id: "older-chat", title: "Previous chat", archived: true }] });
  };
  try {
    await render();
    assert.match(host.textContent!, /All work \(2\)/);
    assert.match(host.textContent!, /Blank board/);
    assert.match(host.textContent!, /Trade budget/);
    assert.doesNotMatch(host.textContent!, /Duplicate board|Cap summary|Previous chat/);
    await render(first);
    assert.match(host.textContent!, /All work \(1\)/);
    assert.match(host.textContent!, /Cap summary/);
    assert.doesNotMatch(host.textContent!, /Blank board|Duplicate board|Trade budget|Previous chat|Old report|Shared link/);
    await click("Analyses");
    assert.match(host.textContent!, /Cap summary/);
  } finally { await cleanup(); }
});

test("Library lets the owner recover a saved artifact when this browser has no read token", async () => {
  const { window, host, render, click, cleanup } = await mount();
  const artifact = { ...notebook, kind: "artifact_ref", dashboard_cells: 0, title: "Scoring split" };
  const id = artifact.object_id;
  globalThis.fetch = async input => {
    const path = String(input);
    if (path.endsWith("/objects")) return Response.json({ objects: [artifact] });
    if (path.includes("/integrations")) return Response.json({ sources: [] });
    if (path.endsWith("/regrant")) return Response.json({ object_id: id, owner_token: "test-owner-token" });
    if (path.endsWith("/objects/" + id)) return Response.json({ ...artifact, read_token: "test-read-token" });
    if (path.endsWith("/s/test-read-token")) return Response.json({
      artifact: {
        kind: "table", title: artifact.title,
        columns: [{ key: "player", label: "Player" }], rows: [["Sample player"]],
        provenance: { capability: "sql_exec", origin: "warehouse" },
      },
    });
    return Response.json({ threads: [] });
  };
  try {
    await render();
    await click("Analyses");
    await click("Scoring split");
    assert.match(host.textContent!, /Sample player/);
    assert.equal(new URLSearchParams(window.location.search).get("artifact"), id);
    assert.doesNotMatch(window.location.search, /token/);
    await click("Close artifact");
    assert.equal(new URLSearchParams(window.location.search).has("artifact"), false);
    assert.doesNotMatch(host.textContent!, /Sample player/);
  } finally { await cleanup(); }
});
test("the archive paginates and restores only this project's selected notebook and dashboard", async () => {
  const { host, window, render, click, cleanup } = await mount();
  let archived = true;
  const edits: unknown[] = [];
  const offsets: string[] = [];
  const other = Array.from({ length: 200 }, (_, i) => ({
    ...notebook, object_id: "obj-other" + i, title: "Unassigned " + i, archived: true,
  }));
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input), window.location.href);
    const owned = { ...notebook, archived, revision: 6 };
    if (url.pathname === "/api/objects") {
      if (url.searchParams.get("include_archived") !== "true") return Response.json({ objects: archived ? [] : [owned] });
      const offset = url.searchParams.get("offset") || "0";
      offsets.push(offset);
      return Response.json({ objects: offset === "0" ? other : [owned] });
    }
    if (url.pathname.endsWith("/regrant")) return Response.json({ object_id: notebook.object_id, owner_token: "test-owner" });
    if (init?.method === "PATCH") {
      edits.push([url.pathname, JSON.parse(String(init.body))]);
      archived = false;
      return Response.json({ ...owned, archived, read_token: "current" });
    }
    if (url.pathname === "/api/integrations") return Response.json({ sources: [] });
    if (url.searchParams.get("archived") === "only") return Response.json({ threads: [
      { id: "roster-chat", title: "Wing rotations", archived: true, turns: 2, updated: saved.updated_at },
      { id: "other-chat", title: "Do not show", archived: true, updated: saved.updated_at },
    ] });
    return Response.json({ threads: [] });
  };
  try {
    await render();
    await click("Archived");
    assert.deepEqual(offsets, ["0", "200"]);
    assert.match(host.textContent!, /Payroll model/);
    assert.match(host.textContent!, /Notebook and dashboard/);
    assert.match(host.textContent!, /Wing rotations/);
    assert.doesNotMatch(host.textContent!, /Unassigned|Do not show/);
    await click("Restore Payroll model");
    assert.deepEqual(edits, [["/api/objects/" + notebook.object_id, { archived: false, expected_revision: 6 }]]);
    assert.doesNotMatch(host.textContent!, /Payroll model/);
    assert.match(host.textContent!, /Wing rotations/);
    assert.equal(window.localStorage.getItem("dime_object_rtoken:" + notebook.object_id), "current");
    await click("All work");
    assert.match(host.textContent!, /Payroll model/);
    assert.ok(host.querySelector('[aria-label="Open dashboard for Payroll model"]'));
  } finally { await cleanup(); }
});
