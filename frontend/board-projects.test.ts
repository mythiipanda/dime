import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { addRow, boardTemplates, boardsArePersistent, deleteBoard, listBoards, newBoard, registerBrowserBoards, saveBoard } from "./lib/boards";
import { boardObjectMapping, startBoardSync, syncBoardObject } from "./lib/board-objects";
import { consumeCapHandoff, writeCapHandoff } from "./lib/cap-handoff";
import { boardMembership, createComparisonBoard, emptyComparisonBoard } from "./lib/comparison-boards";

const first = "a".repeat(32);
const second = "b".repeat(32);
const select = (project: string) => window.history.replaceState({}, "", "/boards?project=" + project);
function setup() {
  const dom = new JSDOM("", { url: "http://localhost/boards" });
  Object.assign(globalThis, { window: dom.window, localStorage: dom.window.localStorage });
  localStorage.setItem("dime_client", "anon:original");
  return dom;
}
const roster = () => addRow(newBoard(boardTemplates[0]), { player_id: 2, name: "Player", team: "BOS" });
const project = (id: string, members: string[] = []) => ({
  id, name: id, member_object_ids: members, member_thread_ids: [],
  created_at: "2026-01-01", updated_at: "2026-01-01",
});

test("old boards remain in the first project or their mapped project without editing the original", () => {
  const dom = setup();
  try {
    const browser = saveBoard(newBoard());
    const mapped = saveBoard(roster());
    localStorage.setItem("dime_board_object:" + mapped.id, "obj-second");
    const original = localStorage.getItem("dime_boards_v1");
    const projects = [project(first), project(second, ["obj-second"])];
    select(second);
    registerBrowserBoards(projects);
    assert.deepEqual(listBoards().map(b => b.id), [mapped.id]);
    assert.equal(boardObjectMapping(mapped.id), "obj-second");
    select(first);
    assert.equal(boardObjectMapping(mapped.id), null);
    assert.deepEqual(listBoards().map(b => b.id), [browser.id]);
    saveBoard({ ...listBoards()[0], title: "Edited here" });
    assert.equal(localStorage.getItem("dime_boards_v1"), original);
    localStorage.setItem("dime_client", "anon:other");
    registerBrowserBoards(projects);
    assert.deepEqual(listBoards(), []);
    select(second);
    assert.deepEqual(listBoards(), []);
    assert.equal(boardObjectMapping(mapped.id), null);
    window.history.replaceState({}, "", "/boards");
    assert.deepEqual(listBoards(), [], "a missing project query must not expose the previous owner's legacy boards");
    localStorage.setItem("dime_client", "anon:original");
    select(first);
    assert.equal(listBoards()[0].title, "Edited here");
    deleteBoard(browser.id);
    registerBrowserBoards(projects);
    assert.deepEqual(listBoards(), []);
    assert.equal(localStorage.getItem("dime_boards_v1"), original);
    assert.equal(localStorage.getItem("dime_board_object:" + mapped.id), "obj-second");
  } finally { dom.window.close(); }
});

test("a comparison saved in the second project opens immediately, before the project index refresh", async () => {
  const dom = setup();
  const previous = globalThis.fetch;
  const projects = [project(first), project(second)];
  try {
    select(second);
    globalThis.fetch = async (_, init) => {
      assert.equal(JSON.parse(String(init?.body)).project_id, second);
      return Response.json({ object_id: "obj-comparison", owner_token: "fixture", read_token: "fixture" });
    };
    const saved = await createComparisonBoard("Shortlist", emptyComparisonBoard("player"));
    assert.equal(boardMembership(projects[0], projects)(saved.object_id), false);
    assert.equal(boardMembership(projects[1], projects)(saved.object_id), true);
    projects[1].member_object_ids.push(saved.object_id);
    assert.equal(boardMembership(projects[1], projects)(saved.object_id), true);
    assert.equal(boardMembership(projects[0], projects)(saved.object_id), false);
    assert.equal(boardMembership(projects[0], projects)("unassigned"), true);
    assert.equal(boardMembership(projects[1], projects)("unassigned"), false);
  } finally { globalThis.fetch = previous; dom.window.close(); }
});

test("pending Cap handoffs from boards cannot enter the next project", () => {
  const dom = setup();
  try {
    select(first);
    writeCapHandoff({ team: "BOS", season: "2026-27", source: "board", moves: [{ kind: "waive", player: "Player" }] });
    select(second);
    assert.equal(consumeCapHandoff(), null);
  } finally { dom.window.close(); }
});

test("player boards are isolated by project and owner, including a late edit", () => {
  const dom = setup();
  try {
    select(first);
    const a = saveBoard({ ...newBoard(), title: "First project" });
    select(second);
    assert.deepEqual(listBoards(), []);
    saveBoard({ ...newBoard(), title: "Second project" });
    assert.throws(() => saveBoard({ ...a, title: "Stale write" }), /project/);
    assert.deepEqual(listBoards().map(b => b.title), ["Second project"]);
    localStorage.setItem("dime_client", "anon:other");
    assert.deepEqual(listBoards(), []);
    localStorage.setItem("dime_client", "anon:original");
    select(first);
    assert.deepEqual(listBoards().map(b => b.title), ["First project"]);
  } finally { dom.window.close(); }
});

test("a failed storage write remains readable only in its project until a successful retry", () => {
  const dom = setup();
  const proto = Object.getPrototypeOf(localStorage);
  const set = proto.setItem;
  try {
    select(first);
    const initial = saveBoard(newBoard());
    proto.setItem = () => { throw new Error("quota"); };
    saveBoard({ ...initial, title: "Unsaved" });
    assert.equal(boardsArePersistent(), false);
    select(second);
    assert.deepEqual(listBoards(), []);
    assert.equal(boardsArePersistent(), true);
    select(first);
    assert.equal(listBoards()[0].title, "Unsaved");
    proto.setItem = set;
    saveBoard(listBoards()[0]);
    assert.equal(boardsArePersistent(), true);
  } finally { proto.setItem = set; dom.window.close(); }
});

test("a project switch during pin sync never mints a board in the destination", async () => {
  const dom = setup();
  const previous = globalThis.fetch;
  const writes: string[] = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    writes.push(body.kind);
    assert.equal(body.project_id, first);
    select(second);
    return Response.json({ object_id: "obj-first", owner_token: "test", read_token: "test" });
  };
  try {
    select(first);
    const pin = { id: "test", pinned_at: new Date().toISOString(), artifact: { kind: "table", title: "Evidence" }, ref: { run_id: "run", thread: "one", artifact_index: 0 } };
    const board = { ...roster(), pins: [pin as never] };
    assert.equal(await syncBoardObject(board), null);
    assert.deepEqual(writes, ["artifact_ref"]);
    assert.equal(boardObjectMapping(board.id), null);
  } finally { globalThis.fetch = previous; dom.window.close(); }
});

test("a transient board update failure keeps the previous mapping and does not duplicate it", async () => {
  const dom = setup();
  const previous = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = async (_, init) => {
    calls.push(String(init?.method));
    if (calls.length === 2) return new Response(null, { status: 503 });
    return Response.json({ object_id: "obj-original", owner_token: "test", read_token: "test" });
  };
  try {
    select(first);
    const board = roster();
    await syncBoardObject(board);
    assert.equal(await syncBoardObject(board), null);
    assert.equal(boardObjectMapping(board.id), "obj-original");
    assert.equal((await syncBoardObject(board))?.objectId, "obj-original");
    assert.deepEqual(calls, ["POST", "PATCH", "PATCH"]);
  } finally { globalThis.fetch = previous; dom.window.close(); }
});

test("mapping storage failure cannot mint duplicate server boards in the same tab", async () => {
  const dom = setup();
  const previous = globalThis.fetch;
  const calls: string[] = [];
  const proto = Object.getPrototypeOf(localStorage);
  const set = proto.setItem;
  globalThis.fetch = async (_, init) => {
    calls.push(String(init?.method));
    return Response.json({ object_id: "obj-single", owner_token: "test", read_token: "test" });
  };
  try {
    select(first);
    const board = roster();
    proto.setItem = function (key: string, value: string) {
      if (key.startsWith("dime_board_object:")) throw new Error("quota exceeded");
      set.call(this, key, value);
    };
    await syncBoardObject(board);
    proto.setItem = set;
    await syncBoardObject(board);
    assert.deepEqual(calls, ["POST", "PATCH"]);
    select(second);
    assert.equal(boardObjectMapping(board.id), null);
  } finally { proto.setItem = set; globalThis.fetch = previous; dom.window.close(); }
});

test("reopening Boards does not archive absent objects or write drafts before an edit", async () => {
  const dom = setup();
  const previous = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = async (_, init) => {
    calls.push(String(init?.method));
    return Response.json({ object_id: "obj-current", owner_token: "fixture", read_token: "fixture" });
  };
  try {
    localStorage.setItem("dime_board_object:old-board", "obj-old");
    localStorage.setItem("dime_object_token:obj-old", "fixture");
    select(first);
    const board = saveBoard(roster());
    const stop = startBoardSync();
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(calls, []);
    saveBoard({ ...board, title: "Edit" });
    saveBoard({ ...board, title: "Further edit" });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual(calls, ["POST", "PATCH"]);
    select(second);
    assert.equal(boardObjectMapping(board.id), null);
    deleteBoard(board.id);
    select(first);
    assert.equal(boardObjectMapping(board.id), "obj-current");
    deleteBoard(board.id);
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(calls, ["POST", "PATCH", "PATCH"]);
    assert.equal(localStorage.getItem("dime_board_object:old-board"), "obj-old");
    stop();
  } finally { globalThis.fetch = previous; dom.window.close(); }
});
