import test from "node:test";
import assert from "node:assert/strict";
import { updateTextSection, insertTextSection } from "./report-compose";
import { buildReportExport } from "./report-export";
import { exportDocumentMarkdown } from "./export-document";
import type { ReportSection } from "./report-client";
import type { SharedReportObject } from "./shared";

test("editing a single character of an agent-drafted section drops the authorship marker", () => {
  const sections: ReportSection[] = [{ kind: "text", heading: "Context", body: "Luka leads the league.", authored: "agent" }];
  const edited = updateTextSection(sections, 0, { body: "Luka leads the league!" });
  assert.equal(edited[0].kind, "text");
  assert.equal((edited[0] as { authored?: string }).authored, undefined, "edited prose is human prose — one character is enough");
});

test("editing only the heading also drops the marker", () => {
  const sections: ReportSection[] = [{ kind: "text", heading: "Context", body: "body", authored: "agent" }];
  const edited = updateTextSection(sections, 0, { heading: "Contextual framing" });
  assert.equal((edited[0] as { authored?: string }).authored, undefined);
});

test("untouched sections keep the marker when a different section is edited", () => {
  const sections: ReportSection[] = [
    { kind: "text", body: "first", authored: "agent" },
    { kind: "text", body: "second", authored: "agent" },
  ];
  const edited = updateTextSection(sections, 1, { body: "second edited" });
  assert.equal((edited[0] as { authored?: string }).authored, "agent", "the unedited section keeps its honest marker");
  assert.equal((edited[1] as { authored?: string }).authored, undefined);
});

test("human-authored sections never carry the marker", () => {
  const sections = insertTextSection([], 0);
  assert.equal((sections[0] as { authored?: string }).authored, undefined, "composer-created text is human by construction");
});

function reportWith(sections: SharedReportObject["payload"]["sections"]): SharedReportObject {
  return {
    kind: "report",
    title: "Brief",
    payload: { sections },
    schema_version: 1,
    updated_at: "2026-11-21T00:00:00.000Z",
    archived: false,
  };
}

test("export meta carries authorship for agent-drafted text and stays silent for human prose", () => {
  const doc = buildReportExport(reportWith([
    { kind: "text", heading: "Machine", body: "drafted prose.", authored: "agent" },
    { kind: "text", heading: "Human", body: "edited prose." },
  ]));
  const md = exportDocumentMarkdown(doc);
  assert.match(md, /## Machine\n\n\*drafted by the analyst\*/);
  const humanBlock = doc.blocks.find((block) => block.heading === "Human");
  assert.equal(humanBlock?.meta, undefined, "human prose carries no authorship meta");
});
