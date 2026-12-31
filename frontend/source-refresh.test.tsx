import "./test-dom";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { SourcesPanel } from "./components/sources/SourcesPanel";
import type { SourceSnapshot } from "./lib/integrations";

const saved: SourceSnapshot = {
  id: "a".repeat(32), project_id: "b".repeat(32), title: "Contracts", kind: "csv", selection: "", url: null,
  created_at: "2026-04-01", updated_at: "2026-04-01", revision: 1, row_count: 1,
  columns: ["Player_Name", "2027", "2026", "Code", "Salary"],
  rows: [{ Player_Name: "Guard A", "2026": 20, "2027": 30, Code: "007", Salary: " $4,100.00 " }],
};
const preview = { id: saved.id, revision: 1, columns: ["Player_Name", "Code", "Amount"], row_count: 2 };
const uploaded = "Player_Name,Code,Amount\nGuard A,007,4100\nGuard B,002,3200";
type RequestBody = { action: string; data?: string; revision?: number };
const failure = (status: number) => Response.json({ detail: "Could not check this version." }, { status });
const dialog = () => document.querySelector('[role="dialog"]');
const formText = () => dialog()?.textContent ?? "";

async function mount(t: TestContext, handle: (input: RequestBody) => unknown, revision?: string) {
  const requests: RequestBody[] = [];
  const previous = globalThis.fetch;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.localStorage.setItem("dime_client", "anon:refresh-test");
  document.body.innerHTML = "<main></main>";
  const root = createRoot(document.querySelector("main")!);
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /\/api\/integrations$/);
    const request = JSON.parse(String(init?.body));
    requests.push(request);
    const result = await handle(request);
    return result instanceof Response ? result : Response.json(result);
  };
  t.after(async () => {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
  });
  await act(async () => root.render(<SourcesPanel projectId={saved.project_id} sourceId={saved.id} sourceRevision={revision} onOpen={() => {}} />));
  return requests;
}

function button(label: string) {
  const result = [...(dialog() ?? document).querySelectorAll("button")].find(node => node.textContent === label);
  assert.ok(result, label);
  return result;
}

async function click(label: string) {
  const target = button(label);
  assert.equal(target.disabled, false, label);
  await act(async () => {
    // jsdom's native file validation cannot see the File supplied to the change event.
    if (target.type === "submit") target.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    else target.click();
  });
}

async function choose(data = uploaded, name = "contracts.csv") {
  const input = dialog()?.querySelector<HTMLInputElement>('input[type="file"]');
  assert.ok(input);
  Object.defineProperty(input, "files", { configurable: true, value: [new File([data], name)] });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  return input;
}

test("a preview keeps source headers in file order and preserves leading zeroes, literal money and spaces", async t => {
  await mount(t, r => r.action === "list" ? { sources: [saved] } : { source: saved });
  assert.deepEqual([...document.querySelectorAll("th")].map(n => n.textContent), saved.columns);
  assert.deepEqual([...document.querySelectorAll("td")].map(n => n.textContent), ["Guard A", "30", "20", "007", " $4,100.00 "]);
});

test("the proposed file lists column changes and row counts before any write, and cancel discards it", async t => {
  const requests = await mount(t, r => r.action === "list" ? { sources: [saved] } : r.action === "get" ? { source: saved } : { preview });
  await click("Refresh");
  await choose();
  assert.deepEqual(requests.at(-1), { action: "preview_refresh", id: saved.id, revision: 1, data: btoa(uploaded) });
  assert.match(formText(), /2 rows/);
  assert.match(formText(), /Added.*Amount/);
  assert.match(formText(), /Removed.*Salary/);
  await click("Cancel");
  assert.equal(requests.length, 3);
  await click("Refresh");
  assert.doesNotMatch(formText(), /Amount/);
  assert.equal(button("Refresh").disabled, true);
});

test("choosing another file ignores late previews and submits exactly the bytes that were checked", async t => {
  let release: (result: unknown) => void;
  const first = new Promise(resolve => { release = resolve; });
  const requests = await mount(t, r => {
    if (r.action === "list") return { sources: [saved] };
    if (r.action === "get") return { source: saved };
    if (r.action === "preview_refresh") return r.data === btoa("old") ? first : { preview };
    return { source: { ...saved, revision: 2 } };
  });
  await click("Refresh");
  await choose("old");
  assert.equal(button("Refresh").disabled, true);
  await choose();
  await act(async () => release({ preview: { ...preview, columns: ["Obsolete"] } }));
  assert.match(formText(), /Amount/);
  assert.doesNotMatch(formText(), /Obsolete/);
  await click("Refresh");
  assert.equal(requests.at(-1)?.action, "refresh");
  assert.equal(requests.at(-1)?.data, btoa(uploaded));
  assert.equal(requests.filter(r => r.action === "refresh").length, 1);
});

test("failed or unverifiable comparisons cannot be saved and can be retried with the selected file", async t => {
  let attempt = 0;
  const requests = await mount(t, r => {
    if (r.action === "list") return { sources: [saved] };
    if (r.action === "get") return { source: saved };
    attempt++;
    if (attempt === 1) return Response.json({ detail: "" }, { status: 503 });
    return { preview: attempt === 2 ? { ...preview, revision: 3 } : preview };
  });
  await click("Refresh");
  const input = await choose();
  assert.equal(button("Refresh").disabled, true);
  await click("Try again");
  assert.equal(button("Refresh").disabled, true);
  await click("Try again");
  assert.equal(document.activeElement, input);
  assert.equal(button("Refresh").disabled, false);
  assert.equal(requests.filter(r => r.action === "refresh").length, 0);
});

test("a concurrent save requires a new comparison and explicit confirmation against the newer revision", async t => {
  const latest = { ...saved, revision: 2, title: "Updated elsewhere", columns: [...saved.columns, "Status"] };
  let stale = false;
  const requests = await mount(t, r => {
    if (r.action === "list") return { sources: [saved] };
    if (r.action === "get") return { source: stale ? latest : saved };
    if (r.action === "preview_refresh") return { preview: { ...preview, revision: r.revision } };
    if (r.revision === 1) { stale = true; return failure(409); }
    return { source: { ...saved, revision: 3 } };
  });
  await click("Refresh");
  const input = await choose();
  await click("Refresh");
  assert.equal(input.files?.[0]?.name, "contracts.csv");
  assert.match(formText(), /Updated elsewhere/);
  assert.match(formText(), /Status/);
  assert.deepEqual(requests.filter(r => r.action === "preview_refresh").map(r => r.revision), [1, 2]);
  assert.equal(requests.filter(r => r.action === "refresh").length, 1);
  await click("Save as version 3");
  assert.equal(requests.at(-1)?.revision, 2);
  assert.equal(requests.at(-1)?.data, btoa(uploaded));
});

test("cancelling a stale preview rereads the source and respects a pinned old version", async t => {
  const latest = { ...saved, revision: 2, title: "Latest contracts" };
  let stale = false;
  const requests = await mount(t, r => {
    if (r.action === "list") return { sources: [stale ? latest : saved] };
    if (r.action === "get") return { source: r.revision === 1 ? saved : latest };
    if (r.revision === 1) { stale = true; return failure(409); }
    return { preview: { ...preview, revision: 2 } };
  }, "1");
  await click("Refresh");
  await choose();
  assert.match(formText(), /Latest contracts/);
  assert.equal(dialog()?.querySelector<HTMLInputElement>('input[maxlength="160"]')?.value, latest.title);
  await click("Cancel");
  assert.equal(requests.filter(r => r.action === "refresh").length, 0);
  assert.equal(document.querySelector("h1")?.textContent, saved.title);
  assert.match(document.body.textContent ?? "", /Version 1 of 2/);
  assert.ok(button("Latest"));
});
