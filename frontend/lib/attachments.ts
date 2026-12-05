import type { ViewContext } from "./view-context";

export type ComposerAttachment = {
  id: string;
  name: string;
  content: string;
  truncated: boolean;
};

export const MAX_ATTACHMENTS = 3;
export const PER_ATTACHMENT_CAP = 2000;
export const PASTE_AS_ATTACHMENT_CHARS = 1500;

const TRUNCATION_MARK = "\n[truncated — paste the remaining rows as a second file if needed]";

export function looksTabular(text: string): boolean {
  const lines = text.split(/\r?\n/).filter(line => line.trim().length > 0);
  if (lines.length < 2) return false;
  const rows = lines.filter(line => (line.match(/[,\t|]/g) ?? []).length >= 2);
  return rows.length >= Math.max(2, Math.floor(lines.length / 2));
}

export function cutAtLine(text: string, cap: number): { content: string; truncated: boolean } {
  if (text.length <= cap) return { content: text, truncated: false };
  const slice = text.slice(0, cap);
  const lastBreak = slice.lastIndexOf("\n");
  const body = lastBreak > cap / 2 ? slice.slice(0, lastBreak) : slice;
  return { content: `${body}${TRUNCATION_MARK}`, truncated: true };
}

export function makeAttachment(id: string, name: string, raw: string): ComposerAttachment {
  const { content, truncated } = cutAtLine(raw.replace(/\r\n/g, "\n"), PER_ATTACHMENT_CAP);
  return { id, name, content, truncated };
}

export function isTextLikeFile(file: { name: string; type: string }): boolean {
  if (/\.(csv|tsv|txt|md)$/i.test(file.name)) return true;
  return file.type.startsWith("text/") || file.type === "application/json";
}

export function attachmentsToUserFiles(files: ComposerAttachment[]): { name: string; content: string; truncated: boolean; provenance: string }[] {
  return files.map(file => ({ name: file.name, content: file.content, truncated: file.truncated, provenance: "user_supplied" }));
}

export function mergeAttachments(base: ViewContext | undefined, files: ComposerAttachment[]): ViewContext | undefined {
  if (!files.length) return base;
  const userFiles = attachmentsToUserFiles(files);
  if (base) return { ...base, entities: { ...base.entities, user_files: userFiles } };
  return {
    kind: "user_data",
    summary: `User-supplied data: ${files.map(file => file.name).join(", ")}`,
    entities: { user_files: userFiles },
  };
}
