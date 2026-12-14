import "./test-dom";
Object.assign(globalThis, { self: globalThis });
import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { DimeStream } from "./lib/dime-stream";
import { replayStream } from "./lib/replay";
import { StreamArtifacts } from "./components/site/harness/ArtifactsView";
import { SharedRankedBoardView } from "./components/dime/views/SharedRankedBoardView";
import { SharedFrame, SharedScenarioView, SharedTradeView } from "./components/dime/views/SharedScenarioView";
import { ComposerSections } from "./components/dime/ComposerSections";
process.env.DIME_REPLAY_PACE_MS = "0";

const NEVER_RENDER: { name: string; pattern: RegExp }[] = [
  { name: "object ids", pattern: /\bobj-[0-9a-f]{8,}\b/ },
  { name: "em-dashes", pattern: /—/ },
  { name: "nan/null/undefined literals", pattern: /\b(nan|null|undefined)\b/i },
  { name: "bare iso dates", pattern: /\b\d{4}-\d{2}-\d{2}\b/ },
  { name: "snake_case machine tokens", pattern: /\b[a-z]+_[a-z][a-z_]+\b/ },
  { name: "iso machine timestamps", pattern: /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/ },
  { name: "object-in-text leakage", pattern: /\[object Object\]/ },
  { name: "screaming machine enum keys", pattern: /\b(DVET-EXT|DRK-EXT|RK-2ND|rookie-maximum-extension|free_agency|ranked_board|cap_scenario|trade_draft|report_link)\b/ },
  { name: "via-grammar provenance", pattern: /\bvia (silver_\w+|salary_records|dime warehouse)/ },
  { name: "Source-prefix provenance grammar", pattern: /\bSource:\s/ },
  { name: "tool function references", pattern: /\b(get_trade_check|get_cap_scenario|rotation_check|get_trade_legality)\b/ },
];

function proseText(host: HTMLElement): string {
  const clone = host.cloneNode(true) as HTMLElement;
  const walker = host.ownerDocument.createTreeWalker(clone, 4);
  const standalone: Text[] = [];
  let node = walker.nextNode() as Text | null;
  while (node) {
    if ((node.textContent ?? "").trim() === "—") standalone.push(node);
    node = walker.nextNode() as Text | null;
  }
  for (const cell of standalone) cell.textContent = "";
  return clone.textContent ?? "";
}

function stripCitationDisambiguation(text: string): string {
  return text.replace(/\(([a-z][a-z0-9]*(?:_[a-z0-9]+)+)\)/g, "()");
}

function scanForNeverRender(host: HTMLElement, surface: string) {
  const text = stripCitationDisambiguation(proseText(host));
  for (const { name, pattern } of NEVER_RENDER) {
    const match = text.match(pattern);
    assert.equal(match, null, `${surface}: never-render invariant violated — ${name} rendered as ${JSON.stringify(match?.[0])} in context ${JSON.stringify(text.slice(Math.max(0, (match?.index ?? 0) - 40), (match?.index ?? 0) + 60))}`);
  }
}

async function renderInto(host: HTMLElement, node: React.ReactNode) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(host);
  await act(async () => root.render(<>{node}</>));
  return root;
}

test("generative replay catalog: no machine strings render through the stream artifact surface", async () => {
  const previous = process.env.NODE_ENV;
  Object.assign(process.env, { NODE_ENV: "development" });
  try {
    const stream = new DimeStream();
    await replayStream("generative", { onEvent: (type, data) => stream.handle(type, data), onDone: () => stream.finish(), onError: message => assert.fail(message) });
    const artifacts = stream.snapshot().artifacts;
    assert.ok(artifacts.length >= 10, "catalog should carry every artifact kind");
    const host = document.createElement("div");
    document.body.append(host);
    const root = await renderInto(host, <StreamArtifacts artifacts={artifacts} />);
    try {
      scanForNeverRender(host, "stream artifact catalog");
    } finally { await act(async () => root.unmount()); host.remove(); }
  } finally { Object.assign(process.env, { NODE_ENV: previous }); }
});

test("generative replay catalog: every artifact carries provenance access and a title or label", async () => {
  const previous = process.env.NODE_ENV;
  Object.assign(process.env, { NODE_ENV: "development" });
  try {
    const stream = new DimeStream();
    await replayStream("generative", { onEvent: (type, data) => stream.handle(type, data), onDone: () => stream.finish(), onError: message => assert.fail(message) });
    const artifacts = stream.snapshot().artifacts;
    const host = document.createElement("div");
    document.body.append(host);
    const root = await renderInto(host, <StreamArtifacts artifacts={artifacts} />);
    try {
      const text = host.textContent ?? "";
      assert.match(text, /Provenance/i, "provenance disclosure must be reachable from the artifact stack");
      for (const artifact of artifacts) {
        if (artifact.kind === "report_link") {
          assert.ok(artifact.title && artifact.title.length > 0, "report_link carries its object title, never the raw id");
        }
      }
    } finally { await act(async () => root.unmount()); host.remove(); }
  } finally { Object.assign(process.env, { NODE_ENV: previous }); }
});

test("recipient surfaces: conversion affordance present, no machine strings, humanized dates", async () => {
  const object = {
    kind: "ranked_board",
    title: "Test board",
    payload: {
      population: "draft" as const,
      season: "2026",
      entries: [
        { name: "Alex Example", tier: 1, note: "rim pressure" },
        { name: "Sam Sample", tier: 2 },
      ],
      tiers: [{ label: "franchise" }, { label: "starter" }],
    },
    updated_at: "2026-11-29T08:00:00Z",
  };
  const host = document.createElement("div");
  document.body.append(host);
  const root = await renderInto(host, <SharedRankedBoardView object={object} token="test-read-token" />);
  try {
    const text = host.textContent ?? "";
    assert.match(text, /fork/i, "recipient surface must carry the conversion affordance");
    scanForNeverRender(host, "ranked board recipient");
    assert.doesNotMatch(text, /2026-11-29T/, "machine timestamps never render; dates humanize");
    assert.match(text, /Nov 29, 2026/, "shared date renders humanized");
    assert.doesNotMatch(text, /draft big board.*draft/i, "population key never renders raw");
  } finally { await act(async () => root.unmount()); host.remove(); }
});

test("shared frame: conversion affordance and honest copy for every forkable kind", async () => {
  for (const kind of ["cap_scenario", "trade_scenario", "report", "ranked_board"] as const) {
    const host = document.createElement("div");
    document.body.append(host);
    const root = await renderInto(host, <SharedFrame fork={{ readToken: "tok", kind, payload: {} }}><div>content</div></SharedFrame>);
    try {
      const text = host.textContent ?? "";
      assert.match(text, /fork/i, `${kind}: recipient surface must carry the conversion affordance`);
      assert.match(text, /explore the workbench/i, `${kind}: the no-conversion path is offered honestly`);
      scanForNeverRender(host, `shared frame ${kind}`);
    } finally { await act(async () => root.unmount()); host.remove(); }
  }
});

test("worst-case replay: hostile data still renders within invariant bounds", async () => {
  const previous = process.env.NODE_ENV;
  Object.assign(process.env, { NODE_ENV: "development" });
  try {
    const stream = new DimeStream();
    await replayStream("worstcase", { onEvent: (type, data) => stream.handle(type, data), onDone: () => stream.finish(), onError: message => assert.fail(message) });
    const artifacts = stream.snapshot().artifacts;
    assert.ok(artifacts.length > 0, "worst-case catalog streams artifacts");
    const host = document.createElement("div");
    document.body.append(host);
    const root = await renderInto(host, <StreamArtifacts artifacts={artifacts} />);
    try {
      scanForNeverRender(host, "worst-case artifact catalog");
    } finally { await act(async () => root.unmount()); host.remove(); }
  } finally { Object.assign(process.env, { NODE_ENV: previous }); }
});

test("scenario recipient surface: conversion affordance, honest incomplete-data disclosure, no machine strings", async () => {
  const object = {
    kind: "cap_scenario",
    title: "Test scenario",
    payload: {
      team: "PHX",
      season: "2026-27",
      moves: [
        { kind: "signing" as const, label: "Alex Example", amount: 12000000, years: 2 },
        { kind: "waive" as const },
      ],
    },
    schema_version: 1,
    updated_at: "2026-11-29T08:00:00Z",
    archived: false,
  };
  const host = document.createElement("div");
  document.body.append(host);
  const root = await renderInto(host, <SharedScenarioView object={object} evaluation={null} token="tok" />);
  try {
    const text = host.textContent ?? "";
    assert.match(text, /fork/i, "scenario recipient must carry the conversion affordance");
    assert.match(text, /could not be evaluated live/i, "incomplete data carries its disclosure, never silent absence");
    scanForNeverRender(host, "scenario recipient");
    assert.match(text, /Nov 29, 2026/, "shared date renders humanized");
  } finally { await act(async () => root.unmount()); host.remove(); }
});

test("trade recipient surface: conversion affordance, honest unevaluated disclosure, no machine strings", async () => {
  const object = {
    kind: "trade_scenario",
    title: "Test trade",
    payload: {
      season: "2026-27",
      legs: [
        { from: "BOS", to: "PHX", players: ["Alex Example"] },
        { from: "PHX", to: "BOS", players: ["Sam Sample", "Jordan Fixture"] },
      ],
    },
    schema_version: 1,
    updated_at: "2026-11-29T08:00:00Z",
    archived: false,
  };
  const host = document.createElement("div");
  document.body.append(host);
  const root = await renderInto(host, <SharedTradeView object={object} evaluation={null} token="tok" />);
  try {
    const text = host.textContent ?? "";
    assert.match(text, /fork/i, "trade recipient must carry the conversion affordance");
    assert.match(text, /could not be evaluated live/i, "unevaluated trades disclose, never silent absence");
    scanForNeverRender(host, "trade recipient");
    assert.match(text, /Nov 29, 2026/, "shared date renders humanized");
    assert.match(text, /Alex Example/, "leg players render");
  } finally { await act(async () => root.unmount()); host.remove(); }
});

test("composer sections: chrome invariants — disclosure presence, conversion affordance, no machine strings", async () => {
  const sections = [
    {
      kind: "pin" as const,
      object_id: "obj-fixture00000000000000000000000000",
      note: "The midlevel path collapses if the apron holds.",
      since: "2026-01-01T00:00:00Z",
      captured: {
        title: "Boston hard-cap scenario",
        captured_at: "2026-01-02T10:00:00Z",
        object_kind: "cap_scenario",
        data: {},
      },
    },
    { kind: "text" as const, heading: "Why the apron matters", body: "Prose the recipient reads.", authored: "agent" as const },
  ];
  const payload = { intro: "Framing first.", sections };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = await renderInto(host, (
    <ComposerSections
      sections={sections as never}
      payload={payload as never}
      pinTitles={{ 0: "Boston hard-cap scenario" }}
      stalePins={{ 0: true }}
      commit={() => {}}
    />
  ));
  const text = proseText(host);
  assert.ok(text.includes("Frozen capture from"), "composer: frozen-capture disclosure must be present on captured pins");
  assert.ok(text.includes("edited since this section was added"), "composer: stale-pin honesty copy must render when the source moved");
  assert.ok(text.includes("drafted by the analyst"), "composer: agent-authored provenance must be disclosed");
  scanForNeverRender(host, "composer sections");
  await act(async () => root.unmount());
  host.remove();
});
