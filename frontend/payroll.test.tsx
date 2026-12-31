import { testDom } from "./test-dom";
import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { EvidenceDrawerHost } from "./components/dime/EvidenceDrawer";
import { ProjectHome } from "./components/shell/ProjectHome";
import { metricText } from "./lib/dashboard";
import { bostonTax } from "./lib/boston-tax";
import { createPayrollNotebook, payrollCells } from "./lib/payroll-notebook";

test("an option changes payroll and room by the same dollars before rounding", () => {
  assert.equal(metricText("USD millions", 193.310422 - 190.904217, "exact"), "$2,406,205");
  assert.equal(metricText("USD millions", 7.117578 - 9.523783, "exact"), "-$2,406,205");
  assert.equal(metricText("USD millions", -0.000025), "-$25");
  assert.equal(metricText("USD millions", 193.310422), "$193.31M");
});

test("small USD millions metrics show exact dollars, including cents, without changing unscaled values", () => {
  assert.equal(metricText("USD millions", 0.0137005), "$13,700.50");
  assert.equal(metricText("USD millions", -0.0012995), "-$1,299.50");
  assert.equal(metricText("USD millions", 0.023550509999999997), "$23,550.51");
  assert.equal(metricText("USD millions", 0.99999999), "$999,999.99");
  assert.equal(metricText("USD millions", 1), "$1.00M");
  assert.equal(metricText("USD millions", -1.00000001, "exact"), "-$1,000,000.01");
  assert.equal(metricText("USD millions", -0.00000001), "-$0.01");
  for (const value of [-0, -0.000000004, 0.000000004]) assert.equal(metricText("USD millions", value), "$0");
  assert.equal(metricText("USD", 13700.5), (13700.5).toLocaleString());
  assert.equal(metricText("USD millions", null), "—");
});

const created = { created_at: "2026-12-01", updated_at: "2026-12-02" };
const project = { ...created, name: "Offseason", id: "a".repeat(32), member_object_ids: [], member_thread_ids: [] };
const contracts = {
  ...created, project_id: project.id, title: "Contracts", id: "b".repeat(32), revision: 2, columns: ["Player", "Salary", "Status"],
  row_count: 2, kind: "csv" as const, url: null, selection: "",
  rows: [{ Player: "Player A", Salary: 100000, Status: "Signed" }, { Player: "Player B", Salary: 50000, Status: "Option" }],
};

test("the Boston method stays true when the source changes and distinguishes a custom budget from the original tax line", () => {
  const columns = { player: "Player", salary: "Salary", example: "signed" as const };
  const cells = payrollCells(contracts, { ...columns, threshold: 150000 });
  const note = cells.find(cell => cell.kind === "markdown")!.source;
  assert.ok(!note.includes(bostonTax.note), "the original snapshot's option totals must not be frozen into an editable notebook");
  assert.ok(note.includes(bostonTax.date));
  assert.ok(note.includes("$150,000"));
  assert.match(note, /Signed/);
  assert.match(note, /Option/);
  assert.ok(cells.filter(cell => cell.kind === "sql").every(cell => cell.source.includes("src_" + contracts.id + "_v2")));
  assert.match(cells[1].source, /150000 - SUM/);
  assert.doesNotMatch(cells[1].dashboard!.title!, /tax line/i);
  const initial = payrollCells(contracts, { ...columns, threshold: bostonTax.taxDollars });
  assert.match(initial[1].dashboard!.title!, /tax line/i);
  assert.ok(initial[1].source.includes(bostonTax.taxDollars + " - SUM"));
  assert.match(initial[1].source, /WHERE Status = 'Signed'/);
  assert.match(initial[3].source, /WHERE Status = 'Option'/);
  const all = payrollCells(contracts, { ...columns, example: "all" });
  for (const cell of all.slice(0, 2)) assert.match(cell.source, /Status IN \('Signed', 'Option'\)/);
  assert.match(all[3].dashboard!.title!, /Included/);
  assert.match(all[4].source, /already in payroll/);
});

for (const importsOnly of [true, false]) test(`empty project offers a dated payroll example with an editable budget (imports only: ${importsOnly})`, async () => {
  const { window } = testDom;
  window.document.body.replaceChildren();
  window.localStorage.clear();
  Object.assign(globalThis, { localStorage: window.localStorage, IS_REACT_ACT_ENVIRONMENT: true });
  window.history.replaceState({}, "", "/project?project=" + project.id);
  const previous = globalThis.fetch;
  const host = window.document.createElement("div");
  window.document.body.appendChild(host);
  const root = createRoot(host);
  const index = { current: project, projects: [project], error: "", importsOnly, checkingData: false, reload() {}, choose() {}, async save() {} };
  const calls: string[] = [];
  globalThis.fetch = async (input, init) => {
    const path = String(input);
    if (path.includes("/objects")) return Response.json({ objects: [] });
    calls.push(JSON.parse(String(init?.body)).action);
    return Response.json({ sources: [] });
  };
  try {
    await act(async () => root.render(<EvidenceDrawerHost><ProjectHome index={index} threads={[]} navigate={() => {}} open={async () => {}} composer={null} /></EvidenceDrawerHost>));
    const empty = host.querySelector('[aria-label="Recent work"]')!;
    assert.ok(empty.textContent?.includes(bostonTax.date));
    const reveal = [...empty.querySelectorAll("button")].find(button => button.textContent === "View agent answer");
    assert.ok(reveal);
    await act(async () => { reveal.click(); await import("streamdown"); });
    const figures = [...empty.querySelectorAll(".evidence-figure-link")];
    assert.deepEqual(figures.map(button => button.textContent), ["$7,818,189", "$2,744,040", "$2,667,944", "$2,406,205"]);
    const rows = [...empty.querySelectorAll<HTMLTableRowElement>("tbody tr")];
    assert.deepEqual(rows.map(row => row.cells[0].textContent), ["Baylor Scheierman", "Neemias Queta", "Jordan Walsh", "Total"]);
    assert.equal(rows[3].cells[1].textContent, "$7,818,189");
    assert.equal(reveal.getAttribute("aria-expanded"), "true");
    await act(async () => reveal.click());
    assert.equal(empty.querySelector("table"), null);
    const launch = [...empty.querySelectorAll("button")].find(button => button.textContent === "Try Boston payroll");
    assert.ok(launch);
    await act(async () => launch.click());
    const form = window.document.querySelector('[role="dialog"]')!;
    const limit = form.querySelector<HTMLInputElement>('input[aria-describedby="payroll-limit-help"]')!;
    const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    const edit = (amount: string) => act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(limit, amount);
      limit.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    assert.equal(limit.value, "$200,428,000");
    assert.match(form.textContent!, /9,523,783 below/);
    for (const bad of ["200,00", "2e8", "0", "-1", "100.50", "", "9007199254740991"]) {
      await edit(bad);
      assert.equal(limit.value, bad);
      assert.equal(submit.disabled, true);
      assert.equal(limit.getAttribute("aria-invalid"), "true");
    }
    await edit("$180,000,000");
    assert.equal(submit.disabled, false);
    assert.match(form.textContent!, /10,904,217 above/);
    await edit("200428000");
    assert.doesNotMatch(form.textContent!, /Reset to/);
    await act(async () => { limit.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true })); });
    assert.equal(limit.value, "$200,428,000");
    assert.match(form.textContent!, /Use my own spreadsheet/);
    assert.ok(calls.every(call => call === "list"));
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
  }
});

test("retrying the example after a failed query reuses its saved contracts", async () => {
  const { window } = testDom;
  window.document.body.replaceChildren();
  window.localStorage.clear();
  Object.assign(globalThis, { localStorage: window.localStorage, IS_REACT_ACT_ENVIRONMENT: true });
  window.history.replaceState({}, "", "/project?project=" + project.id);
  const previous = globalThis.fetch;
  const host = window.document.createElement("div");
  window.document.body.appendChild(host);
  const root = createRoot(host);
  const { PayrollNotebook } = await import("./components/shell/PayrollNotebook");
  let imports = 0;
  let queries = 0;
  globalThis.fetch = async (input, init) => {
    const path = String(input);
    const request = JSON.parse(String(init?.body));
    if (request.action === "list") return Response.json({ sources: [] });
    if (request.action === "import") {
      imports++;
      return Response.json({ source: contracts });
    }
    if (path.includes("/sql/rerun")) {
      queries++;
      assert.ok(request.sql.includes("src_" + contracts.id + "_v2"));
      return Response.json({ ok: false, error: "Query timed out" });
    }
    throw new Error("Unexpected request");
  };
  try {
    await act(async () => root.render(<PayrollNotebook projectId={project.id} trigger={<button>Open</button>} />));
    await act(async () => host.querySelector("button")!.click());
    const form = window.document.querySelector('[role="dialog"]')!;
    const create = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await act(async () => create.click());
    assert.match(form.textContent!, /Query timed out/);
    assert.match(form.textContent!, /Contracts saved in Sources/);
    await act(async () => create.click());
    assert.equal(queries, 2);
    assert.equal(imports, 1);
    assert.equal(window.location.pathname, "/project");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
  }
});

test("creating a payroll dashboard returns the saved ID immediately so opening it owns the first read", async () => {
  const { window } = testDom;
  window.history.replaceState({}, "", "/project?project=" + project.id);
  const previous = globalThis.fetch;
  const id = "obj-" + "c".repeat(32);
  const calls: string[] = [];
  globalThis.fetch = async (input, init) => {
    const path = String(input);
    if (path.endsWith("/sql/rerun")) return Response.json({ ok: true, rows: {
      columns: ["USD millions"], rows: [{ "USD millions": 0.1 }],
      sources: [{ ...contracts, table: `src_${contracts.id}_v2` }],
    } });
    calls.push(String(init?.method) + " " + new URL(path, window.location.href).pathname);
    const body = JSON.parse(String(init?.body));
    assert.equal(body.project_id, project.id);
    assert.equal(body.kind, "notebook");
    assert.equal(body.payload.cells.length, 5);
    return Response.json({ object_id: id, owner_token: "test-owner", read_token: "test-read" });
  };
  try {
    const saved = await createPayrollNotebook(contracts, { player: "Player", salary: "Salary", example: "signed" }, new AbortController().signal);
    assert.equal(saved, id);
    assert.deepEqual(calls, ["POST /api/objects"]);
  } finally { globalThis.fetch = previous; }
});
test("a busy SQL provider can be cancelled before the dashboard is saved", async t => {
  window.history.replaceState({}, "", "/project?project=" + project.id);
  const controller = new AbortController();
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string) => {
    calls.push(new URL(input, window.location.href).pathname);
    return Response.json({ detail: "Too Many Requests" }, { status: 429, headers: { "Retry-After": "60" } });
  });
  const notices: number[] = [];
  const result = createPayrollNotebook(contracts, { player: "Player", salary: "Salary" }, controller.signal, seconds => {
    notices.push(seconds);
    if (seconds) controller.abort();
  });
  await assert.rejects(result, { name: "AbortError" });
  assert.deepEqual(notices, [60, 0]);
  assert.deepEqual(calls, ["/api/sql/rerun"]);
});

test("the host must confirm the selected version and project before a dashboard can be saved", async t => {
  const calls: string[] = [];
  let change: "project" | "revision" = "revision";
  t.mock.method(globalThis, "fetch", async (input: string) => {
    calls.push(new URL(input, window.location.href).pathname);
    if (change === "project") window.history.replaceState({}, "", "/project?project=" + "c".repeat(32));
    return Response.json({ ok: true, rows: {
      columns: ["USD millions"], rows: [{ "USD millions": 0.1 }],
      sources: [{ ...contracts, table: `src_${contracts.id}_v2`, revision: change === "revision" ? 3 : 2 }],
    } });
  });
  const create = () => createPayrollNotebook(contracts, { player: "Player", salary: "Salary" }, new AbortController().signal);
  window.history.replaceState({}, "", "/project?project=" + project.id);
  await assert.rejects(create(), /selected source version/);
  change = "project";
  await assert.rejects(create(), /project changed/);
  assert.deepEqual(calls, ["/api/sql/rerun", "/api/sql/rerun"]);
});
