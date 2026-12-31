import { ObjectRevisionConflict, fetchObjectVersion, restoreObjectVersion, updateObjectDetailed, fetchOwnedObject, forkObject, listObjectsDetailed, mintObject, pinShare, readTokenFor, rotateObjectShare, type ObjectMetadata } from "./objects-client";
import { MAX_CELLS, fitNotebookPayload, notebookFromPayload, type Notebook, type NotebookCell } from "./notebooks";

export type StoredNotebookRef = ObjectMetadata;

export async function listStoredNotebooks(options?: { search?: string; limit?: number; signal?: AbortSignal }): Promise<StoredNotebookRef[]> {
  const { objects, error } = await listObjectsDetailed("notebook", options);
  if (error) throw new Error("Saved notebooks could not be loaded.");
  return objects.filter(book => !book.archived).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

function checkStorageSize(payload: { cells: NotebookCell[] }) {
  if (new TextEncoder().encode(JSON.stringify(payload)).byteLength > 250_000)
    throw new Error("This notebook is too large to save. Choose fewer rows, clear results or start a new notebook.");
}

export async function saveNotebookSelection(title: string, additions: NotebookCell[], current?: Notebook | null) {
  const cells = current ? [...current.cells, ...additions] : additions;
  if (cells.length > MAX_CELLS) throw new Error(`A notebook holds up to ${MAX_CELLS} cells. Choose another notebook.`);
  checkStorageSize({ cells });
  if (current) return (await saveStoredNotebook({ ...current, cells })).id;
  return (await mintObject("notebook", title.slice(0, 160), { cells })).object_id;
}

export async function createStoredNotebook(title = "Untitled notebook", cells: NotebookCell[] = []): Promise<Notebook> {
  return loadStoredNotebook(await saveNotebookSelection(title, cells));
}

export class ArchivedNotebook extends Error {
  constructor(readonly id: string, readonly title: string, readonly revision?: number) {
    super("This notebook is archived. Restore it from Library → Archived.");
  }
}

export async function loadStoredNotebook(objectId: string): Promise<Notebook> {
  const record = await fetchOwnedObject(objectId);
  if (record?.kind === "notebook" && record.archived) throw new ArchivedNotebook(objectId, record.title, record.revision);
  const notebook = record && record.kind === "notebook" ? notebookFromPayload(record) : null;
  if (!notebook) throw new Error("Couldn’t open this notebook. Check your connection and access, then try again.");
  return notebook;
}

function storablePayload(notebook: Notebook) {
  const payload = fitNotebookPayload(notebook);
  checkStorageSize(payload);
  return payload;
}

export async function saveStoredNotebook(notebook: Notebook): Promise<Notebook> {
  const saved = await updateObjectDetailed(notebook.id, {
    title: notebook.title.trim() || "Untitled notebook",
    payload: storablePayload(notebook),
    expected_revision: notebook.revision,
  });
  if (saved.conflict) throw new ObjectRevisionConflict();
  if (!saved.ok) throw new Error("The notebook could not be saved. Check the connection, then try again.");
  if (!saved.object && notebook.revision === undefined) return loadStoredNotebook(notebook.id);
  const result = saved.object && notebookFromPayload(saved.object);
  if (!result) throw new Error("The last save could not be verified. Reload the notebook to check it.");
  return result;
}

export async function saveNotebookCopy(notebook: Notebook): Promise<Notebook> {
  const title = (notebook.title.trim() || "Untitled notebook").slice(0, 153) + " (copy)";
  const minted = await mintObject("notebook", title, storablePayload(notebook));
  return loadStoredNotebook(minted.object_id);
}

export async function previewNotebookVersion(id: string, seq: number): Promise<Notebook> {
  const version = await fetchObjectVersion(id, seq);
  const notebook = notebookFromPayload({ ...version, revision: version.revision ?? undefined, created_at: version.captured_at, updated_at: version.captured_at });
  if (!notebook) throw new Error("This version cannot be previewed.");
  return notebook;
}

export async function restoreNotebookVersion(id: string, seq: number, expectedRevision: number): Promise<Notebook> {
  const record = await restoreObjectVersion(id, seq, expectedRevision);
  const notebook = notebookFromPayload(record);
  if (!notebook) throw new Error("Reload the notebook to view the restored version.");
  return notebook;
}

export async function setNotebookStarred(book: StoredNotebookRef, starred: boolean): Promise<void> {
  const result = await updateObjectDetailed(book.object_id, { pinned: starred, expected_revision: book.revision });
  if (result.conflict) throw new ObjectRevisionConflict();
  if (!result.object || result.object.archived) throw new Error("Couldn’t update your stars. Check your connection and try again.");
}

export async function setNotebookArchived(id: string, revision: number | undefined, archived: boolean): Promise<void> {
  const result = await updateObjectDetailed(id, { archived, expected_revision: revision });
  if (result.conflict) throw new ObjectRevisionConflict();
  if (result.object?.archived !== archived)
    throw new Error(archived ? "Couldn’t archive the notebook. Try again." : "Couldn’t restore the notebook. Try again.");
  window.dispatchEvent(new window.Event("dime:work-changed"));
}

export async function forkStoredNotebook(objectId: string): Promise<Notebook> {
  const forked = await forkObject({ object_id: objectId });
  return loadStoredNotebook(forked.object_id);
}

export async function shareStoredNotebook(notebook: Notebook): Promise<string> {
  const pinned = await pinShare(notebook.id);
  const record = await fetchOwnedObject(notebook.id);
  const token = record?.read_token ?? readTokenFor(notebook.id);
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
  const token = await rotateObjectShare(notebook.id);
  if (!token) throw new Error("The share link could not be rotated.");
  const link = `${window.location.origin}/s/${token}`;
  try {
    await navigator.clipboard.writeText(link);
  } catch {
    throw new Error(`Link rotated. Copy it manually: ${link}`);
  }
  return link;
}
