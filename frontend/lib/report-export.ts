import { artifactBlocks, day, provenanceLines, tradeConstructionLines, type ExportBlock, type ExportDocument } from "./export-document";
import { describeScenarioMove } from "./capsheet-fixture";
import type { SharedArtifactEvidence, SharedReportObject, SharedReportSection, SharedTradeLeg } from "./shared";
import { captureDisclosureText } from "./shared";
import { reportArtifact, reportSourceLine, reportTradeResult } from "./report-artifact";
import { exactMoney } from "./money";
import type { ReportPayload } from "./report-client";

type Captured = { object_id: string; kind: string; title: string; payload: Record<string, unknown>; captured_at: string; archived?: boolean };

function evidenceBlock(evidence: SharedArtifactEvidence): ExportBlock {
  const records = evidence.rows ?? [];
  const columns = [...new Set(records.flatMap(row => Object.keys(row)))];
  const rows = records.map(row => columns.map(key => row[key] == null ? "—" : String(row[key])));
  return { heading: `Source · ${reportSourceLine(evidence)}`, ...(columns.length ? { table: { columns, rows } } : {}) };
}

function capturedMeta(captured: Captured): string[] {
  const meta = [`captured ${day(captured.captured_at)}`];
  if (captured.archived) meta.push("the source material was archived after the capture; the figures are the capture's");
  return meta;
}

function capBlocks(captured: Captured, note: string | undefined): ExportBlock[] {
  const payload = captured.payload;
  const moves = Array.isArray(payload.moves) ? payload.moves : [];
  const lines: string[] = [];
  if (note) lines.push(note);
  for (const move of moves) lines.push(describeScenarioMove(move as never));
  if (typeof payload.pay_after === "number") lines.push(`Post-scenario payroll ${exactMoney(payload.pay_after)}`);
  if (!moves.length) lines.push("No moves recorded in this construction.");
  return [{
    heading: captured.title,
    meta: [`${payload.team ?? ""} cap scenario · ${payload.season ?? ""}`.trim(), ...capturedMeta(captured)],
    lines,
  }];
}

function tradeBlocks(captured: Captured, note: string | undefined): ExportBlock[] {
  const payload = captured.payload;
  const legs = Array.isArray(payload.legs) ? payload.legs as SharedTradeLeg[] : [];
  const lines: string[] = [];
  if (note) lines.push(note);
  lines.push(...tradeConstructionLines(legs, payload.tpes));
  lines.push(...reportTradeResult(payload));
  if (!legs.length) lines.push("No legs recorded in this construction.");
  return [{
    heading: captured.title,
    meta: [`trade construction · ${legs.map((leg) => leg.from ?? "").filter(Boolean).join(" · ")} · ${payload.season ?? ""}`.trim(), ...capturedMeta(captured)],
    lines,
  }];
}

export function pinBlocks(section: Extract<SharedReportSection, { kind: "pin" }>): ExportBlock[] {
  if (section.status === "missing" || (!section.captured && section.status !== "archived"))
    return [{ heading: "Unavailable section", lines: ["This section referenced material that no longer exists. The rest of the document is unaffected."] }];
  if (section.status === "archived" && !section.captured)
    return [{ heading: "Archived section", lines: ["This section's source material was archived by its owner after the report was composed."] }];
  const captured = section.captured as Captured;
  if (captured.kind === "cap_scenario") return capBlocks(captured, section.note);
  if (captured.kind === "trade_scenario") return tradeBlocks(captured, section.note);
  if (captured.kind === "table" && Array.isArray(captured.payload.columns) && Array.isArray(captured.payload.rows)) {
    const columns = captured.payload.columns.map(column => typeof column?.label === "string" ? column.label : String(column));
    const rows = captured.payload.rows.map(row => (Array.isArray(row) ? row : [row]).map(cell => cell == null ? "—" : String(cell)));
    return [{ heading: captured.title, meta: capturedMeta(captured), table: { columns, rows }, lines: section.note ? [section.note] : [] }];
  }
  if (captured.kind === "artifact_ref") {
    const { artifact, evidence } = reportArtifact(captured.payload);
    const [first, ...rest] = artifact ? artifactBlocks(artifact) : [];
    const lines = [
      ...(section.note ? [section.note] : []),
      ...(first?.heading && first.heading !== captured.title ? [first.heading] : []),
      ...(first?.lines ?? []),
      ...provenanceLines(artifact?.provenance),
      ...(!first ? ["The captured artifact is unavailable."] : []),
    ];
    return [
      { heading: captured.title, meta: capturedMeta(captured), table: first?.table, lines },
      ...rest.map((block) => ({ ...block, heading: `${captured.title} · ${block.heading}` })),
      ...evidence.map(evidenceBlock),
    ];
  }
  const lines = ["This section's material renders in the live document only."];
  if (section.note) lines.unshift(section.note);
  return [{ heading: captured.title, meta: capturedMeta(captured), lines }];
}

function reportBlocks({ intro, sections }: SharedReportObject["payload"]): ExportBlock[] {
  const blocks: ExportBlock[] = [];
  if (intro) blocks.push({ heading: "Introduction", lines: intro.split(/\n{2,}/) });
  for (const section of sections) {
    if (section.kind === "text") {
      blocks.push({ heading: section.heading ?? "Notes", ...(section.authored === "agent" ? { meta: ["drafted by the analyst"] } : {}), lines: section.body.split(/\n{2,}/) });
      continue;
    }
    blocks.push(...pinBlocks(section));
  }
  return blocks;
}

export function buildReportDraftExport(title: string, payload: ReportPayload, pinTitles: Record<number, string>): ExportDocument {
  const sections = payload.sections.map((section, index): SharedReportSection => {
    if (section.kind === "text") return section;
    const { captured } = section;
    if (captured?.payload && typeof captured.payload === "object" && !Array.isArray(captured.payload)) {
      return { ...section, captured: { ...captured, payload: captured.payload as Record<string, unknown> } };
    }
    return {
      kind: "text",
      heading: captured?.title || pinTitles[index] || "Linked item",
      body: [section.note, "This draft does not include a copy of the linked item."].filter(Boolean).join("\n\n"),
    };
  });
  return {
    title: title.trim() || "Untitled report",
    subtitle: ["Report draft", payload.season].filter(Boolean).join(" · "),
    generated: new Date().toISOString(),
    blocks: reportBlocks({ intro: payload.intro, sections }),
  };
}

export function buildReportExport(object: SharedReportObject): ExportDocument {
  const disclosure = captureDisclosureText(object);
  const subtitleParts = [...(object.payload.season ? [object.payload.season] : []), `shared ${day(object.updated_at)}`];
  if (disclosure) subtitleParts.push(disclosure);
  return {
    title: object.title,
    subtitle: subtitleParts.join(" · "),
    generated: new Date().toISOString(),
    blocks: reportBlocks(object.payload),
  };
}
