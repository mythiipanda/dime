import { getClientId } from "./api";
import { BACKEND } from "./chat";
import type { ViewContext } from "./view-context";

export const sourceLabels = {
  csv: "CSV", tsv: "TSV", xlsx: "Excel", pdf: "PDF", md: "Markdown", txt: "Plain text", film: "Film note", note: "Note",
  drive: "Google Drive", sheets: "Google Sheets", slack: "Slack", notion: "Notion",
};
type SourceKind = keyof typeof sourceLabels;
const localKinds = ["csv", "tsv", "xlsx", "pdf", "md", "txt"] as const;
export type LocalKind = typeof localKinds[number];
export type RemoteKind = "drive" | "sheets" | "slack" | "notion";
export type LocalFilmFile = { file_name: string; file_size: number; file_modified: number };
export type SourceInput =
  | { kind: LocalKind; data: string; selection?: string; url?: string }
  | { kind: "note"; notes: string; url?: string }
  | { kind: "film"; notes: string; url: string; timecode: string }
  | ({ kind: "film"; notes: string; timecode: string } & LocalFilmFile)
  | { kind: RemoteKind; url: string; selection?: string };
export type SourceSummary = {
  id: string; project_id: string; title: string; kind: SourceKind; url: string | null; selection: string;
  revision: number; created_at: string; updated_at: string; row_count: number; columns: string[];
};
export function sourceContext(source: SourceSummary): ViewContext {
  return {
    kind: "source",
    summary: `${source.title}, version ${source.revision}`,
    entities: {
      source_id: source.id,
      source_kind: source.kind,
      source_title: source.title,
      ...(source.kind === "film" ? { timecode: source.selection } : {}),
      row_count: source.row_count,
      ...(JSON.stringify(source.columns).length <= 4096 ? { columns: source.columns } : {}),
      revision: source.revision,
      project_id: source.project_id,
      table: `src_${source.id}_v${source.revision}`,
    },
  };
}

export type SourceSnapshot = SourceSummary & { rows: Record<string, string | number | boolean | null>[] };
export type FileRefreshPreview = Pick<SourceSummary, "id" | "revision" | "row_count" | "columns">;
export class SourceChangedError extends Error {}
export type ExportDestination = { kind: RemoteKind; url: string; selection?: string };
export type ExportPreview = { destination: ExportDestination; title: string; text: string; ticket: string; expires_at: string };

async function send<T>(body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BACKEND}/api/integrations`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Dime-Owner": getClientId() },
      body: JSON.stringify(body), signal,
    });
  } catch {
    throw new Error(body.action === "confirm" ? "Delivery uncertain. Check the destination before trying again." : "Could not reach the Dime host.");
  }
  const result = await response.json().catch(() => null);
  if (response.status === 409 && (body.action === "preview_refresh" || body.action === "refresh"))
    throw new SourceChangedError("The source changed. Review the latest version.");
  if (!response.ok || !result) throw new Error(typeof result?.detail === "string" ? result.detail : "Dime could not complete this request.");
  return result;
}

export async function connectionAccess(signal: AbortSignal) {
  type Access = Record<RemoteKind, { read: boolean; write: boolean }>;
  const { connections } = await send<{ connections: Access }>({ action: "connections" }, signal);
  for (const name of ["drive", "sheets", "slack", "notion"] as const) {
    if (typeof connections?.[name]?.read !== "boolean" || typeof connections[name].write !== "boolean")
      throw new Error("Couldn’t check connection settings.");
  }
  return connections;
}

export async function listSources(projectId?: string, signal?: AbortSignal) {
  const { sources } = await send<{ sources: SourceSummary[] }>({ action: "list", project_id: projectId }, signal);
  return sources;
}

export async function getSource(id: string, revision?: number, signal?: AbortSignal) {
  const { source } = await send<{ source: SourceSnapshot }>({ action: "get", id, revision }, signal);
  return source;
}

export async function importSource(projectId: string, title: string, source: SourceInput, requireSpreadsheet?: boolean) {
  const result = await send<{ source: SourceSnapshot }>({
    action: "import", project_id: projectId, title, source, require_spreadsheet: requireSpreadsheet,
  });
  return result.source;
}

export async function refreshSource(current: SourceSummary, fields: { title?: string; data?: string; notes?: string } = {}) {
  const result = await send<{ source: SourceSnapshot }>({ action: "refresh", id: current.id, revision: current.revision, ...fields });
  return result.source;
}

export async function previewFileRefresh(current: SourceSummary, data: string, signal: AbortSignal) {
  const { preview } = await send<{ preview: FileRefreshPreview }>({
    action: "preview_refresh", id: current.id, revision: current.revision, data,
  }, signal);
  if (preview?.id !== current.id || preview.revision !== current.revision ||
    !Number.isInteger(preview.row_count) || preview.row_count < 1 || !Array.isArray(preview.columns) ||
    !preview.columns.length || !preview.columns.every(name => typeof name === "string" && name.trim()))
    throw new Error("Couldn’t verify the replacement file against this version.");
  return preview;
}

export function previewExport(destination: ExportDestination, title: string, text: string) {
  return send<ExportPreview>({ action: "preview", destination, title, text });
}

export async function confirmExport(ticket: string) {
  const result = await send<{ sent: boolean }>({ action: "confirm", ticket, confirmed: true });
  if (result.sent !== true) throw new Error("Delivery uncertain. Check the destination before trying again.");
}

export function isLocalKind(kind: string | undefined): kind is LocalKind {
  return localKinds.some(value => value === kind);
}

export function fileKind(name: string): LocalKind {
  const kind = name.toLowerCase().split(".").pop();
  if (kind === "markdown") return "md";
  if (!isLocalKind(kind)) throw new Error("Choose a CSV, TSV, XLSX, PDF, Markdown or TXT file.");
  return kind;
}

export const MAX_SOURCE_FILE_BYTES = 512 * 1024;

export async function encodeFile(file: File) {
  if (!file.size || file.size > MAX_SOURCE_FILE_BYTES) throw new Error("Choose a nonempty file up to 512 KiB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
