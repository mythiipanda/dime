import { getClientId } from "../lib/api";
import { BACKEND } from "../lib/chat";
import type { ObjectMetadata } from "../lib/objects-client";

function validObjectMetadata(value: unknown, kind: string): value is ObjectMetadata {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<ObjectMetadata>;
  return typeof candidate.object_id === "string"
    && candidate.kind === kind
    && typeof candidate.title === "string"
    && typeof candidate.created_at === "string"
    && typeof candidate.updated_at === "string"
    && typeof candidate.archived === "boolean";
}

export async function listValidatedObjects(kind: string, errorMessage: string): Promise<ObjectMetadata[]> {
  let response: Response;
  try {
    response = await fetch(`${BACKEND}/api/objects?kind=${encodeURIComponent(kind)}`, {
      headers: { "x-dime-owner": getClientId() },
      cache: "no-store",
    });
  } catch {
    throw new Error(errorMessage);
  }
  const body = await response.json().catch(() => null) as { objects?: unknown } | null;
  if (!response.ok || !body || !Array.isArray(body.objects) || !body.objects.every(value => validObjectMetadata(value, kind))) throw new Error(errorMessage);
  return body.objects;
}
