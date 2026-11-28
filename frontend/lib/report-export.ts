import { artifactBlocks, day, type ExportBlock, type ExportDocument } from "./export-document";
import { describeScenarioMove } from "./capsheet-fixture";
import type { SharedReportObject, SharedReportSection } from "./shared";
import { captureDisclosureText } from "./shared";

type Captured = { object_id: string; kind: string; title: string; payload: Record<string, unknown>; captured_at: string; archived?: boolean };

function legPlayers(players: string | string[] | undefined): string {
  if (players == null) return "";
  return Array.isArray(players) ? players.join(", ") : players;
}

function legPick(pick: Record<string, unknown>): string {
  const year = typeof pick.year === "number" || typeof pick.year === "string" ? String(pick.year) : "";
  const round = typeof pick.round === "number" || typeof pick.round === "string" ? `R${pick.round}` : "";
  return [year, round].filter(Boolean).join(" ") || "pick";
}

function describeExportLeg(leg: { players?: string | string[]; picks?: Record<string, unknown>[] }): string {
  const players = legPlayers(leg.players);
  const picks = (leg.picks ?? []).map(legPick);
  const parts = [players, ...picks].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "no assets";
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
  if (!moves.length) lines.push("No moves recorded in this construction.");
  return [{
    heading: captured.title,
    meta: [`${payload.team ?? ""} cap scenario · ${payload.season ?? ""}`.trim(), ...capturedMeta(captured)],
    lines,
  }];
}

function tradeBlocks(captured: Captured, note: string | undefined): ExportBlock[] {
  const payload = captured.payload;
  const legs = Array.isArray(payload.legs) ? payload.legs as { from?: string; players?: string | string[]; picks?: Record<string, unknown>[] }[] : [];
  const lines: string[] = [];
  if (note) lines.push(note);
  legs.forEach((leg, index) => {
    lines.push(`${index + 1}. ${leg.from ?? ""} sends ${describeExportLeg(leg)}`);
  });
  if (!legs.length) lines.push("No legs recorded in this construction.");
  return [{
    heading: captured.title,
    meta: [`trade construction · ${legs.map((leg) => leg.from ?? "").filter(Boolean).join(" · ")} · ${payload.season ?? ""}`.trim(), ...capturedMeta(captured)],
    lines,
  }];
}

function pinBlocks(section: Extract<SharedReportSection, { kind: "pin" }>): ExportBlock[] {
  if (section.status === "missing" || (!section.captured && section.status !== "archived"))
    return [{ heading: "Unavailable section", lines: ["This section referenced material that no longer exists. The rest of the document is unaffected."] }];
  if (section.status === "archived" && !section.captured)
    return [{ heading: "Archived section", lines: ["This section's source material was archived by its owner after the report was composed."] }];
  const captured = section.captured as Captured;
  if (captured.kind === "cap_scenario") return capBlocks(captured, section.note);
  if (captured.kind === "trade_scenario") return tradeBlocks(captured, section.note);
  if (captured.kind === "artifact_ref" && captured.payload.artifact && typeof captured.payload.artifact === "object") {
    const blocks = artifactBlocks(captured.payload.artifact as never);
    const [first, ...rest] = blocks;
    const lines = [...(section.note ? [section.note] : []), ...(first?.lines ?? [])];
    return [
      { heading: captured.title, meta: capturedMeta(captured), table: first?.table, lines },
      ...rest.map((block) => ({ ...block, heading: `${captured.title} — ${block.heading}` })),
    ];
  }
  const lines = ["This section's material renders in the live document only."];
  if (section.note) lines.unshift(section.note);
  return [{ heading: captured.title, meta: capturedMeta(captured), lines }];
}

export function buildReportExport(object: SharedReportObject): ExportDocument {
  const blocks: ExportBlock[] = [];
  if (object.payload.intro) blocks.push({ heading: "Introduction", lines: object.payload.intro.split(/\n{2,}/) });
  for (const section of object.payload.sections) {
    if (section.kind === "text") {
      blocks.push({ heading: section.heading ?? "Notes", ...(section.authored === "agent" ? { meta: ["drafted by the analyst"] } : {}), lines: section.body.split(/\n{2,}/) });
      continue;
    }
    blocks.push(...pinBlocks(section));
  }
  const disclosure = captureDisclosureText(object);
  const subtitleParts = [...(object.payload.season ? [object.payload.season] : []), `shared ${day(object.updated_at)}`];
  if (disclosure) subtitleParts.push(disclosure);
  return {
    title: object.title,
    subtitle: subtitleParts.join(" · "),
    generated: new Date().toISOString(),
    blocks,
  };
}
