import { mintObject, updateObject, fetchOwnedObject } from "./objects-client";

export type ReportSection =
  | { kind: "text"; heading?: string; body: string; authored?: "agent" }
  | { kind: "pin"; object_id: string; note?: string; since?: string; captured?: { object_id: string; kind: string; title: string; payload: unknown; captured_at: string } };

export interface ReportPayload {
  season?: string;
  intro?: string;
  sections: ReportSection[];
}

export function validReportPayload(payload: unknown): ReportPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const shape = payload as Record<string, unknown>;
  if (!Array.isArray(shape.sections) || shape.sections.length === 0) return null;
  for (const section of shape.sections) {
    if (!section || typeof section !== "object") return null;
    const s = section as Record<string, unknown>;
    if (s.kind === "text" && typeof s.body === "string") continue;
    if (s.kind === "pin" && typeof s.object_id === "string") continue;
    return null;
  }
  return shape as unknown as ReportPayload;
}

const mappingKey = (reportId: string) => `dime_report_draft:${reportId}`;

export function retainReportMapping(reportId: string, objectId: string) {
  try {
    window.localStorage.setItem(mappingKey(reportId), objectId);
  } catch {}
}

export function reportObjectFor(reportId: string): string | null {
  try {
    return window.localStorage.getItem(mappingKey(reportId));
  } catch {
    return null;
  }
}

export async function mintReport(title: string, payload: ReportPayload): Promise<{ object_id: string; read_token: string } | null> {
  try {
    const minted = await mintObject("report", title, payload);
    return { object_id: minted.object_id, read_token: minted.read_token };
  } catch {
    return null;
  }
}

export async function syncReport(objectId: string, payload: ReportPayload): Promise<boolean> {
  return updateObject(objectId, { payload });
}

export async function loadReport(objectId: string): Promise<{ title: string; payload: ReportPayload } | null> {
  const owned = await fetchOwnedObject(objectId);
  if (!owned || typeof owned !== "object") return null;
  const shape = owned as Record<string, unknown>;
  if (shape.archived === true) return null;
  const payload = validReportPayload(shape.payload);
  if (!payload) return null;
  return { title: typeof shape.title === "string" ? shape.title : "", payload };
}

export function compileSectionsFromPins(pins: { object_id: string; note?: string }[]): ReportSection[] {
  return pins
    .filter((pin) => typeof pin.object_id === "string" && pin.object_id.length > 0)
    .map((pin) => ({ kind: "pin", object_id: pin.object_id, ...(pin.note ? { note: pin.note } : {}) }));
}
