import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { PayrollCard } from "./components/dime/views/trades/PayrollCard";

test("partial payroll renders as a floor rather than a false exact total", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  await act(async () => root.render(React.createElement(PayrollCard, {
    abbr: "NYK",
    setInventory: () => undefined,
    payroll: {
      before: 217.948756,
      after: 216.83804,
      beforeFloor: true,
      afterFloor: true,
      out: 20.92376,
      allowed: 20.92376,
      rule: "standard TPE matching",
      needed: 19.813044,
      apron1: true,
      apron2: false,
      tpeCreation: null,
    },
  })));
  const text = host.textContent ?? "";
  assert.ok(text.includes("$217.9M+ → $216.8M+"), "known payroll bounds carry floor markers");
  assert.ok(text.includes("payroll floor"), "the payroll label names the basis");
  assert.equal(text.includes("$0.0M"), false, "missing payroll is never coerced to zero");
  await act(async () => root.unmount());
  dom.window.close();
});
