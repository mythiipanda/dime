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
