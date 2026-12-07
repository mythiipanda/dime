import { BACKEND } from "./chat";
import { getClientId } from "./api";

export interface MintedObject {
  object_id: string;
  read_token: string;
  owner_token: string;
}

export interface OwnedObjectDetails {
  [key: string]: unknown;
  object_id: string;
  kind: string;
  title: string;
  payload?: unknown;
  schema_version: number;
  created_at: string;
  updated_at: string;
  archived: boolean;
  read_token: string;
}

function ownerTokenFor(objectId: string): string | null {
  try {
    return window.localStorage.getItem(`dime_object_token:${objectId}`);
  } catch {
    return null;
  }
}

export function readTokenFor(objectId: string): string | null {
  try {
    return window.localStorage.getItem(`dime_object_rtoken:${objectId}`);
  } catch {
    return null;
  }
}

function retainReadToken(objectId: string, readToken: string) {
  try {
    window.localStorage.setItem(`dime_object_rtoken:${objectId}`, readToken);
  } catch {}
}

async function regrantOwnerToken(objectId: string): Promise<string | null> {
  try {
    const response = await fetch(`${BACKEND}/api/objects/${encodeURIComponent(objectId)}/regrant`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-dime-owner": getClientId() },
      body: "{}",
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.owner_token) return null;
    retainOwnerToken(objectId, body.owner_token);
    return body.owner_token as string;
  } catch {
    return null;
  }
}

export async function fetchOwnedObject(objectId: string): Promise<OwnedObjectDetails | null> {
  const token = ownerTokenFor(objectId) ?? await regrantOwnerToken(objectId);
  if (!token) return null;
  try {
    const response = await fetch(`${BACKEND}/api/objects/${encodeURIComponent(objectId)}`, {
      headers: { "x-dime-owner": getClientId(), "x-owner-token": token },
    });
    if (!response.ok) return null;
    return await response.json().catch(() => null);
  } catch {
    return null;
  }
}

function retainOwnerToken(objectId: string, ownerToken: string) {
  try {
    window.localStorage.setItem(`dime_object_token:${objectId}`, ownerToken);
  } catch {}
}

export async function mintObject(kind: string, title: string, payload: unknown): Promise<MintedObject> {
  const response = await fetch(`${BACKEND}/api/objects`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-dime-owner": getClientId() },
    body: JSON.stringify({ kind, title, payload }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.object_id || !body?.read_token || !body?.owner_token) throw new Error("mint failed");
  retainOwnerToken(body.object_id, body.owner_token);
  retainReadToken(body.object_id, body.read_token);
  return body as MintedObject;
}

export type ObjectUpdateOutcome = {
  ok: boolean;
  permanent: boolean;
};

export async function updateObjectDetailed(objectId: string, patch: { title?: string; payload?: unknown; archived?: boolean }): Promise<ObjectUpdateOutcome> {
  const token = ownerTokenFor(objectId);
  if (!token) return { ok: false, permanent: false };
  try {
    const response = await fetch(`${BACKEND}/api/objects/${encodeURIComponent(objectId)}`, {
      method: "PATCH",
      keepalive: true,
      headers: { "content-type": "application/json", "x-dime-owner": getClientId(), "x-owner-token": token },
      body: JSON.stringify(patch),
    });
    return { ok: response.ok, permanent: response.status === 404 || response.status === 403 };
  } catch {
    return { ok: false, permanent: false };
  }
}

export async function updateObject(objectId: string, patch: { title?: string; payload?: unknown; archived?: boolean }): Promise<boolean> {
  return (await updateObjectDetailed(objectId, patch)).ok;
}

export async function pinShare(objectId: string): Promise<boolean> {
  const token = ownerTokenFor(objectId);
  if (!token) return false;
  try {
    const response = await fetch(`${BACKEND}/api/objects/${encodeURIComponent(objectId)}/pin-share`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-dime-owner": getClientId(), "x-owner-token": token },
      body: "{}",
    });
    return response.ok;
  } catch {
    return false;
  }
}

export interface ForkedObject {
  object_id: string;
  owner_token: string;
  read_token?: string;
  forked_from: string;
}

export interface ObjectMetadata {
  object_id: string;
  kind: string;
  title: string;
  created_at: string;
  updated_at: string;
  archived: boolean;
  parent_id?: string | null;
  root_id?: string | null;
}

export async function listObjectsDetailed(kind?: string, options: { search?: string; limit?: number } = {}): Promise<{ objects: ObjectMetadata[]; error: string | null }> {
  try {
    const params = new URLSearchParams();
    if (kind) params.set("kind", kind);
    if (options.search) params.set("search", options.search.slice(0, 256));
    if (options.limit) params.set("limit", String(Math.max(1, Math.min(500, Math.floor(options.limit)))));
    const suffix = params.size ? `?${params.toString()}` : "";
    const response = await fetch(`${BACKEND}/api/objects${suffix}`, {
      headers: { "x-dime-owner": getClientId() },
    });
    if (!response.ok) return { objects: [], error: `http_${response.status}` };
    const body = await response.json().catch(() => null);
    return { objects: Array.isArray(body?.objects) ? body.objects : [], error: null };
  } catch {
    return { objects: [], error: "network" };
  }
}

export async function listObjects(kind?: string): Promise<ObjectMetadata[]> {
  return (await listObjectsDetailed(kind)).objects;
}

export async function forkObject(input: { read_token?: string; object_id?: string }): Promise<ForkedObject> {
  const headers: Record<string, string> = { "content-type": "application/json", "x-dime-owner": getClientId() };
  if (input.object_id) {
    const token = ownerTokenFor(input.object_id);
    if (token) headers["x-owner-token"] = token;
  }
  const response = await fetch(`${BACKEND}/api/fork`, {
    method: "POST",
    headers,
    body: JSON.stringify(input),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.object_id || !body?.owner_token) throw new Error("fork failed");
  retainOwnerToken(body.object_id, body.owner_token);
  if (typeof body.read_token === "string") retainReadToken(body.object_id, body.read_token);
  return body as ForkedObject;
}

export function shareLink(readToken: string): string {
  return `${window.location.origin}/s/${readToken}`;
}

export async function rotateObjectShare(objectId: string): Promise<string | null> {
  const token = ownerTokenFor(objectId);
  if (!token) return null;
  try {
    const response = await fetch(`${BACKEND}/api/objects/${encodeURIComponent(objectId)}/rotate-share`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-dime-owner": getClientId(), "x-owner-token": token },
      body: "{}",
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || typeof body?.read_token !== "string") return null;
    retainReadToken(objectId, body.read_token);
    return body.read_token;
  } catch {
    return null;
  }
}
