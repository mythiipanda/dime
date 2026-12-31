import { getClientId } from "../lib/api";
import { BACKEND } from "../lib/chat";
import type { ObjectMetadata } from "../lib/objects-client";

function validObjectMetadata(value: unknown, kind?: string): value is ObjectMetadata {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<ObjectMetadata>;
  return typeof candidate.object_id === "string"
    && typeof candidate.kind === "string" && !!candidate.kind && (!kind || candidate.kind === kind)
    && typeof candidate.title === "string"
    && typeof candidate.created_at === "string"
    && typeof candidate.updated_at === "string"
    && typeof candidate.archived === "boolean";
}

export async function listValidatedObjects(kind: string | undefined, errorMessage: string, includeArchived = false, signal?: AbortSignal): Promise<ObjectMetadata[]> {
  const query = new URLSearchParams();
  if (kind) query.set("kind", kind);
  if (includeArchived) query.set("include_archived", "true");
  const all = new Map<string, ObjectMetadata>();
  const owner = getClientId();
  for (let offset = 0; ; offset += 200) {
    if (offset) query.set("offset", String(offset));
    const suffix = query.size ? "?" + query : "";
    const response = await fetch(`${BACKEND}/api/objects${suffix}`, {
      headers: { "x-dime-owner": owner },
      cache: "no-store", signal,
    }).catch(() => null);
    const body = response?.ok && await response.json().catch(() => null);
    if (!Array.isArray(body?.objects) || getClientId() !== owner) throw new Error(errorMessage);
    const before = all.size;
    for (const row of body.objects) {
      if (!validObjectMetadata(row, kind)) throw new Error(errorMessage);
      all.set(row.object_id, row);
    }
    if (body.objects.length < 200) return [...all.values()];
    if (before === all.size) throw new Error(errorMessage);
  }
}
