import { testDom } from "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";

async function mount(onRun: (text: string) => void) {
  const dom = testDom;
  dom.window.document.body.innerHTML = "<div id='root'></div>";
  dom.window.localStorage.clear();
  Object.assign(globalThis, { localStorage: dom.window.localStorage, IS_REACT_ACT_ENVIRONMENT: true });
  const scrollCalls: number[] = [];
  const previousScroll = dom.window.HTMLElement.prototype.scrollIntoView;
  Object.assign(dom.window.HTMLElement.prototype, { scrollIntoView() { scrollCalls.push(Date.now()); } });
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ ok: true, objects: [] });
  const { default: WorkflowsPanel } = await import("./components/WorkflowsPanel");
  const root = createRoot(dom.window.document.getElementById("root")!);
  await act(async () => { root.render(<WorkflowsPanel onRun={onRun} />); await new Promise(resolve => setTimeout(resolve, 60)); });
  return {
    host: dom.window.document.getElementById("root")!,
    scrollCalls,
    cleanup: async () => {
      await act(async () => { root.unmount(); });
      globalThis.fetch = previousFetch;
      Object.assign(dom.window.HTMLElement.prototype, { scrollIntoView: previousScroll });
    },
  };
}

async function click(element: Element | undefined, wait = 90) { assert.ok(element); await act(async () => { (element as HTMLElement).click(); await new Promise(resolve => setTimeout(resolve, wait)); }); }

test("entering a workflow detail scrolls the view to the top, returning to the index does not reset it", async () => {
  const mounted = await mount(() => {});
  assert.equal(mounted.scrollCalls.length, 0, "the index view must not scroll on first render");
  const card = [...mounted.host.querySelectorAll("button")].find(candidate => candidate.textContent?.includes("Opponent scouting report"));
  await click(card, 120);
  assert.ok(mounted.scrollCalls.length >= 1, "entering the run view should scroll the detail into view");
  assert.match(mounted.host.textContent ?? "", /Set the context/);
  const callsAfterEnter = mounted.scrollCalls.length;
  const back = [...mounted.host.querySelectorAll("button")].find(candidate => candidate.textContent?.includes("All workflows"));
  await click(back, 120);
  assert.equal(mounted.scrollCalls.length, callsAfterEnter, "returning to the index must not scroll and lose the user's place");
  const other = [...mounted.host.querySelectorAll(".workflow-card")].find(candidate => candidate.querySelector("h3")?.textContent === "Player evaluation");
  await click(other, 120);
  assert.ok(mounted.scrollCalls.length > callsAfterEnter, "entering another workflow should scroll again");
  await mounted.cleanup();
});

test("the run form stays interactive across failed and passing validation", async () => {
  const requests: string[] = [];
  const mounted = await mount(text => requests.push(text));
  const card = [...mounted.host.querySelectorAll("button")].find(candidate => candidate.textContent?.includes("Opponent scouting report"));
  await click(card, 120);
  const submit = mounted.host.querySelector<HTMLButtonElement>("button[type=submit]")!;
  assert.equal(submit.disabled, true);
  assert.match(mounted.host.textContent ?? "", /required fields? left/);
  const selects = mounted.host.querySelectorAll("select");
  const view = testDom.window;
  await act(async () => { selects[0].value = "OKC"; selects[0].dispatchEvent(new view.Event("change", { bubbles: true })); await new Promise(resolve => setTimeout(resolve, 40)); });
  await act(async () => { selects[1].value = "OKC"; selects[1].dispatchEvent(new view.Event("change", { bubbles: true })); await new Promise(resolve => setTimeout(resolve, 40)); });
  assert.equal(submit.disabled, true, "same-team validation keeps the submit disabled");
  await act(async () => { selects[1].value = "DEN"; selects[1].dispatchEvent(new view.Event("change", { bubbles: true })); await new Promise(resolve => setTimeout(resolve, 40)); });
  assert.equal(submit.disabled, false);
  await click(submit, 120);
  assert.equal(requests.length, 1, "a valid submit runs the workflow exactly once");
  await mounted.cleanup();
});
