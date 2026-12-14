import assert from "node:assert/strict";
import test from "node:test";
import { memoPdfLines, memoToPdfBlob } from "./stream/memo-pdf";
import type { MemoArtifactPayload } from "./stream/types";

const memo: MemoArtifactPayload = {
  kind: "memo",
  title: "Cap & roster strategy",
  subtitle: "Owner briefing",
  text: "Orlando can aggregate mid-tier salary without crossing the second apron.",
  sections: [
    { heading: "Cap position", body: "Orlando sits under the first apron with a locked core.", anchors: [{ ref: "src-1", row: 0, columns: ["payroll"] }] },
    { heading: "Trade options", body: "Aggregate mid-tier salary for a wing." },
  ],
  footnote: "Sources: silver_salaries",
  source: "warehouse",
};

test("memoPdfLines keeps title, subtitle, sections, citations and footnote", () => {
  const lines = memoPdfLines(memo);
  assert.equal(lines[0].text, "Cap & roster strategy");
  assert.equal(lines[0].style, "title");
  assert.deepEqual(lines.map(l => l.style).includes("subtitle"), true);
  assert.equal(lines.find(l => l.style === "heading")?.text, "Cap position");
  const citation = lines.find(l => l.style === "meta" && l.text.includes("Row 1"));
  assert.equal(citation?.text, "Src 1 · Row 1 · Payroll");
  assert.equal(lines.at(-1)?.text, "Source: warehouse");
});

test("memoToPdfBlob produces a PDF with page content", () => {
  const blob = memoToPdfBlob(memo);
  assert.equal(blob.type, "application/pdf");
  assert.ok(blob.size > 1000);
});
