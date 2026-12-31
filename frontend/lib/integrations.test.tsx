import "../test-dom";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ExportButton } from "../components/sources/ExportButton";
import { LinkFields } from "../components/sources/SourceFields";
import { SourceForm } from "../components/sources/SourceForm";
import { SourcesPanel } from "../components/sources/SourcesPanel";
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

test("export requires review after edits and confirmation sends only the last ticket", async t => {
  const actions: Record<string, unknown>[] = [];
  await render(t, <ExportButton title="Rotation" text="Review reserve guards" />, request => {
    actions.push(request);
    return request.action === "preview" ? { ...request, ticket: String(actions.length).repeat(64) } : { sent: true };
  });
  await click("Export");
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
