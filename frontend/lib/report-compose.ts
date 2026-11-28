import type { ReportSection } from "./report-client";

export function moveSection(sections: ReportSection[], index: number, direction: -1 | 1): ReportSection[] {
  const target = index + direction;
  if (index < 0 || index >= sections.length || target < 0 || target >= sections.length) return sections;
  const next = [...sections];
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item);
  return next;
}

export function removeSection(sections: ReportSection[], index: number): ReportSection[] {
  return sections.filter((_, i) => i !== index);
}

export function insertTextSection(sections: ReportSection[], index: number): ReportSection[] {
  const next = [...sections];
  next.splice(index, 0, { kind: "text", body: "" });
  return next;
}

export function updateTextSection(sections: ReportSection[], index: number, patch: { heading?: string; body?: string }): ReportSection[] {
  return sections.map((section, i) => {
    if (i !== index || section.kind !== "text") return section;
    return { ...section, authored: undefined, ...(patch.heading !== undefined ? { heading: patch.heading } : {}), ...(patch.body !== undefined ? { body: patch.body } : {}) };
  });
}

export function updatePinNote(sections: ReportSection[], index: number, note: string): ReportSection[] {
  return sections.map((section, i) => {
    if (i !== index || section.kind !== "pin") return section;
    return { ...section, ...(note.trim() ? { note: note.trim().slice(0, 280) } : { note: undefined }) };
  });
}

export function composeReady(sections: ReportSection[]): boolean {
  return sections.length > 0 && sections.some((section) => section.kind === "pin");
}

export function sectionStaleness(section: ReportSection, capturedAtByObject: Record<string, string>, objectUpdatedAt: string | undefined): boolean {
  if (section.kind !== "pin" || !objectUpdatedAt) return false;
  const captured = capturedAtByObject[section.object_id];
  if (!captured) return false;
  return objectUpdatedAt > captured;
}
