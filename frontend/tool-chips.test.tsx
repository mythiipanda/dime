import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { ToolChips } from "./components/ds/ToolChips";
import type { ToolState } from "./lib/dime-stream";

async function renderChips(tools: ToolState[], busy: boolean) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ToolChips busy={busy} tools={tools} startedAt={Date.now()} />));
  return { host, root };
}

test("tool chrome hides SQL payloads and internal error detail while keeping human state", async () => {
  const tools: ToolState[] = [
    {
      key: "run-1",
      name: "sql_exec",
      label: "Querying warehouse",
      status: "running",
      args: ["season=2025-26", "tables=silver_hist_shots", "sql=SELECT player, pts FROM silver_hist_shots WHERE season = '2025-26'"],
    },
    {
      key: "run-2",
      name: "standings",
      label: "Pulled standings",
      status: "fail",
      rows: 0,
      error: "Binder Error: table silver_standings does not exist",
    },
  ];
  const { host, root } = await renderChips(tools, true);
  try {
    const text = host.textContent ?? "";
    assert.match(text, /Querying warehouse/);
    assert.match(text, /Pulled standings/);
    assert.match(text, /season=2025-26/);
    assert.match(text, /tables=silver_hist_shots/);
    assert.match(text, /Failed/);
    assert.doesNotMatch(text, /SELECT player, pts/);
    assert.doesNotMatch(text, /Binder Error/);
    assert.doesNotMatch(text, /does not exist/);
    assert.equal(host.querySelector(".tool-chip-sql"), null);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

function chipTrigger(host: HTMLElement): HTMLButtonElement | null {
  return host.querySelector("[aria-expanded]") as HTMLButtonElement | null;
}

test("busy with no lookup yet renders one plain Working line — no expander, no placeholder, no Running status", async () => {
  const { host, root } = await renderChips([], true);
  try {
    assert.equal(chipTrigger(host), null, "no expandable trigger before details exist");
    const region = host.querySelector(".tool-chips")!;
    assert.match(region.textContent ?? "", /Working/);
    assert.doesNotMatch(region.textContent ?? "", /Running/, "no duplicate Running status on the line");
    assert.equal(host.querySelector(".tool-chips-empty"), null, "placeholder card removed entirely");
    assert.doesNotMatch(host.textContent ?? "", /choosing which data/, "placeholder copy gone");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test("busy with an active lookup names the lookup on the line and expands for details on tap", async () => {
  const tools: ToolState[] = [
    { key: "run-1", name: "sql_exec", label: "Querying warehouse", status: "running", args: ["season=2026-27"] },
  ];
  const { host, root } = await renderChips(tools, true);
  try {
    const trigger = chipTrigger(host)!;
    const title = trigger.querySelector(".font-medium")!;
    const titleText = title.textContent ?? "";
    const verbatim = "Querying warehouse, season=2026-27";
    assert.ok(titleText.includes(verbatim), "the lookup label renders verbatim with its first argument");
    assert.ok(titleText.split(verbatim).every(piece => piece === ""), "the title is solely the verbatim label — no added prefix (animation layers may repeat it)");
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    await act(async () => trigger.click());
    assert.equal(chipTrigger(host)!.getAttribute("aria-expanded"), "true", "tap expands for details");
    assert.match(host.textContent ?? "", /season=2026-27/, "expanded details list the lookup");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test("success collapses the line while failures stay visible", async () => {
  const okTools: ToolState[] = [
    { key: "run-1", name: "sql_exec", label: "Querying warehouse", status: "ok", rows: 12, ms: 340 },
  ];
  const ok = await renderChips(okTools, false);
  try {
    const trigger = chipTrigger(ok.host)!;
    assert.match(trigger.textContent ?? "", /Made 1 data lookup/);
    assert.equal(trigger.getAttribute("aria-expanded"), "false", "collapsed on success");
  } finally {
    await act(async () => ok.root.unmount());
    ok.host.remove();
  }
  const failTools: ToolState[] = [
    { key: "run-1", name: "sql_exec", label: "Querying warehouse", status: "ok", rows: 12, ms: 340 },
    { key: "run-2", name: "standings", label: "Pulled standings", status: "fail", rows: 0 },
  ];
  const fail = await renderChips(failTools, false);
  try {
    const trigger = chipTrigger(fail.host)!;
    assert.equal(trigger.getAttribute("aria-expanded"), "true", "failures keep the details visible");
    assert.match(fail.host.textContent ?? "", /Pulled standings/);
    assert.match(fail.host.textContent ?? "", /Failed/);
  } finally {
    await act(async () => fail.root.unmount());
    fail.host.remove();
  }
});
