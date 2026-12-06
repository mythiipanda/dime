import { fetchOwnedObject, forkObject, listObjectsDetailed, mintObject, pinShare, readTokenFor, rotateObjectShare, updateObject, type ObjectMetadata } from "./objects-client";
import { fitNotebookPayload, notebookFromPayload, type Notebook } from "./notebooks";

export type StoredNotebookRef = ObjectMetadata;

export async function listStoredNotebooks(): Promise<StoredNotebookRef[]> {
  const { objects, error } = await listObjectsDetailed("notebook");
  if (error) throw new Error("Saved notebooks could not be loaded.");
  return objects.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export async function searchStoredNotebooks(search: string, limit = 8): Promise<StoredNotebookRef[]> {
  const { objects, error } = await listObjectsDetailed("notebook", { search, limit });
  if (error) throw new Error("Saved notebooks could not be loaded.");
  return objects.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export async function createStoredNotebook(title = "Untitled notebook"): Promise<Notebook> {
  const minted = await mintObject("notebook", title, { cells: [] });
  const notebook = await loadStoredNotebook(minted.object_id);
  return notebook;
}

export async function loadStoredNotebook(objectId: string): Promise<Notebook> {
  const record = await fetchOwnedObject(objectId);
  const notebook = record && record.kind === "notebook" ? notebookFromPayload(record) : null;
  if (!notebook) throw new Error("The notebook is no longer available.");
  return notebook;
}

export async function saveStoredNotebook(notebook: Notebook): Promise<Notebook> {
  const payload = fitNotebookPayload(notebook);
  if (new TextEncoder().encode(JSON.stringify(payload)).byteLength > 250000) throw new Error("This notebook is too large to store. Remove cells or clear some results, then try again.");
  const saved = await updateObject(notebook.id, { title: notebook.title, payload });
  if (!saved) throw new Error("The notebook could not be saved. Copy your work, then try again.");
  return loadStoredNotebook(notebook.id);
}

export async function deleteStoredNotebook(objectId: string): Promise<void> {
  const saved = await updateObject(objectId, { archived: true });
  if (!saved) throw new Error("The notebook could not be deleted.");
}

export async function forkStoredNotebook(objectId: string): Promise<Notebook> {
  const forked = await forkObject({ object_id: objectId });
  return loadStoredNotebook(forked.object_id);
}

export async function shareStoredNotebook(notebook: Notebook): Promise<string> {
  const pinned = await pinShare(notebook.id);
  const record = await fetchOwnedObject(notebook.id);
  const token = readTokenFor(notebook.id) ?? record?.read_token ?? null;
  if (!pinned || !token) throw new Error("A share link could not be created.");
  const link = `${window.location.origin}/s/${token}`;
  try {
    await navigator.clipboard.writeText(link);
  } catch {
    throw new Error(`Share link created. Copy it manually: ${link}`);
  }
  return link;
}

export async function rotateStoredNotebookShare(notebook: Notebook): Promise<string> {
  const pinned = await pinShare(notebook.id);
  const token = await rotateObjectShare(notebook.id);
  if (!pinned || !token) throw new Error("The share link could not be rotated.");
  const link = `${window.location.origin}/s/${token}`;
  try {
    await navigator.clipboard.writeText(link);
  } catch {
    throw new Error(`Link rotated. Copy it manually: ${link}`);
  }
  return link;
}
