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
    const verbatim = "Querying warehouse";
    assert.ok(titleText.includes(verbatim), "the lookup label renders verbatim");
    assert.ok(!titleText.includes("season=2026-27"), "no raw arguments in the summary");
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

test("success stays collapsed and failure details open on demand", async () => {
  const okTools: ToolState[] = [
    { key: "run-1", name: "sql_exec", label: "Querying warehouse", status: "ok", rows: 12, ms: 340 },
  ];
  const ok = await renderChips(okTools, false);
  try {
    const trigger = chipTrigger(ok.host)!;
    assert.match(trigger.textContent ?? "", /1 lookup/, "count-first compact summary");
    assert.doesNotMatch(trigger.textContent ?? "", /Made .* data lookup/, "narration copy gone");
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
    assert.equal(trigger.getAttribute("aria-expanded"), "false", "partial failure stays closed by default — the line surfaces the gap");
    assert.match(trigger.textContent ?? "", /Standings failed/, "failure surfaced in the summary line");
    assert.match(trigger.textContent ?? "", /1 other lookup completed/, "success count beside the failure");
    await act(async () => trigger.click());
    assert.equal(chipTrigger(fail.host)!.getAttribute("aria-expanded"), "true", "details open on demand");
    assert.match(fail.host.textContent ?? "", /Pulled standings/);
    assert.match(fail.host.textContent ?? "", /Failed/);
  } finally {
    await act(async () => fail.root.unmount());
    fail.host.remove();
  }
});

test("one partial failure reads exactly like the spec line and a stopped stream reads as interrupted", async () => {
  const tools: ToolState[] = [
    { key: "run-1", name: "sql_exec", label: "Querying warehouse", status: "ok", rows: 12, ms: 340 },
    { key: "run-2", name: "web_search", label: "Searched the web", status: "fail", rows: 0, error: "provider timeout" },
    { key: "run-3", name: "web_search", label: "Searched the web", status: "ok", rows: 5, ms: 900 },
    { key: "run-4", name: "sql_exec", label: "Querying warehouse", status: "ok", rows: 4, ms: 200 },
    { key: "run-5", name: "sql_exec", label: "Querying warehouse", status: "ok", rows: 8, ms: 410 },
    { key: "run-6", name: "sql_exec", label: "Querying warehouse", status: "ok", rows: 2, ms: 150 },
  ];
  const { host, root } = await renderChips(tools, false);
  try {
    const trigger = chipTrigger(host)!;
    assert.match(trigger.textContent ?? "", /Web search failed, 5 other lookups completed/, "exact partial-failure line");
    assert.doesNotMatch(trigger.textContent ?? "", /provider timeout/, "no raw error detail in the summary");
    assert.doesNotMatch(trigger.textContent ?? "", /sql=|SELECT/i, "no SQL or raw arguments in the summary");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }

  const stopped: ToolState[] = [
    { key: "run-1", name: "sql_exec", label: "Querying warehouse", status: "ok", rows: 12, ms: 340 },
    { key: "run-2", name: "sql_exec", label: "Querying warehouse", status: "running" },
  ];
  const interrupted = await renderChips(stopped, false);
  try {
    const trigger = chipTrigger(interrupted.host)!;
    assert.match(trigger.textContent ?? "", /Interrupted/, "stopped stream reads as interrupted");
    assert.match(trigger.textContent ?? "", /1 lookup completed/, "completed count beside interruption");
  } finally {
    await act(async () => interrupted.root.unmount());
    interrupted.host.remove();
  }
});

test("durations fold into the summary line in compact form", async () => {
  const tools: ToolState[] = [
    { key: "run-1", name: "sql_exec", label: "Querying warehouse", status: "ok", rows: 12, ms: 340 },
    { key: "run-2", name: "sql_exec", label: "Querying warehouse", status: "ok", rows: 4, ms: 900 },
  ];
  const { host, root } = await renderChips(tools, false);
  try {
    assert.match(chipTrigger(host)!.textContent ?? "", /2 lookups/);
    await act(async () => root.render(<ToolChips busy={false} tools={tools} durationMs={7000} />));
    const trigger = chipTrigger(host)!;
    assert.match(trigger.textContent ?? "", /2 lookups, 7s/, "count and compact duration on one line");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
test("the live clock announces minutes and seconds with matching units", async t => {
  const start = Date.now();
  t.mock.method(Date, "now", () => start + 61_000);
  const { host, root } = await renderChips([], false);
  try {
    await act(async () => root.render(<ToolChips busy tools={[]} startedAt={start} />));
    const clock = host.querySelector('[aria-label="1 minute 1 second elapsed"]');
    assert.equal(clock?.textContent, "1:01");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
