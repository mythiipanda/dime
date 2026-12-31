import test from "node:test";
import assert from "node:assert/strict";
import { buildReportDraftExport, buildReportExport } from "./report-export";
import { artifactBlocks, exportDocumentHtml, exportDocumentMarkdown } from "./export-document";
import type { SharedReportObject } from "./shared";
import type { DimeArtifact } from "./dime-stream";
import { tradeVerdictFixture, capSummaryFixture } from "./generative-fixture";

function report(overrides: Partial<SharedReportObject> = {}): SharedReportObject {
  return {
    kind: "report",
    title: "Week 12 brief",
    payload: {
      season: "2026-27",
      intro: "Two constructions worth your time.",
      sections: [
        { kind: "text", heading: "Context", body: "First paragraph.\n\nSecond paragraph." },
        {
          kind: "pin",
          object_id: "obj-cap",
          note: "the cleanest version",
          captured: {
            object_id: "obj-cap",
            kind: "cap_scenario",
            title: "OKC cap pivot",
            payload: { team: "OKC", season: "2026-27", moves: [{ kind: "signing", label: "Wingspan Wing", amount: 12000000 }, { kind: "waive", player: "Dead Money" }] },
            captured_at: "2026-11-20T00:00:00.000Z",
          },
        },
        {
          kind: "pin",
          object_id: "obj-trade",
          captured: {
            object_id: "obj-trade",
            kind: "trade_scenario",
            title: "Three-teamer",
            payload: { season: "2026-27", legs: [{ from: "BOS", players: ["Jayson Tatum"], picks: [{ year: 2027, round: 1 }] }, { from: "OKC", players: "Chet Holmgren" }] },
            captured_at: "2026-11-20T00:00:00.000Z",
            archived: true,
          },
        },
      ],
    },
    schema_version: 1,
    updated_at: "2026-11-21T00:00:00.000Z",
    archived: false,
    pinned: true,
    pinned_at: "2026-11-21T00:00:00.000Z",
    newer_exists: true,
    warehouse_moved: true,
    ...overrides,
  };
}

test("local draft export preserves captured pins and distinguishes links without embedding their IDs", () => {
  const { payload } = report();
  const doc = buildReportDraftExport("My draft", {
    ...payload,
    sections: [...payload.sections, { kind: "pin", object_id: "private-id", note: "Check the original." }],
  }, { 3: "Linked sheet" });
  assert.equal(doc.subtitle, "Report draft · 2026-27");
  assert.deepEqual(doc.blocks.map(block => block.heading), ["Introduction", "Context", "OKC cap pivot", "Three-teamer", "Linked sheet"]);
  const html = exportDocumentHtml(doc);
  assert.match(html, /Wingspan Wing/);
  assert.match(html, /Check the original\./);
  assert.match(html, /does not include a copy/);
  assert.doesNotMatch(html, /private-id|obj-cap|shared 2026/);
});

test("export compiles text, cap and trade sections from the capture", () => {
  const doc = buildReportExport(report());
  const md = exportDocumentMarkdown(doc);
  assert.match(md, /# Week 12 brief/);
  assert.match(md, /2026-27 · shared Nov 21, 2026/);
  assert.match(md, /## Context/);
  assert.match(md, /First paragraph\./);
  assert.match(md, /Second paragraph\./);
  assert.match(md, /## OKC cap pivot/);
  assert.match(md, /the cleanest version/);
  assert.match(md, /sign Wingspan Wing/);
  assert.match(md, /waive Dead Money/);
  assert.match(md, /captured Nov 20, 2026/);
  assert.match(md, /## Three-teamer/);
  assert.match(md, /1\. BOS sends Jayson Tatum · 2027 R1/);
  assert.match(md, /2\. OKC sends Chet Holmgren/);
  assert.match(md, /archived after the capture/);
});

test("capture disclosure rides the export verbatim including warehouse-moved and editing admissions", () => {
  const doc = buildReportExport(report());
  assert.ok(
    doc.subtitle.includes("captured Nov 21, 2026 · the author has continued editing since this capture · the warehouse has been updated since this capture; the figures are the capture's, not current"),
    `subtitle missing verbatim disclosure: ${doc.subtitle}`,
  );
  const html = exportDocumentHtml(doc);
  assert.ok(html.includes("the warehouse has been updated since this capture"), "html carries the admission");
});

test("Markdown and printable reports preserve captured terms, source rows, figures and verdicts", () => {
  const r = report();
  r.payload.sections = [tradeVerdictFixture, capSummaryFixture].map((artifact, index) => ({
    kind: "pin", object_id: `obj-${index}`, note: "Review the terms",
    captured: {
      object_id: `obj-${index}`, kind: "artifact_ref", title: artifact.title, captured_at: r.updated_at,
      payload: { artifact, evidence: [{ ref: "fictional-ref", tool: "get_trade_legality", rows: [{ team: "DAL", salary: 24600000 }], meta: { season: "2026-27" } }] },
    },
  }));
  const doc = buildReportExport(r);
  for (const content of [exportDocumentMarkdown(doc), exportDocumentHtml(doc)]) {
    for (const term of ["Review the terms", "Not legal as constructed", "first apron hard cap", "$1,400,000", "Alex Example", "$24,600,000", "Blake Example", "$31,200,000", "fictional cap lines", "get_trade_legality", "2026-27", "fictional-ref", "24600000", "$174,900,000", "design-capscenario-fixture"]) {
      assert.ok(content.includes(term), term);
    }
    assert.doesNotMatch(content, /renders in the live document only|\[object Object\]/);
  }
});

test("report exports keep routes, protections, exceptions and a readable fallback for an old missing artifact", () => {
  const r = report();
  const trade = r.payload.sections[2];
  assert.ok(trade.kind === "pin" && trade.captured);
  trade.captured.payload.legs = [{ from: "DAL", to: "NYK", picks: [{ year: 2029, round: 1, protection: "top 5", swap: true }] }];
  trade.captured.payload.tpes = [{ team: "DAL", amount: 1200000, origin_year: 2025 }];
  r.payload.sections.push({ kind: "pin", object_id: "legacy", captured: { object_id: "legacy", kind: "artifact_ref", title: "Earlier analysis", payload: { artifact: null }, captured_at: r.updated_at } });
  const md = exportDocumentMarkdown(buildReportExport(r));
  assert.match(md, /DAL sends 2029 R1 swap \(top 5\) to NYK/);
  assert.match(md, /DAL uses a \$1,200,000 trade exception \(2025\)/);
  assert.match(md, /captured artifact is unavailable/);
});

test("no disclosure rides when nothing moved", () => {
  const doc = buildReportExport(report({ newer_exists: false, warehouse_moved: false }));
  assert.ok(doc.subtitle.includes("captured Nov 21, 2026"), "plain capture date present");
  assert.ok(!doc.subtitle.includes("continued editing"), "no editing admission");
  assert.ok(!doc.subtitle.includes("warehouse"), "no warehouse admission");
});

test("missing and archived-without-capture sections compile to honest admissions", () => {
  const r = report();
  r.payload.sections = [
    { kind: "pin", object_id: "obj-gone", status: "missing" },
    { kind: "pin", object_id: "obj-arch", status: "archived" },
  ];
  const md = exportDocumentMarkdown(buildReportExport(r));
  assert.match(md, /referenced material that no longer exists/);
  assert.match(md, /archived by its owner after the report was composed/);
});

test("introduction compiles as the leading block", () => {
  const md = exportDocumentMarkdown(buildReportExport(report()));
  assert.match(md, /## Introduction\n\n- Two constructions worth your time\./);
});

test("html export escapes injected markup in titles and notes", () => {
  const r = report({ title: "Brief <script>alert(1)</script>" });
  const html = exportDocumentHtml(buildReportExport(r));
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /Brief &lt;script&gt;/);
});

test("histogram exports keep small bin edges distinct and carry the axis unit", () => {
  const artifact: DimeArtifact = {
    kind: "histogram",
    title: "Small measurement distribution",
    unit: "points per possession",
    yLabel: "Possessions",
    bins: [
      { start: 0, end: 0.001, count: 4 },
      { start: 0.001, end: 0.002, count: 8 },
      { start: 0.002, end: 0.003, count: 2 },
    ],
  };
  const [block] = artifactBlocks(artifact);
  assert.deepEqual(block.table?.columns, ["Bin start (points per possession)", "Bin end (points per possession)", "Possessions"]);
  assert.deepEqual(block.table?.rows, [
    ["0", "0.001", "4"],
    ["0.001", "0.002", "8"],
    ["0.002", "0.003", "2"],
  ]);
  assert.ok(block.lines?.includes("Horizontal axis unit: points per possession"));
  const markdown = exportDocumentMarkdown({ title: "Export", subtitle: "Check", generated: "2026-11-21T00:00:00.000Z", blocks: [block] });
  assert.match(markdown, /0\.001/);
  assert.match(markdown, /Horizontal axis unit: points per possession/);
});
