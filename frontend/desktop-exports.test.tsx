import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { testDom } from "./test-dom";
import { serializeViewContext } from "./lib/view-context";

// This test file runs in a separate process. Set the desktop build flag before importing any client.
process.env.NEXT_PUBLIC_BACKEND_URL = "/_dime";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, localStorage: window.localStorage });

function captureDownloads(t: TestContext) {
  const blobs: Blob[] = [];
  const names: string[] = [];
  let onDownload: (() => void) | undefined;
  t.mock.method(window, "open", () => assert.fail("A desktop export cannot open a new window"));
  t.mock.method(URL, "createObjectURL", (blob: Blob) => {
    blobs.push(blob);
    return "blob:download";
  });
  t.mock.method(testDom.window.HTMLAnchorElement.prototype, "click", function (this: HTMLAnchorElement) {
    names.push(this.download);
    onDownload?.();
  });
  async function download(label: string) {
    const clicked = Promise.withResolvers<void>();
    onDownload = clicked.resolve;
    await press(label);
    await clicked.promise;
  }
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  return { blobs, names, root, download };
}

async function press(label: string) {
  const button = [...document.querySelectorAll("button")].find(node =>
    (node.getAttribute("aria-label") || node.textContent?.trim()) === label);
  assert.ok(button, `Missing button: ${label}`);
  await act(async () => button.click());
}

test("desktop reports download printable HTML and Markdown without opening a window", async t => {
  const { ReportExportActions } = await import("./components/dime/ReportExportActions");
  const { root, names, blobs } = captureDownloads(t);
  await act(async () => root.render(<ReportExportActions object={{
    kind: "report", title: "Game plan", updated_at: "2026-01-01", schema_version: 1, archived: false,
    payload: { sections: [{ kind: "text", body: "Help <script>inside</script>" }] },
  }} />));
  await press("Download HTML");
  await press("Download Markdown");
  assert.deepEqual(names, ["Game-plan.html", "Game-plan.md"]);
  assert.match(await blobs[0].text(), /Help &lt;script&gt;inside&lt;\/script&gt;/);
  assert.match(await blobs[1].text(), /^# Game plan/);
});

test("desktop conversations export only finished answers and source labels without a public grant", async t => {
  const { ThreadShareControl } = await import("./components/shell/ThreadShareControl");
  const { root, names, blobs } = captureDownloads(t);
  const requests: string[] = [];
  const snapshot = {
    text: "Switch on screens.", done: true, reasoning: "private analysis", tools: [],
    carry: { sources: [{ label: "Scout notes", ref: "s1", data: "internal payload", tool: "notes" }] },
  };
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    requests.push(String(input));
    return Response.json({ runs: [
      { question: "Failed turn", snapshot: { ...snapshot, failed: { kind: "error" } } },
      { question: "Partial turn", snapshot: { ...snapshot, done: false } },
      { question: serializeViewContext({ kind: "board", summary: "Private board", entities: {}, refs: { read_token: "private-ref" } }, "How to defend?"), answer: snapshot.text, snapshot },
    ] });
  });
  await act(async () => root.render(<ThreadShareControl title="Defense" thread="abc" turns={3} />));
  await press("Export conversation");
  await press("Download HTML");
  assert.equal(requests.length, 1);
  assert.match(requests[0], /\/_dime\/api\/threads\/abc\/runs\?/);
  assert.deepEqual(names, ["Defense.html"]);
  const html = await blobs[0].text();
  assert.match(html, /How to defend\?/);
  assert.match(html, /Switch on screens\./);
  assert.match(html, /Scout notes/);
  assert.doesNotMatch(html, /private analysis|private-ref|Private board|internal payload|Failed turn|Partial turn|localhost/);
});

test("desktop export explains an empty thread instead of saving an empty file", async t => {
  const { ThreadShareControl } = await import("./components/shell/ThreadShareControl");
  const { root, names } = captureDownloads(t);
  t.mock.method(globalThis, "fetch", async () => Response.json({ runs: [] }));
  await act(async () => root.render(<ThreadShareControl title="Scouting" thread="empty" turns={1} />));
  await press("Export conversation");
  await press("Download HTML");
  assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /No completed answers/);
  assert.deepEqual(names, []);
});

test("desktop board reports use the displayed pins without a popup, grant or SQL refresh", async t => {
  const { BoardsPanel } = await import("./components/BoardsPanel");
  const { newBoard, pinArtifact, saveBoard } = await import("./lib/boards");
  const { root, names, blobs } = captureDownloads(t);
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    requests.push(String(input));
    return Response.json({ ok: true, metrics: [{ id: "ppg", label: "Points", category: "Scoring", unit: "per_game" }] });
  });
  const board = saveBoard(pinArtifact({ ...newBoard(), title: "Scout" }, {
    kind: "player_card", title: "Playmaker", playerName: "Ari", sourceRef: "scores", sourceRow: 0, nameColumn: "player",
    metrics: [{ label: "Points", column: "pts", value: 17.5 }],
    provenance: { origin: "warehouse", liveSources: [], sql: "SELECT pts FROM scores" },
  }));
  await act(async () => root.render(<BoardsPanel boardId={board.id} onOpen={() => {}} onAsk={() => {}} />));
  assert.match(document.body.textContent!, /These pinned values won’t transfer with the board.*Compile report/);
  await press("Board actions");
  assert.doesNotMatch(document.body.textContent!, /Report \(PDF\)/);
  await press("Report (.html)");
  assert.deepEqual(names, ["Scout-report.html"]);
  assert.match(await blobs[0].text(), /Points: 17.5/);
  assert.deepEqual(requests, [window.location.origin + "/_dime/api/boards/metrics"]);
});

test("desktop pin guidance follows the local values on a mixed board", async t => {
  const { default: BoardPins } = await import("./components/BoardPins");
  const { newBoard, pinArtifact, updatePin } = await import("./lib/boards");
  const { root } = captureDownloads(t);
  const card = { kind: "table" as const, title: "Scouting", columns: [{ key: "note", label: "Note" }], rows: [["Press"]] };
  const linked = pinArtifact(newBoard(), card, { run_id: "example", thread: "thread", artifact_index: 0 });
  const render = (board: typeof linked) => act(async () => root.render(<BoardPins board={board} onCommit={() => {}} />));
  await render(linked);
  assert.doesNotMatch(document.body.textContent!, /Local|Compile report/);
  await render(pinArtifact(linked, { ...card, title: "From a tool" }));
  assert.match(document.body.textContent!, /From a toolLocal only · table/);
  assert.doesNotMatch(document.body.textContent!, /ScoutingLocal only/);
  await render(updatePin(linked, linked.pins![0].id, card));
  assert.match(document.body.textContent!, /Compile report/);
  const many = (count: number) => ({ ...linked, pins: Array.from({ length: count }, (_, index) => ({ ...linked.pins![0], id: "pin-" + index })) });
  await render(many(21));
  assert.equal(document.body.textContent!.match(/Local only · table/g)?.length, 1);
  await render(many(41));
  assert.match(document.body.textContent!, /separate copy.*Report \(\.html\)/);
  assert.doesNotMatch(document.body.textContent!, /Compile report/);
  await render(newBoard());
  assert.doesNotMatch(document.body.textContent!, /Local|Compile report/);
});

test("desktop scenarios keep grouped moves together and numeric amounts exact in CSV", async t => {
  const { ScenarioMoveExport } = await import("./components/dime/ScenarioMoveExport");
  const { root, names, blobs } = captureDownloads(t);
  await act(async () => root.render(<ScenarioMoveExport
    team="BOS" season="2026-27" groups={{ privateId: { partner: "OKC" } }} describe={move => move.kind}
    moves={[
      { kind: "trade_out", player: " =name", group: "privateId" },
      { kind: "trade_in", player: "Guard", group: "privateId", amount: 7_691_357 },
      { kind: "extend", player: "Forward", first_year_amount: 1234567, years: 3 },
    ]}
  />));
  await press("Export moves CSV");
  assert.deepEqual(names, ["BOS-2026-27-moves.csv"]);
  const csv = await blobs[0].text();
  assert.doesNotMatch(csv, /privateId/);
  const [header, first, second, third] = csv.split("\r\n");
  assert.match(header, /"Amount \(USD\)"/);
  assert.match(first, /^"1".*"' =name".*"OKC"$/);
  assert.match(second, /^"1".*"Guard".*"7691357".*"OKC"$/);
  assert.match(third, /^"2".*"1234567","3"/);
});

test("desktop comparison exports raw values and disables stale data after a failed refresh", async t => {
  const { ComparisonBoardEditor } = await import("./components/ComparisonBoards");
  const { root, names, blobs } = captureDownloads(t);
  localStorage.setItem("dime_object_token:comparison", "fixture");
  const entity = { id: "wing", kind: "player", player_id: 1, label: "Wing" };
  let fail = false;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/objects/comparison")) {
      return Response.json({ kind: "comparison_board", title: "Wings", payload: { entity_type: "player", season: "2025-26", entities: [entity] } });
    }
    if (fail) return Response.json({ error: "Unavailable" }, { status: 503 });
    return Response.json({
      ok: true,
      rows: [{ key: "net", label: "Net rating", unit: "per 100", format: "signed1" }],
      entities: [{ ...entity, meta: { season: "2025-26" }, cells: { net: { value: -8.325 } } }],
    });
  });
  await act(async () => root.render(<ComparisonBoardEditor objectId="comparison" onOpen={() => {}} />));
  await press("Export CSV");
  assert.deepEqual(names, ["Wings.csv"]);
  assert.equal(await blobs[0].text(), '"Metric","Unit","Wing · 2025-26"\r\n"Net rating","per 100","-8.325"');
  fail = true;
  await press("Refresh");
  await press("Export CSV");
  assert.equal(names.length, 1);
});

test("desktop artifact actions retain portable memo files without a share link", async t => {
  const { StreamArtifacts } = await import("./components/site/harness/ArtifactsView");
  const { root, names, blobs, download } = captureDownloads(t);
  await act(async () => root.render(<StreamArtifacts
    shareContext={{ run_id: "fixture", thread: "fixture" }}
    artifacts={[{ kind: "memo", title: "Match notes", text: "Guard the corner.", sections: [{ heading: "Defense", body: "Guard the corner." }] }]}
  />));
  assert.equal(document.querySelector('[aria-label="Share artifact"]'), null);
  await download("Download Match notes as Markdown");
  await download("Download Match notes as PDF");
  assert.deepEqual(names, ["match-notes.md", "match-notes.pdf"]);
  assert.match(await blobs[0].text(), /Guard the corner/);
  assert.equal(blobs[1].type, "application/pdf");
  assert.equal(await blobs[1].slice(0, 5).text(), "%PDF-");
});
