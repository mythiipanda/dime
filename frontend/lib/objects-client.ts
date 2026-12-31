import { BACKEND } from "./chat";
import { getClientId } from "./api";
import { notifyProjectItemsChanged, selectedProjectId } from "./project-selection";

export interface MintedObject {
  revision?: number;
  object_id: string;
  read_token: string;
  owner_token: string;
}

export interface OwnedObjectDetails {
  revision?: number;
  shared_version_seq?: number | null;
  shared_revision?: number | null;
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

const pendingGrants = new Map<string, Promise<string | null>>();

function regrantOwnerToken(objectId: string, owner: string) {
  const key = `${owner}/${objectId}`;
  const pending = pendingGrants.get(key);
  if (pending) return pending;
  const grant = requestOwnerToken(objectId, owner).finally(() => pendingGrants.delete(key));
  pendingGrants.set(key, grant);
  return grant;
}

async function requestOwnerToken(objectId: string, owner: string): Promise<string | null> {
  try {
    const response = await fetch(`${BACKEND}/api/objects/${encodeURIComponent(objectId)}/regrant`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-dime-owner": owner },
      body: "{}",
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || body?.object_id !== objectId || !body.owner_token || getClientId() !== owner) return null;
    retainOwnerToken(objectId, body.owner_token);
    return body.owner_token as string;
  } catch {
    return null;
  }
}

async function ownedRequest(objectId: string, suffix = "", init: RequestInit = {}, recover = true) {
  const owner = getClientId();
  const cached = ownerTokenFor(objectId);
  const token = cached ?? (recover && await regrantOwnerToken(objectId, owner));
  if (!token) throw new Error("You need owner access to open this item.");
  const request = (credential: string) => fetch(`${BACKEND}/api/objects/${encodeURIComponent(objectId)}${suffix}`, {
    ...init, headers: { ...init.headers, "x-dime-owner": owner, "x-owner-token": credential },
  });
  const response = await request(token);
  if (response.status !== 403 || !recover || !cached || getClientId() !== owner) return response;
  const latest = ownerTokenFor(objectId);
  const renewed = latest && latest !== cached ? latest : await regrantOwnerToken(objectId, owner);
  return renewed ? request(renewed) : response;
}

export async function fetchOwnedObject(objectId: string): Promise<OwnedObjectDetails | null> {
  try {
    const response = await ownedRequest(objectId);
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

export async function mintObject(kind: string, title: string, payload: unknown, projectId = selectedProjectId()): Promise<MintedObject> {
  const response = await fetch(`${BACKEND}/api/objects`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-dime-owner": getClientId() },
    body: JSON.stringify({ kind, title, payload, project_id: projectId }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.object_id || !body?.read_token || !body?.owner_token) throw new Error("Couldn’t save this item. Check the connection and try again.");
  retainOwnerToken(body.object_id, body.owner_token);
  retainReadToken(body.object_id, body.read_token);
  notifyProjectItemsChanged();
  return body as MintedObject;
}

type ObjectPatch = { title?: string; payload?: unknown; archived?: boolean; pinned?: boolean; expected_revision?: number };

export type ObjectUpdateOutcome = {
  object?: OwnedObjectDetails;
  conflict?: boolean;
  ok: boolean;
  permanent: boolean;
};

export async function updateObjectDetailed(objectId: string, patch: ObjectPatch): Promise<ObjectUpdateOutcome> {
  try {
    const body = JSON.stringify(patch);
    const response = await ownedRequest(objectId, "", {
      method: "PATCH",
      keepalive: new TextEncoder().encode(body).byteLength < 65536,
      headers: { "content-type": "application/json" },
      body,
    }, patch.expected_revision !== undefined);
    if (!response.ok) return { ok: false, conflict: response.status === 409, permanent: response.status === 404 || response.status === 403 };
    const object = await response.json().catch(() => null);
    if (object?.object_id === objectId && typeof object.read_token === "string") retainReadToken(objectId, object.read_token);
    return { ok: true, permanent: false, object: object?.object_id === objectId ? object : undefined };
  } catch {
    return { ok: false, permanent: false };
  }
}

export async function updateObject(objectId: string, patch: ObjectPatch): Promise<boolean> {
  return (await updateObjectDetailed(objectId, patch)).ok;
}

export interface ObjectVersion {
  version_id: string;
  object_id: string;
  seq: number;
  revision: number | null;
  title: string;
  trigger: "create" | "edit" | "restore" | "share" | "fork" | "checkpoint" | "migration";
  actor: "user" | "agent" | "system";
  run_id: string | null;
  restored_from_seq: number | null;
  captured_at: string;
}

export class ObjectRevisionConflict extends Error {
  constructor() {
    super("A newer version was saved. Load it before making changes.");
    this.name = "ObjectRevisionConflict";
  }
}

async function versionRequest<T>(objectId: string, suffix: string, expectedRevision?: number): Promise<T> {
  const restore = expectedRevision !== undefined;
  const response = await ownedRequest(objectId, `/versions${suffix}`, {
    method: restore ? "POST" : "GET",
    headers: { "content-type": "application/json" },
    body: restore ? JSON.stringify({ expected_revision: expectedRevision }) : undefined,
    cache: "no-store",
  });
  if (response.status === 409) throw new ObjectRevisionConflict();
  if (!response.ok) throw new Error(restore ? "This version could not be restored." : "Version history could not be loaded.");
  return response.json();
}

export function listObjectVersions(objectId: string) {
  return versionRequest<{ revision: number; versions: ObjectVersion[] }>(objectId, "");
}

export function fetchObjectVersion(objectId: string, seq: number) {
  return versionRequest<ObjectVersion & { payload: unknown }>(objectId, `/${seq}`);
}

export function restoreObjectVersion(objectId: string, seq: number, expectedRevision: number) {
  return versionRequest<OwnedObjectDetails>(objectId, `/${seq}/restore`, expectedRevision);
}

export interface NotebookShare {
  id: string;
  revision: number;
  sequence: number | null;
  sharedRevision: number | null;
  link: string;
}

export async function reviewNotebookShare({ id, revision }: { id: string; revision?: number }): Promise<NotebookShare> {
  const book = await fetchOwnedObject(id);
  if (book?.kind !== "notebook" || book.archived || !book.read_token || !book.revision ||
      book.shared_version_seq === undefined || book.shared_revision === undefined)
    throw new Error("Couldn’t check who can open this notebook. Close this dialog and try again.");
  if (book.revision !== revision) throw new ObjectRevisionConflict();
  return {
    id, revision: book.revision, sequence: book.shared_version_seq, sharedRevision: book.shared_revision,
    link: shareLink(book.read_token),
  };
}

export async function publishNotebookShare(review: NotebookShare): Promise<NotebookShare> {
  const response = await ownedRequest(review.id, "/pin-share", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ expected_revision: review.revision, expected_shared_version_seq: review.sequence }),
  });
  if (response.status === 409) throw new Error("This notebook or link changed. Reload the notebook before sharing.");
  if (!response.ok) throw new Error("Couldn’t share this version. Try again.");
  const data = await response.json();
  if (data.object_id !== review.id || !Number.isSafeInteger(data.shared_version_seq))
    throw new Error("Couldn’t confirm the shared version. Reopen this dialog to check.");
  return { ...review, sequence: data.shared_version_seq, sharedRevision: review.revision };
}

export async function stopNotebookShare(review: NotebookShare) {
  if (!review.sequence) throw new Error("This notebook has no shared version.");
  const response = await ownedRequest(review.id, `/pin-share?expected_shared_version_seq=${review.sequence}`, { method: "DELETE" });
  if (response.status === 409) throw new Error("This link changed. Reopen this dialog to review it.");
  if (!response.ok) throw new Error("Couldn’t stop sharing. Try again.");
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
  dashboard_cells?: number;
  pinned?: 0 | 1 | null;
  revision?: number;
  object_id: string;
  kind: string;
  title: string;
  created_at: string;
  updated_at: string;
  archived: boolean;
  parent_id?: string | null;
  root_id?: string | null;
}

function validObjectMetadata(value: unknown, kind?: string): value is ObjectMetadata {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<ObjectMetadata>;
  return typeof candidate.object_id === "string"
    && typeof candidate.kind === "string" && !!candidate.kind && (!kind || candidate.kind === kind)
    && typeof candidate.title === "string"
    && typeof candidate.created_at === "string"
    && typeof candidate.updated_at === "string"
    && (candidate.pinned == null || candidate.pinned === 0 || candidate.pinned === 1)
    && typeof candidate.archived === "boolean";
}

type ListOptions = { search?: string; limit?: number; includeArchived?: boolean; signal?: AbortSignal };

export async function listObjectsDetailed(kind?: string, options: ListOptions = {}): Promise<{ objects: ObjectMetadata[]; error: string | null }> {
  try {
    const params = new URLSearchParams();
    if (kind) params.set("kind", kind);
    if (options.search) params.set("search", options.search.slice(0, 256));
    if (options.includeArchived) params.set("include_archived", "true");
    if (options.limit) params.set("limit", String(Math.max(1, Math.min(500, Math.floor(options.limit)))));
    const owner = getClientId();
    const all = new Map<string, ObjectMetadata>();
    const pageSize = 200;
    for (let offset = 0; ; offset += pageSize) {
      if (offset) params.set("offset", String(offset));
      const suffix = params.size ? "?" + params : "";
      const response = await fetch(`${BACKEND}/api/objects${suffix}`, {
        headers: { "x-dime-owner": owner }, cache: "no-store", signal: options.signal,
      });
      if (!response.ok) return { objects: [], error: `http_${response.status}` };
      const body = await response.json().catch(() => null);
      if (getClientId() !== owner || options.signal?.aborted) return { objects: [], error: "cancelled" };
      if (!Array.isArray(body?.objects)) return { objects: [], error: "invalid" };
      const before = all.size;
      for (const row of body.objects) {
        if (!validObjectMetadata(row, kind)) return { objects: [], error: "invalid" };
        all.set(row.object_id, row);
      }
      if (options.limit || body.objects.length < pageSize) return { objects: [...all.values()], error: null };
      if (before === all.size) return { objects: [], error: "repeated_page" };
    }
  } catch {
    return { objects: [], error: "network" };
  }
}

export async function listValidatedObjects(kind: string | undefined, errorMessage: string, includeArchived = false, signal?: AbortSignal): Promise<ObjectMetadata[]> {
  const { objects, error } = await listObjectsDetailed(kind, { includeArchived, signal });
  if (error) throw new Error(errorMessage);
  return objects;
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
    body: JSON.stringify({ ...input, project_id: selectedProjectId() }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.object_id || !body?.owner_token) throw new Error("fork failed");
  retainOwnerToken(body.object_id, body.owner_token);
  if (typeof body.read_token === "string") retainReadToken(body.object_id, body.read_token);
  notifyProjectItemsChanged();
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
