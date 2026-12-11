import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { artifactFreshness } from "./components/dime/ArtifactShell";
import { SyncStatus } from "./components/ds/SyncStatus";

test("artifact freshness promotes the snapshot and warehouse revision", () => {
  const freshness = artifactFreshness({
    origin: "warehouse",
    warehouseId: "abcdef1234567890",
    asOf: "2025-11-28T12:00:00Z",
    liveSources: [],
  });
  assert.equal(freshness.label, "as of Nov 28 · warehouse rabcdef1");
  assert.equal(freshness.title, "As of: 2025-11-28T12:00:00Z\nWarehouse: abcdef1234567890");
});

test("artifact freshness keeps mixed evidence honest", () => {
  const freshness = artifactFreshness({
    origin: "mixed",
    liveSources: [],
    evidence: [
      { label: "one", provenance: { origin: "warehouse", warehouseId: "r1", asOf: "2025-11-27", liveSources: [] } },
      { label: "two", provenance: { origin: "warehouse", warehouseId: "r2", asOf: "2025-11-28", liveSources: [] } },
    ],
  });
  assert.equal(freshness.label, "as of multiple snapshots · warehouse multiple revisions");
});

test("artifact freshness stays silent when the source does not declare it", () => {
  const freshness = artifactFreshness({ origin: "undeclared", liveSources: [] });
  assert.equal(freshness.label, null);
  assert.match(freshness.title, /does not report/);
});

test("sync status renders each state as a dot with words", () => {
  for (const [state, label, dot] of [
    ["synced", "synced", "bg-green"],
    ["syncing", "syncing", "bg-accent"],
    ["session-only", "session-only", "bg-orange"],
    ["save-failed", "save failed", "bg-red"],
  ] as const) {
    const html = renderToStaticMarkup(<SyncStatus state={state} />);
    assert.ok(html.includes(label), html);
    assert.ok(html.includes(dot), html);
  }
});
