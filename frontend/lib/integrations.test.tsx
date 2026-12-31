import "../test-dom";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ExportButton } from "../components/sources/ExportButton";
import { LinkFields } from "../components/sources/SourceFields";
import { SourceForm } from "../components/sources/SourceForm";
import { SourcesPanel } from "../components/sources/SourcesPanel";
import { AnswerActions } from "../components/shell/AnswerActions";
import { SelectionContext } from "../components/shell/ToolAgent";
import { encodeFile, fileKind, type SourceSnapshot } from "./integrations";
import type { ViewContext } from "./view-context";

async function render(t: TestContext, app: ReactNode, respond: (request: Record<string, unknown>) => object) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.localStorage.setItem("dime_client", "anon:fixture");
  document.body.innerHTML = "<main></main>";
  const root = createRoot(document.querySelector("main")!);
  const previous = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /\/api\/integrations$/);
    assert.equal(new Headers(init?.headers).get("X-Dime-Owner"), "anon:fixture");
    return Response.json(respond(JSON.parse(String(init?.body))));
  };
  t.after(async () => {
    globalThis.fetch = previous;
    await act(async () => root.unmount());
  });
  await act(async () => root.render(app));
}

async function click(label: string) {
  const target = [...document.querySelectorAll("button")].find(button => button.textContent === label);
  assert.ok(target && !target.disabled, label);
  await act(async () => target.click());
}

async function edit(label: string, value: string) {
  const input = [...document.querySelectorAll("label")].find(item => item.textContent?.startsWith(label))?.querySelector("input");
  assert.ok(input, label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function choose(label: string, option: string) {
  const trigger = [...document.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="listbox"]')].find(item =>
    item.getAttribute("aria-labelledby")?.split(" ").some(id => document.getElementById(id)?.textContent === label));
  assert.ok(trigger, label);
  await act(async () => trigger.click());
  const target = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(item => item.textContent === option);
  assert.ok(target, option);
  // Radix restores focus asynchronously. Opening another picker first can dismiss it.
  const restored = new Promise(resolve => trigger.addEventListener("focus", resolve, { once: true }));
  await act(async () => {
    target.focus();
    target.click();
  });
  await restored;
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
}

function permissions(read: boolean, write: boolean) {
  return { connections: Object.fromEntries(["drive", "sheets", "notion", "slack"].map(kind => [kind, { read, write }])) };
}

test("answer exports carry the selected source cells and caveats without the full row or a provider call", async t => {
  let requests = 0;
  await render(t, <AnswerActions message={{
    role: "assistant", text: "Any incentives?", artifacts: [], suggestions: [], failure: null,
    carry: {
      verification: "pass", verifiedClaims: 1, gaps: [], gapsReadable: true,
      sources: [{ label: "Rotation · v2", ref: "s", tool: "query_project_source", args: {}, data: null,
        rows: [{ salary: 1400, private_note: "hidden" }, { salary: 500 }], units: { salary: "USD" } }],
      submission: { blocks: [{ text: "The recorded amount is 1,400 USD.", anchors: [{ ref: "s", row: 0, columns: ["salary"] }] }], omitted: ["Incentives"] },
    },
  }} />, () => { requests++; return {}; });
  const trigger = document.querySelector<HTMLButtonElement>('button[aria-label="Export answer"]');
  assert.ok(trigger);
  await act(async () => trigger.click());
  const text = document.querySelector("textarea")?.value ?? "";
  assert.match(text, /The recorded amount is 1,400 USD/);
  assert.match(text, /Rotation · v2 · row 1 · salary: 1,400 USD/);
  assert.match(text, /Not covered\n- Incentives/);
  assert.doesNotMatch(text, /private_note|hidden|500|Any incentives/);
  assert.equal(requests, 0);
});

test("local exports stay offline and a missing write token leaves the draft intact", async t => {
  const actions: unknown[] = [];
  await render(t, <ExportButton title="Original" text="Notes to file" />, request => {
    actions.push(request);
    return permissions(true, false);
  });
  await click("Export");
  await edit("File name", "Opponent film");
  assert.match(document.body.textContent ?? "", /Download Markdown/);
  assert.deepEqual(actions, []);
  await choose("Destination", "Slack");
  assert.match(document.body.textContent ?? "", /write token/);
  assert.equal(document.querySelector('input[type="url"]'), null);
  assert.equal(document.querySelector("a")?.hash, "#configure-a-provider");
  await choose("Destination", "This device");
  assert.equal(document.querySelector("input")?.value, "Opponent film");
  assert.equal(document.querySelector("textarea")?.value, "Notes to file");
  assert.deepEqual(actions, [{ action: "connections" }]);
});

test("export scopes a dashboard to its pins, marks partial results and keeps drafts local", async t => {
  const actions: Record<string, unknown>[] = [];
  await render(t, <ExportButton title="Salary review" report={{ dashboard: true, book: {
    id: "book", title: "Salary review", created_at: "2026-12-02", updated_at: "2026-12-02",
    cells: [
      { id: "private", kind: "markdown", source: "Private discussion" },
      { id: "public", kind: "sql", source: "SELECT Salary FROM Contracts",
        dashboard: { title: "Largest contracts", display: "table" },
        result: { columns: ["Salary"], rows: [[1900.50]], total_rows: 4 } },
    ],
  } }} />, request => {
    actions.push(request);
    return permissions(true, true);
  });
  await click("Export");
  assert.match(document.body.textContent ?? "", /1 pinned tile · Current draft/);
  assert.match(document.body.textContent ?? "", /only the saved page/);
  await choose("File format", "Excel workbook (.xlsx)");
  assert.match(document.body.textContent ?? "", /Download workbook/);
  await choose("File format", "Markdown (.md)");
  const markdown = document.querySelector("textarea")?.value ?? "";
  assert.match(markdown, /Rows 1–1 of 4/);
  assert.doesNotMatch(markdown, /Private discussion|Version /);
  assert.deepEqual(actions, []);
  await choose("Destination", "Slack");
  assert.equal(document.querySelector("textarea")?.value, markdown);
  await choose("Destination", "This device");
  assert.deepEqual(actions, [{ action: "connections" }]);
});

test("import permissions update without closing the dialog or making a provider request", async t => {
  let configured = false;
  const actions: unknown[] = [];
  await render(t, <SourceForm projectId="project" onSaved={() => assert.fail("imported")} />, request => {
    actions.push(request);
    return permissions(configured, true);
  });
  await click("Add source");
  await edit("Title", "Film calendar");
  await choose("Source type", "Notion");
  assert.equal(document.querySelector('input[type="url"]'), null);
  assert.match(document.body.textContent ?? "", /read token/);
  configured = true;
  await act(async () => { window.dispatchEvent(new CustomEvent("dime:command", { detail: "connectionsUpdated" })); });
  assert.ok(document.querySelector('input[type="url"]'));
  assert.ok([...document.querySelectorAll("input")].some(input => input.value === "Film calendar"));
  assert.deepEqual(actions, [{ action: "connections" }, { action: "connections" }]);
});

test("a connection change invalidates the displayed preview without losing the draft", async t => {
  const actions: unknown[] = [];
  await render(t, <ExportButton title="Rotation" text="Close with guards" />, request => {
    actions.push(request.action);
    return request.action === "connections" ? permissions(false, true) : { ...request, ticket: "a".repeat(64) };
  });
  await click("Export");
  await choose("Destination", "Slack");
  const channel = "https://example.slack.com/archives/C02345678";
  await edit("Slack channel link", channel);
  await click("Review export");
  assert.match(document.body.textContent ?? "", /Send to Slack/);
  await act(async () => { window.dispatchEvent(new CustomEvent("dime:command", { detail: "connectionsUpdated" })); });
  assert.doesNotMatch(document.body.textContent ?? "", /Send to Slack/);
  assert.match(document.body.textContent ?? "", /Connections changed/);
  assert.equal(document.querySelector("input")?.value, channel);
  assert.equal(document.querySelector("textarea")?.value, "Close with guards");
  assert.deepEqual(actions, ["connections", "preview", "connections"]);
});

test("export requires review after edits and confirmation sends only the last ticket", async t => {
  const actions: Record<string, unknown>[] = [];
  await render(t, <ExportButton title="Rotation" text="Review reserve guards" />, request => {
    if (request.action === "connections") return permissions(false, true);
    actions.push(request);
    return request.action === "preview" ? { ...request, ticket: String(actions.length).repeat(64) } : { sent: true };
  });
  await click("Export");
  await choose("Destination", "Google Sheets");
  const url = "https://docs.google.com/spreadsheets/d/fixture01234567/edit";
  await edit("Spreadsheet link", url);
  await edit("Sheet and range", "Rotation!A1:B10");
  await click("Review export");
  assert.equal(document.querySelector('[role="dialog"] a')?.textContent, url);
  assert.equal(document.querySelector('[role="region"]')?.textContent, "RotationReview reserve guards");
  await click("Edit");
  await edit("Title", "Revised rotation");
  await click("Review export");
  assert.deepEqual(actions.map(action => action.action), ["preview", "preview"]);
  assert.equal(actions[1].title, "Revised rotation");
  await click("Send to Google Sheets");
  assert.deepEqual(actions[2], { action: "confirm", confirmed: true, ticket: "2".repeat(64) });
  assert.match(document.body.textContent ?? "", /Export complete/);
  await click("Done");
  assert.equal(actions.length, 3);
});

test("source previews pin the player beside each salary and keep the accessible title without a duplicate heading", async t => {
  const source: SourceSnapshot = {
    id: "c".repeat(32), project_id: "project", kind: "csv", title: "Boston contracts", url: null,
    revision: 1, selection: "", created_at: "2026-01-01", updated_at: "2026-01-02", row_count: 2,
    columns: ["Player", "Salary", "Status"], rows: [
      { Player: "Wing A", Salary: 0, Status: "Signed" },
      { Player: "Wing B", Salary: null, Status: "Unsigned" },
    ],
  };
  await render(t, <SourcesPanel projectId="project" sourceId={source.id} onOpen={() => {}} />,
    request => request.action === "list" ? { sources: [source] } : { source });
  const table = document.querySelector('[aria-label="Boston contracts records"] table')!;
  assert.equal(table.querySelector("caption")?.textContent, source.title);
  assert.equal(document.querySelector(".ds-records-heading"), null);
  for (const row of table.querySelectorAll("tr")) {
    assert.ok(row.cells[0].classList.contains("sticky"));
    assert.ok(row.cells[0].classList.contains("left-0"));
    assert.ok(!row.cells[1].classList.contains("sticky"));
  }
  assert.equal(table.querySelector("tbody td:nth-child(2)")?.textContent, "0");
  assert.ok(table.querySelector('[aria-label="Not available"]'));
});

test("switching source versions updates agent context and opens the displayed snapshot in a notebook", async t => {
  const snapshot: SourceSnapshot = {
    id: "f".repeat(32), project_id: "project", kind: "film", title: "Coverage", url: "https://example.org/film",
    revision: 2, selection: "04:30", created_at: "2026-01-01", updated_at: "2026-01-02",
    row_count: 1, columns: ["timecode", "notes"], rows: [{ timecode: "04:30", notes: "Second" }],
  };
  const selections: (ViewContext | undefined)[] = [];
  const opened: SourceSnapshot[] = [];
  await render(t, <SelectionContext.Provider value={context => selections.push(context)}>
    <SourcesPanel projectId="project" sourceId={snapshot.id} onOpen={() => {}} onNotebook={source => opened.push(source)} />
  </SelectionContext.Provider>, request => {
    if (request.action === "list") return { sources: [snapshot] };
    const source = request.revision === 1 ? { ...snapshot, revision: 1, rows: [{ timecode: "04:30", notes: "First" }] } : snapshot;
    return { source };
  });
  assert.equal(selections.at(-1)?.entities.table, `src_${snapshot.id}_v2`);
  assert.equal(document.querySelector("a")?.href, snapshot.url);
  await click("Older");
  assert.equal(selections.at(-1)?.entities.table, `src_${snapshot.id}_v1`);
  assert.equal(document.querySelector("code")?.textContent, `src_${snapshot.id}`);
  assert.doesNotMatch(document.body.textContent ?? "", /Edit notes/);
  await click("Open version 1 in notebook");
  assert.equal(opened[0].rows[0].notes, "First");
  await click("Newer");
  assert.equal(selections.at(-1)?.entities.revision, 2);
});

test("a custom scouting trigger opens directly to the film fields", async t => {
  await render(t, <SourceForm projectId="project" onSaved={() => {}} initialKind="film" trigger={<button>Scouting</button>} />,
    () => assert.fail("Opening a form should not submit an import"));
  await click("Scouting");
  const form = document.querySelector('[role="dialog"]');
  assert.match(form?.textContent ?? "", /Film note/);
  assert.match(form?.textContent ?? "", /Timecode/);
  assert.ok(form?.querySelector('input[type="url"]'));
  assert.equal(form?.querySelector('input[type="file"]'), null);
  await click("Cancel");
});

test("Notion link fields explain whole-page imports and where exports are appended", async t => {
  const fields = { link: "", selection: "", setLink() {}, setSelection() {} };
  await render(t, <>
    <LinkFields kind="notion" {...fields} />
    <LinkFields kind="notion" writing {...fields} />
  </>, () => assert.fail("Describing the scope should not contact a provider"));
  const labels = document.querySelectorAll("label");
  assert.match(labels[0].textContent ?? "", /imports the entire page/);
  assert.match(labels[1].textContent ?? "", /end of the page/);
});

test("document headings, line numbers and text render without loading embedded HTML", async t => {
  const source: SourceSnapshot = {
    id: "b".repeat(32), project_id: "project", title: "Opposition", kind: "md", url: null,
    revision: 1, selection: "", created_at: "2026-01-01", updated_at: "2026-01-02",
    row_count: 1, columns: ["section", "line_start", "line_end", "text"],
    rows: [{ section: "Defense", line_start: 2, line_end: 4, text: '<img src="https://example.org/pixel">\nSwitch.' }],
  };
  await render(t, <SourcesPanel projectId="project" sourceId={source.id} onOpen={() => {}} />,
    request => request.action === "list" ? { sources: [source] } : { source });
  assert.match(document.body.textContent ?? "", /Defense · Lines 2–4/);
  assert.match(document.body.textContent ?? "", /<img src=/);
  assert.equal(document.querySelector("img"), null);
});

test("file encoding preserves bytes and rejects empty, unsupported and oversized files", async () => {
  assert.equal(fileKind("ROTATION.TSV"), "tsv");
  assert.equal(fileKind("Opposition.PDF"), "pdf");
  assert.equal(fileKind("Depth chart.markdown"), "md");
  assert.equal(fileKind("Overview.txt"), "txt");
  assert.throws(() => fileKind("rotation.xlsm"));
  assert.equal(await encodeFile(new File([new Uint8Array([0, 255])], "test.xlsx")), "AP8=");
  await assert.rejects(encodeFile(new File([], "empty.csv")));
  await assert.rejects(encodeFile(new File([new Uint8Array(524289)], "big.csv")));
});
