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

function mountHost(path: string) {
  const dom = testDom;
  dom.window.history.replaceState({}, "", path);
  dom.window.document.body.innerHTML = "<div id='root'></div>";
  dom.window.localStorage.clear();
  Object.assign(globalThis, { localStorage: dom.window.localStorage, IS_REACT_ACT_ENVIRONMENT: true });
  return { dom, host: dom.window.document.getElementById("root")! };
}

test("scenario simulator keeps partner state aligned when the base team changes", async () => {
  const { dom, host } = mountHost("/?tab=scenarios");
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
  const { dom, host } = mountHost("/?tab=scenarios&team=DEN");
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

test("scenario simulator realigns partner after hydrating an object team", async () => {
  const { dom, host } = mountHost("/?tab=scenarios&object=obj-scenario");
  dom.window.localStorage.setItem("dime_object_token:obj-scenario", "owner-token");
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    if (String(input).includes("/api/objects/obj-scenario")) {
      return Response.json({
        object_id: "obj-scenario",
        kind: "cap_scenario",
        title: "Denver scenario",
        payload: { team: "DEN", season: "2026-27", moves: [], groups: {}, surface: "scenario_simulator" },
        schema_version: 1,
        created_at: "2026-12-02T00:00:00Z",
        updated_at: "2026-12-02T00:00:00Z",
        archived: false,
        read_token: "read-token",
      });
    }
    return Response.json({ ok: true });
  };
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(<ScenarioSimulatorView />);
      await new Promise(resolve => setTimeout(resolve, 80));
    });
    const selects = host.querySelectorAll("select");
    assert.equal(selects[0].value, "DEN");
    assert.equal(selects[2].value, "ATL");
    assert.equal([...selects[2].options].some(option => option.value === "DEN"), false);
    const fields = [...host.querySelectorAll("input")].filter(input => input.getAttribute("placeholder") === "Names separated by commas");
    await type(fields[0], "Nikola Jokic");
    await type(fields[1], "Jayson Tatum");
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent?.includes("Add move 1 of 3"))!.click());
    assert.doesNotMatch(host.textContent!, /Choose a different partner team/);
  } finally {
    globalThis.fetch = previousFetch;
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
  }
});

test("scenario simulator rejects non-numeric years of service instead of serializing a silent null", async () => {
  const { dom, host } = mountHost("/?tab=scenarios");
  const root = createRoot(host);
  try {
    await act(async () => root.render(<ScenarioSimulatorView />));
    const selects = host.querySelectorAll("select");
    await act(async () => {
      selects[1].value = "signing";
      selects[1].dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 30));
    });
    const inputFor = (label: string) => [...host.querySelectorAll("label")].find(candidate => candidate.textContent?.includes(label))?.querySelector("input");
    await type(inputFor("Player")!, "Veteran Minimum");
    await type(inputFor("Year-one salary")!, "4.0");
    await type(inputFor("Years of service")!, "abc");
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent?.includes("Add move 1 of 3"))!.click());
    assert.match(host.textContent!, /whole number of years of service/);
    assert.doesNotMatch(host.textContent!, /sign Veteran Minimum/);
  } finally {
    await act(async () => root.unmount());
    dom.window.document.body.innerHTML = "";
  }
});
