import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

test("warehouse shot handoff round-trips a valid player and consumes exactly once", async () => {
  const dom = new JSDOM("", { url: "http://localhost/" });
  Object.assign(globalThis, { window: dom.window, sessionStorage: dom.window.sessionStorage, CustomEvent: dom.window.CustomEvent });
  const { navigateToWarehouseShotChart, consumeWarehouseShotHandoff } = await import("./lib/warehouse-handoff");
  let navigated = false;
  window.addEventListener("dime:navigate", () => {
    navigated = true;
  });
  navigateToWarehouseShotChart("P.J. Washington");
  assert.equal(navigated, true);
  assert.deepEqual(consumeWarehouseShotHandoff(), { player: "P.J. Washington" });
  assert.equal(consumeWarehouseShotHandoff(), null);
});

test("malformed warehouse shot handoffs are rejected rather than half-applied", async () => {
  const dom = new JSDOM("", { url: "http://localhost/" });
  Object.assign(globalThis, { window: dom.window, sessionStorage: dom.window.sessionStorage });
  const { consumeWarehouseShotHandoff } = await import("./lib/warehouse-handoff");
  window.sessionStorage.setItem("dime_warehouse_shot_handoff_v1", "not json");
  assert.equal(consumeWarehouseShotHandoff(), null);
  window.sessionStorage.setItem("dime_warehouse_shot_handoff_v1", JSON.stringify({ player: "" }));
  assert.equal(consumeWarehouseShotHandoff(), null);
  window.sessionStorage.setItem("dime_warehouse_shot_handoff_v1", JSON.stringify({ player: 42 }));
  assert.equal(consumeWarehouseShotHandoff(), null);
});
