import "./test-dom";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { SourceForm } from "./components/sources/SourceForm";
import type { SourceSnapshot } from "./lib/integrations";

const projectId = "a".repeat(32);
const current: SourceSnapshot = {
  project_id: projectId, id: "b".repeat(32), revision: 1, title: "Starting five", kind: "csv",
  row_count: 1, columns: ["Player", "PTS"], rows: [{ Player: "Guard", PTS: 12 }], selection: "",
  created_at: "2026-01-01", updated_at: "2026-01-01", url: null,
};
const csv = new File(["Player,PTS\nGuard,12"], "Scores.CSV");
const dialog = () => document.querySelector('[role="dialog"]')!;
const picker = () => dialog().querySelector<HTMLInputElement>('input[type="file"]')!;
const title = () => dialog().querySelector<HTMLInputElement>('input[maxlength="160"]')!;
const submit = () => dialog().querySelector<HTMLButtonElement>('button[type="submit"]')!;
const error = () => dialog().querySelector('[role="alert"]')?.textContent ?? "";

async function mount(t: TestContext, props: Partial<ComponentProps<typeof SourceForm>> = {}, reply?: () => Response) {
  const requests: Record<string, unknown>[] = [];
  const previous = globalThis.fetch;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.localStorage.setItem("dime_client", "anon:file-picker");
  document.body.innerHTML = "<main></main>";
  const root = createRoot(document.querySelector("main")!);
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /\/api\/integrations$/);
    const request = JSON.parse(String(init?.body));
    requests.push(request);
    if (reply) return reply();
    if (request.action === "preview_refresh") return Response.json({ preview: current });
    return Response.json({ source: current });
  };
  t.after(async () => {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
  });
  await act(async () => root.render(<SourceForm projectId={projectId} onSaved={() => {}} {...props} />));
  await act(async () => document.querySelector("main button")!.dispatchEvent(new window.MouseEvent("click", { bubbles: true })));
  return requests;
}

async function choose(file: File) {
  Object.defineProperty(picker(), "files", { value: [file], configurable: true, writable: true });
  await act(async () => picker().dispatchEvent(new Event("change", { bubbles: true })));
}

async function drop(...files: File[]) {
  const field = picker().closest("label") ?? picker();
  const event = Object.assign(new Event("drop", { cancelable: true, bubbles: true }), {
    dataTransfer: { files, types: ["Files"], items: [] },
  });
  await act(async () => field.dispatchEvent(event));
  assert.ok(event.defaultPrevented);
}

async function edit(field: HTMLInputElement, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function save() {
  assert.ok(!submit().disabled);
  await act(async () => submit().form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}

test("the spreadsheet picker refuses text documents locally and offers only table sources", async t => {
  const requests = await mount(t, { spreadsheetsOnly: true });
  assert.equal(picker().accept, ".csv,.tsv,.xlsx");
  await choose(new File(["memo"], "Brief.txt"));
  assert.match(error(), /CSV.*TSV.*xlsx/);
  assert.ok(submit().disabled);
  assert.equal(requests.length, 0);
  await act(async () => dialog().querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!.click());
  assert.deepEqual([...document.querySelectorAll('[role="option"]')].map(node => node.textContent),
    ["Spreadsheet file", "Google Sheets", "Google Drive"]);
});

test("a spreadsheet-only import keeps the draft after a rejected table and retries with the corrected file", async t => {
  let attempts = 0;
  const requests = await mount(t, { spreadsheetsOnly: true }, () => ++attempts === 1
    ? Response.json({ detail: "Choose at least two columns." }, { status: 422 })
    : Response.json({ source: current }));
  await choose(new File(["Player;PTS\nGuard;12"], "Wrong delimiter.csv"));
  await edit(title(), "Road games");
  await save();
  assert.match(error(), /two columns/);
  assert.match(dialog().textContent ?? "", /Wrong delimiter/);
  await choose(csv);
  assert.equal(error(), "");
  assert.equal(title().value, "Road games");
  await save();
  assert.deepEqual(requests.map(request => request.require_spreadsheet), [true, true]);
  assert.deepEqual(requests[1].source, { kind: "csv", data: btoa(await csv.text()) });
});

test("a drop and a native choice use the same file, preserve a manual title and reset sheet details", async t => {
  const requests = await mount(t);
  await drop(new File(["book"], "Plays.xlsx"));
  assert.equal(title().value, "Plays.xlsx");
  await edit(dialog().querySelector<HTMLInputElement>('input[maxlength="150"]')!, "Games!A1:B5");
  await edit(title(), "Home games");
  await choose(csv);
  assert.equal(title().value, "Home games");
  assert.equal(dialog().querySelector('input[maxlength="150"]'), null);
  assert.match(dialog().textContent ?? "", /Scores.CSV/);
  assert.match(dialog().textContent ?? "", /19 bytes/);
  assert.equal(requests.length, 0);
  await save();
  assert.deepEqual(requests, [{ action: "import", project_id: projectId, title: "Home games",
    source: { kind: "csv", data: btoa(await csv.text()) } }]);
});

test("empty, unsupported, oversized and multiple files cannot submit a previous selection", async t => {
  const requests = await mount(t);
  await choose(new File([new Uint8Array(524288)], "At limit.tsv"));
  assert.ok(!submit().disabled);
  assert.match(dialog().textContent ?? "", /512 KiB/);
  for (const invalid of [new File([], "Empty.csv"), new File(["binary"], "Old.xls"), new File([new Uint8Array(524289)], "Too large.csv")]) {
    await choose(invalid);
    assert.ok(error());
    assert.ok(submit().disabled);
    assert.equal(title().value, "");
    assert.equal(picker().getAttribute("aria-invalid"), "true");
  }
  await drop(csv);
  assert.equal(error(), "");
  await drop(csv, csv);
  assert.match(error(), /one file/i);
  assert.ok(submit().disabled);
  assert.equal(requests.length, 0);
});

test("cancel keeps the selection, remove returns focus, and the same file can be picked again", async t => {
  const requests = await mount(t);
  const file = new File(["Staff memo"], "Staff.markdown");
  await choose(file);
  await act(async () => picker().dispatchEvent(new Event("cancel", { bubbles: true })));
  assert.equal(title().value, file.name);
  const remove = dialog().querySelector<HTMLButtonElement>('button[aria-label="Remove file"]');
  assert.ok(remove);
  await act(async () => remove.click());
  assert.equal(document.activeElement, picker());
  assert.equal(title().value, "");
  assert.ok(submit().disabled);
  await choose(file);
  await save();
  assert.deepEqual(requests[0].source, { kind: "md", data: btoa("Staff memo") });
});

test("only the file field accepts drops, and closing the picker releases its navigation guard", async t => {
  const requests = await mount(t);
  function elsewhere(type: string, types = ["Files"]) {
    const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
      dataTransfer: { files: [csv], types, dropEffect: "copy" },
    });
    document.body.dispatchEvent(event);
    return event.defaultPrevented;
  }
  assert.equal(elsewhere("dragover"), true);
  assert.equal(elsewhere("drop"), true);
  assert.equal(elsewhere("drop", ["text/plain"]), false);
  assert.equal(title().value, "");
  assert.equal(requests.length, 0);
  await act(async () => [...dialog().querySelectorAll("button")].find(node => node.textContent === "Cancel")!.click());
  assert.equal(elsewhere("drop"), false);
});

test("dropping a replacement checks only a compatible file, and clearing it discards the preview", async t => {
  const requests = await mount(t, { current });
  assert.equal(picker().accept, ".csv");
  await drop(new File(["A\tB\n1\t2"], "Box.tsv"));
  assert.match(error(), /CSV/);
  assert.equal(requests.length, 0);
  await drop(csv);
  assert.deepEqual(requests, [{ action: "preview_refresh", id: current.id, revision: 1, data: btoa(await csv.text()) }]);
  assert.equal(title().value, current.title);
  assert.match(dialog().textContent ?? "", /same as version 1/);
  await act(async () => dialog().querySelector<HTMLButtonElement>('button[aria-label="Remove file"]')!.click());
  assert.ok(submit().disabled);
  assert.doesNotMatch(dialog().textContent ?? "", /same as version/);
  assert.equal(requests.length, 1);
});
