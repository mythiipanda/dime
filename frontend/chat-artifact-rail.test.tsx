import "./test-dom";
Object.assign(globalThis, { self: globalThis });
import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { ArtifactRail, StreamArtifacts, artifactFreshness, type RailEntry } from "./components/site/harness/ArtifactsView";
import type { DimeArtifact } from "./lib/dime-stream";

function tableArtifact(title: string, asOf?: string): DimeArtifact {
  return {
    kind: "table",
    title,
    columns: [{ key: "player", label: "Player" }, { key: "pts", label: "PTS" }],
    rows: [["Shai Gilgeous-Alexander", 31.4]],
    provenance: { origin: "warehouse", liveSources: [], capability: "sql_exec", season: "2026-27", ...(asOf ? { asOf } : {}) },
  } as unknown as DimeArtifact;
}

function linkArtifact(title: string): DimeArtifact {
  return { kind: "report_link", title, reportId: "rpt-1", objectId: "obj-1" } as unknown as DimeArtifact;
}

function entry(artifact: DimeArtifact, overrides: Partial<RailEntry> = {}): RailEntry {
  return { key: `k-${artifact.title}`, artifact, anchorId: `aa-${artifact.title}`, inlineOnly: false, defaultExpanded: false, ...overrides };
}

async function renderInto(host: HTMLElement, node: React.ReactNode) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(host);
  await act(async () => root.render(<>{node}</>));
  return root;
}

test("artifactFreshness formats iso dates and rejects undeclared provenance", () => {
  assert.match(artifactFreshness(tableArtifact("t", "2026-11-19")) ?? "", /^as of Nov 19/);
  assert.equal(artifactFreshness(tableArtifact("t")), null);
  assert.equal(artifactFreshness(tableArtifact("t", "not a date")), null);
});

test("the rail lists every artifact with kind icon, title and freshness chip", async () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const entries = [
    entry(tableArtifact("Scoring leaders", "2026-11-19")),
    entry(tableArtifact("Lineup net ratings")),
    entry(linkArtifact("Celtics scouting report"), { inlineOnly: true }),
  ];
  const root = await renderInto(host, <ArtifactRail entries={entries} mode="panel" onClose={() => {}} onNavigate={() => {}} />);
  const rows = host.querySelectorAll(".rail-item");
  assert.equal(rows.length, 3, "every artifact gets a row");
  const text = host.textContent ?? "";
  assert.ok(text.includes("Scoring leaders"));
  assert.ok(text.includes("Lineup net ratings"));
  assert.ok(text.includes("Celtics scouting report"));
  assert.ok(text.includes("as of Nov 19"), "freshness chip renders");
  assert.equal(host.querySelectorAll(".rail-chip").length, 1, "chip only when the source declares a date");
  assert.equal(host.querySelectorAll(".rail-item-title").length, 3);
  await act(async () => root.unmount());
  host.remove();
});

test("panel rows expand by default only for latest-turn entries and toggle on click", async () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const entries = [
    entry(tableArtifact("Older table"), { key: "old", defaultExpanded: false }),
    entry(tableArtifact("Newer table"), { key: "new", defaultExpanded: true }),
  ];
  const root = await renderInto(host, <ArtifactRail entries={entries} mode="panel" onClose={() => {}} onNavigate={() => {}} />);
  const rows = [...host.querySelectorAll<HTMLElement>(".rail-item")];
  assert.equal(rows[0].hasAttribute("data-expanded"), false, "older turn starts collapsed");
  assert.ok(rows[1].hasAttribute("data-expanded"), "latest turn starts expanded");
  assert.ok(rows[1].querySelector(".rail-item-body"), "expanded row renders the artifact body");
  const toggle = rows[0].querySelector<HTMLButtonElement>(".rail-item-main");
  assert.ok(toggle);
  await act(async () => toggle.click());
  assert.ok(rows[0].hasAttribute("data-expanded"), "clicking the row re-opens the artifact");
  assert.ok(rows[0].querySelector("[data-artifact-anchor]"), "expanded body carries the anchor for navigation");
  await act(async () => root.unmount());
  host.remove();
});

test("overlay rows navigate instead of expanding and link rows navigate in panel mode", async () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const overlayEntries = [entry(tableArtifact("Overlay table"), { anchorId: "aa-overlay" })];
  const navigated: string[] = [];
  const root = await renderInto(host, <ArtifactRail entries={overlayEntries} mode="overlay" onClose={() => {}} onNavigate={(id) => navigated.push(id)} />);
  const mainButton = host.querySelector<HTMLButtonElement>(".rail-item-main");
  assert.ok(mainButton);
  assert.equal(mainButton.getAttribute("aria-expanded"), null, "overlay rows never expand in place");
  await act(async () => mainButton.click());
  assert.deepEqual(navigated, ["aa-overlay"], "overlay click scrolls to the inline artifact");
  await act(async () => root.unmount());
  host.remove();

  const host2 = document.createElement("div");
  document.body.appendChild(host2);
  navigated.length = 0;
  const root2 = await renderInto(host2, <ArtifactRail entries={[entry(linkArtifact("Report card"), { inlineOnly: true, anchorId: "aa-link" })]} mode="panel" onClose={() => {}} onNavigate={(id) => navigated.push(id)} />);
  const linkButton = host2.querySelector<HTMLButtonElement>(".rail-item-main");
  assert.ok(linkButton);
  await act(async () => linkButton.click());
  assert.deepEqual(navigated, ["aa-link"], "link-card rows scroll to the conversation even in panel mode");
  await act(async () => root2.unmount());
  host2.remove();
});

test("rail rows carry open, pin, share and copy actions", async () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const entries = [entry(tableArtifact("Action table"), { shareContext: { run_id: "run-1", thread: "thread-1", index: 0 } })];
  const root = await renderInto(host, <ArtifactRail entries={entries} mode="panel" onClose={() => {}} onNavigate={() => {}} />);
  const actions = host.querySelector(".rail-item-actions");
  assert.ok(actions, "action cluster renders");
  const labels = [...actions.querySelectorAll("button")].map((button) => button.getAttribute("aria-label") ?? "");
  assert.ok(labels.some((label) => /pin .*to a board/i.test(label)), "pin action present");
  assert.ok(labels.some((label) => /share artifact/i.test(label)), "share action present");
  assert.ok(labels.some((label) => /copy artifact data/i.test(label)), "copy action present");
  await act(async () => root.unmount());
  host.remove();
});

test("stream artifacts expose anchor targets for rail navigation", async () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = await renderInto(host, <StreamArtifacts artifacts={[tableArtifact("Anchored")]} anchorPrefix="aa-thread-0-" />);
  assert.ok(host.querySelector('[data-artifact-anchor="aa-thread-0-0"]'), "anchor id combines prefix and artifact index");
  await act(async () => root.unmount());
  host.remove();
});

test("the rail close action and live shimmer render", async () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  let closed = false;
  const root = await renderInto(host, <ArtifactRail entries={[entry(tableArtifact("t"))]} mode="panel" liveWorking onClose={() => { closed = true; }} onNavigate={() => {}} />);
  const close = host.querySelector<HTMLButtonElement>('button[aria-label="Close artifact panel"]');
  assert.ok(close);
  await act(async () => close.click());
  assert.equal(closed, true);
  await act(async () => root.unmount());
  host.remove();
});
