import { testDom } from "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import ScenarioSimulatorView from "./components/dime/views/ScenarioSimulatorView";

async function type(element: Element, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set! as (this: Element, value: string) => void;
  await act(async () => {
    setter.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 30));
  });
}

test("scenario simulator keeps partner state aligned when the base team changes", async () => {
  const dom = testDom;
  dom.window.history.replaceState({}, "", "/?tab=scenarios");
  dom.window.document.body.innerHTML = "<div id='root'></div>";
  Object.assign(globalThis, { localStorage: dom.window.localStorage, IS_REACT_ACT_ENVIRONMENT: true });
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ScenarioSimulatorView />));
    const selects = host.querySelectorAll("select");
    await act(async () => {
      selects[0].value = "DEN";
      selects[0].dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 30));
    });
    const fields = [...host.querySelectorAll("input")].filter(input => input.getAttribute("placeholder") === "Names separated by commas");
    await type(fields[0], "Nikola Jokic");
    await type(fields[1], "Jayson Tatum");
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent?.includes("Add move 1 of 3"))!.click());
    assert.doesNotMatch(host.textContent!, /Choose a different partner team/);
    assert.match(host.textContent!, /send Nikola Jokic/);
    assert.equal(host.querySelectorAll("select")[2].value, "ATL");
  } finally {
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
  }
});

test("scenario simulator initializes partner away from the team URL parameter", async () => {
  const dom = testDom;
  dom.window.history.replaceState({}, "", "/?tab=scenarios&team=DEN");
  dom.window.document.body.innerHTML = "<div id='root'></div>";
  Object.assign(globalThis, { localStorage: dom.window.localStorage, IS_REACT_ACT_ENVIRONMENT: true });
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ScenarioSimulatorView />));
    const selects = host.querySelectorAll("select");
    assert.equal(selects[0].value, "DEN");
    assert.equal(selects[2].value, "ATL");
    assert.equal([...selects[2].options].some(option => option.value === "DEN"), false);
  } finally {
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
  }
});
