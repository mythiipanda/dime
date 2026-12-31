import "./test-dom";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { SpreadsheetWorkspace } from "./components/analysis/SpreadsheetWorkspace";
import { SelectionContext } from "./components/shell/ToolAgent";
import type { SourceSnapshot } from "./lib/integrations";
import type { ViewContext } from "./lib/view-context";

const project = "a".repeat(32);
const first: SourceSnapshot = {
  id: "b".repeat(32), project_id: project, kind: "csv", title: "Opening roster", url: null, selection: "",
  revision: 1, created_at: "2026-01-01", updated_at: "2026-01-01", row_count: 2,
  columns: ["Player", "Salary (USD)"], rows: [
    { Player: "Ana Pérez", "Salary (USD)": 200.25 }, { Player: "Yuri", "Salary (USD)": 25 },
  ],
};
const latest = { ...first, title: "Revised roster", revision: 2 };

function workspace(t: TestContext, summary = latest, snapshot = first) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.localStorage.setItem("dime_client", "anon:imports-test");
  window.sessionStorage.clear();
  window.history.replaceState({}, "", "/cap?project=" + project);
  document.body.innerHTML = "<main></main>";
  const root = createRoot(document.querySelector("main")!);
  const requests: unknown[] = [];
  const contexts: (ViewContext | undefined)[] = [];
  const previous = globalThis.fetch;
  globalThis.fetch = async (_, init) => {
    const request = JSON.parse(String(init?.body));
    if (request.action === "list") return Response.json({ sources: [summary] });
    requests.push(request);
    return Response.json({ source: snapshot });
  };
  t.after(async () => {
    globalThis.fetch = previous;
    await act(async () => root.unmount());
    window.sessionStorage.clear();
  });
  async function open(revision: string | null, tab: "cap" | "compare" = "cap") {
    await act(async () => root.render(<SelectionContext.Provider value={selection => contexts.push(selection)}>
      <SpreadsheetWorkspace key={tab + revision} tab={tab} projectId={project}
        sourceId={revision === null ? null : first.id} revision={revision} />
    </SelectionContext.Provider>));
    return document.body.textContent ?? "";
  }
  return { open, requests, contexts };
}

test("choosing a new example withdraws stale player rows and Ask context until the request settles", async t => {
  const { open, contexts } = workspace(t);
  await open("1", "compare");
  const row = () => document.querySelector<HTMLInputElement>('[aria-label="Compare Ana Pérez"]');
  await act(async () => row()!.click());
  assert.deepEqual(contexts.at(-1)?.entities.selected, ["Ana Pérez"]);
  const pending = Promise.withResolvers<Response>();
  globalThis.fetch = () => pending.promise;
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-labelledby^="active-spreadsheet"]')!.click());
  const example = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(item => item.textContent === "Use Finals box score");
  await act(async () => example!.click());
  assert.equal(!!row(), false);
  assert.equal(contexts.at(-1), undefined);
  assert.ok(document.querySelector('[role="status"][aria-label="Loading spreadsheet"]'));
  await act(async () => pending.resolve(new Response(null, { status: 502 })));
  assert.ok(row()?.checked);
  assert.deepEqual(contexts.at(-1)?.entities.selected, ["Ana Pérez"]);
  assert.match(document.body.textContent!, /Couldn’t add the example/);
});

test("an unusable replacement does not hide a pinned or remembered prior sheet in either tool", async t => {
  const { open, requests, contexts } = workspace(t, { ...latest, columns: ["Player"] });
  for (const tab of ["cap", "compare"] as const) {
    for (const revision of ["1", null]) {
      const content = await open(revision, tab);
      assert.match(content, /v1 · Opening roster/);
      assert.match(content, /Ana Pérez/);
      assert.match(content, /View version 2 in Sources/);
      assert.equal(contexts.at(-1)?.entities.table, `src_${first.id}_v1`);
    }
  }
  assert.deepEqual(requests, Array(4).fill({ action: "get", id: first.id, revision: 1 }));
});

test("invalid version links keep the spreadsheet picker blank and require an explicit recovery", async t => {
  const { open, requests } = workspace(t);
  for (const revision of ["1.0", "01", "1e0", "0x1", "0", "99"]) {
    const content = await open(revision);
    assert.match(content, /version is unavailable/);
    assert.match(content, /Choose a spreadsheet/);
    assert.doesNotMatch(content, /Revised roster|Opening roster/);
  }
  assert.deepEqual(requests, []);
  const button = [...document.querySelectorAll("button")].find(node => node.textContent === "Use version 2");
  assert.ok(button);
  await act(async () => button.click());
  assert.equal(new URL(window.location.href).searchParams.get("sourceRevision"), "2");
});

test("a matching source ID from another project is never loaded", async t => {
  const { open, requests } = workspace(t, { ...latest, project_id: "c".repeat(32) });
  assert.match(await open("1"), /version is unavailable/);
  assert.deepEqual(requests, []);
});

test("a response for the wrong revision never populates the planner or its context", async t => {
  const { open, contexts } = workspace(t, latest, latest);
  const content = await open("1");
  assert.match(content, /Couldn’t load the selected version/);
  assert.doesNotMatch(content, /Ana Pérez/);
  assert.equal(contexts.at(-1), undefined);
});

test("a restored Excel comparison uses the chosen percentage scale for the visible gap and agent selection", async t => {
  const snapshot: SourceSnapshot = {
    ...first, kind: "xlsx", columns: ["Player", "FG%"],
    rows: [{ Player: "A", "FG%": 0.30 }, { Player: "B", "FG%": 0.303 }],
  };
  const { open, contexts } = workspace(t, snapshot, snapshot);
  const key = `dime.analysis:${project}:${first.id}:1:`;
  window.sessionStorage.setItem(key + "ranking", JSON.stringify({
    label: "Player", metric: "FG%", percentage: "fraction", order: "Highest", search: "", limit: 10, page: 0, filters: [],
  }));
  window.sessionStorage.setItem(key + "comparison", JSON.stringify(["A", "B"]));
  assert.match(await open("1", "compare"), /0\.3 percentage points/);
  assert.match(String(contexts.at(-1)?.entities.selection_sql), /"FG%" \* 100/);
  const remove = document.querySelector<HTMLButtonElement>('button[aria-label="Remove A"]')!;
  remove.focus();
  await act(async () => remove.click());
  assert.equal(document.activeElement?.getAttribute("aria-label"), "Remove B");
  const clear = [...document.querySelectorAll("button")].find(node => node.textContent === "Clear")!;
  clear.focus();
  await act(async () => clear.click());
  assert.equal(document.activeElement?.getAttribute("aria-label"), "Compare B");
});

test("changing to an incomplete metric preserves both selected players without passing a different ranking to Ask", async t => {
  const snapshot: SourceSnapshot = {
    ...first, kind: "xlsx", columns: ["Player", "Points", "FT%"], row_count: 3,
    rows: [{ Player: "Léa", Points: 15, "FT%": 0 }, { Player: "Jia", Points: 17, "FT%": null },
      { Player: "Mía", Points: 21, "FT%": 0.75 }],
  };
  const { open, contexts } = workspace(t, snapshot, snapshot);
  const key = `dime.analysis:${project}:${first.id}:1:`;
  window.sessionStorage.setItem(key + "ranking", JSON.stringify({
    label: "Player", metric: "FT%", percentage: "fraction", order: "Highest", search: "", limit: 10, page: 0, filters: [],
  }));
  window.sessionStorage.setItem(key + "comparison", JSON.stringify(["Léa", "Jia"]));
  await open("1", "compare");
  const comparison = document.querySelector('[aria-label="Comparison"]');
  assert.ok(comparison);
  assert.match(comparison.textContent!, /Missing FT% for Jia/);
  assert.doesNotMatch(comparison.textContent!, /difference|NaN|Mía/);
  const values = [...comparison.querySelectorAll("td")].map(cell => cell.textContent);
  assert.deepEqual(values, ["0%", "—", "15", "17"]);
  assert.deepEqual(contexts.at(-1)?.entities.selected, ["Léa", "Jia"]);
  assert.equal(contexts.at(-1)?.entities.selection_sql, undefined);
  async function rankBy(metric: string) {
    const label = [...document.querySelectorAll("span")].find(item => item.textContent === "Rank by")!;
    await act(async () => label.parentElement!.querySelector("button")!.click());
    const options = document.querySelectorAll<HTMLButtonElement>('[role="option"]');
    await act(async () => [...options].find(item => item.textContent === metric)!.click());
  }
  await rankBy("Points");
  assert.match(comparison.textContent!, /Points difference · 2/);
  assert.match(String(contexts.at(-1)?.entities.selection_sql), /"Player" IN \('Léa', 'Jia'\)/);
  await rankBy("FT%");
  assert.match(comparison.textContent!, /Missing FT% for Jia/);
  assert.equal(contexts.at(-1)?.entities.selection_sql, undefined);
  const remove = comparison.querySelector<HTMLButtonElement>('button[aria-label="Remove Jia"]')!;
  await act(async () => remove.click());
  assert.deepEqual(contexts.at(-1)?.entities.selected, ["Léa"]);
  assert.match(String(contexts.at(-1)?.entities.selection_sql), /"Player" IN \('Léa'\)/);
});
