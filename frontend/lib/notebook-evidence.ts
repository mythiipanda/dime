import type { VerificationCarry } from "./dime-stream";
import { evidenceValue } from "./citation-details";
import { normalizeAnswerText } from "./stream/sanitize";
import type { NotebookCell } from "./notebooks";

export type Evidence = { title: string; body: string; origin: string };

export function answerEvidence(text: string, carry: VerificationCarry | null, title?: string): Evidence {
  const sources = new Map(carry?.sources?.map(source => [source.ref, source]));
  const lines = new Set<string>();
  const blocks = carry?.submission?.blocks ?? [];
  for (const block of blocks) {
    for (const anchor of block.anchors) {
      const source = sources.get(anchor.ref);
      const row = source?.rows[anchor.row];
      if (!source || !row) {
        lines.add("A cited source row was unavailable at capture.");
        continue;
      }
      const values = anchor.columns.flatMap(key => {
        const value = row[key];
        if (value === undefined || (value !== null && typeof value === "object")) return [];
        const unit = source.units[key];
        return [`${key}: ${evidenceValue(key, value)}${unit && value !== null ? " " + unit : ""}`];
      });
      lines.add([source.label, `row ${anchor.row + 1}`, ...values].join(" · "));
    }
  }
  const body = normalizeAnswerText(blocks.map(block => block.text).join("\n\n") || text);
  const heading = title?.trim() || body.trim().split("\n")[0].replace(/[#*_]/g, "").trim();
  const citations = lines.size ? "\n\nSources\n" + [...lines].map(line => "- " + line).join("\n") : "";
  const limitations = carry?.submission?.omitted ?? [];
  const notes = limitations.length ? "\n\nNot covered\n" + limitations.map(line => "- " + line).join("\n") : "";
  return {
    title: heading.length > 90 ? heading.slice(0, 87).trimEnd() + "…" : heading || "Saved answer",
    body: body + citations + notes,
    origin: carry?.verification === "pass" ? "Ask Dime" : "Ask Dime · check the evidence",
  };
}

export function evidenceCells(evidence: Evidence, pin: boolean, captured: Date): NotebookCell[] {
  const stamp = `${evidence.origin} · Captured ${captured.toISOString().slice(0, 16).replace("T", " ")} UTC`;
  let body = evidence.body.trim();
  const cells: NotebookCell[] = [];
  while (body) {
    const max = 8000 - stamp.length - 4;
    const cut = body.length <= max ? body.length : Math.max(body.lastIndexOf("\n", max), body.lastIndexOf(" ", max));
    if (cut <= 0) throw new Error("A single value is too long for a note. Shorten it before saving.");
    const suffix = cells.length ? ` (${cells.length + 1})` : "";
    const title = evidence.title.trim().slice(0, 120 - suffix.length) + suffix;
    const source = body.slice(0, cut).trimEnd() + `\n\n*${stamp}*`;
    cells.push({ id: `cell-${crypto.randomUUID()}`, kind: "markdown", source, ...(pin ? { dashboard: { title, display: "auto" as const, wide: true } } : {}) });
    body = body.slice(cut).trimStart();
  }
  if (!cells.length) throw new Error("There’s no evidence to save.");
  return cells;
}
