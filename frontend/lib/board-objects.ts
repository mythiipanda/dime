import { listBoards, type Board } from "./boards";
import { fetchOwnedObject, mintObject, readTokenFor, updateObject } from "./objects-client";

const mappingKey = (localId: string) => `dime_board_object:${localId}`;

export function boardObjectMapping(localId: string): string | null {
  try {
    return window.localStorage.getItem(mappingKey(localId));
  } catch {
    return null;
  }
}

function retainMapping(localId: string, objectId: string) {
  try {
    window.localStorage.setItem(mappingKey(localId), objectId);
  } catch {}
}

function clearMapping(localId: string) {
  try {
    window.localStorage.removeItem(mappingKey(localId));
  } catch {}
}

export function boardIntent(board: Board) {
  return {
    season: board.season,
    rows: board.rows.map((row) => ({ player_id: row.player_id })),
    columns: board.columns.map((column) => ({ metric_id: column.metric_id })),
    ...(board.template_id ? { template_id: board.template_id } : {}),
  };
}

function persistable(board: Board): boolean {
  return (board.rows.length > 0 && board.columns.length > 0) || (board.pins ?? []).some(pin => !!pin.ref);
}

const pinObjectMappingKey = (ref: { run_id: string; artifact_index: number }) => `dime_pin_object:${ref.run_id}:${ref.artifact_index}`;

async function mintPinObject(pin: { ref?: { run_id: string; thread: string; artifact_index: number }; artifact: { title?: string } }): Promise<string | null> {
  if (!pin.ref) return null;
  const key = pinObjectMappingKey(pin.ref);
  try {
    const cached = window.localStorage.getItem(key);
    if (cached) {
      const owned = await fetchOwnedObject(cached);
      if (owned) return cached;
      window.localStorage.removeItem(key);
    }
  } catch {}
  try {
    const minted = await mintObject("artifact_ref", pin.artifact.title || "pinned artifact", {
      run_id: pin.ref.run_id,
      thread: pin.ref.thread,
      artifact_index: pin.ref.artifact_index,
    });
    try { window.localStorage.setItem(key, minted.object_id); } catch {}
    return minted.object_id;
  } catch {
    return null;
  }
}

async function boardPayload(board: Board): Promise<{ intent: ReturnType<typeof boardIntent> & { pins: { kind: string; object_id: string; note?: string }[] }; omitted: number }> {
  const pins: { kind: string; object_id: string; note?: string }[] = [];
  let omitted = 0;
  for (const pin of (board.pins ?? []).slice(0, 20)) {
    const objectId = await mintPinObject(pin);
    if (objectId) {
      const title = typeof pin.artifact.title === "string" ? pin.artifact.title.slice(0, 120) : "";
      pins.push({ kind: "artifact_ref", object_id: objectId, ...(title ? { note: title } : {}) });
    } else {
      omitted += 1;
    }
  }
  return { intent: { ...boardIntent(board), pins }, omitted };
}

export async function syncBoardObject(board: Board): Promise<{ objectId: string; readToken: string; omittedPins: number } | null> {
  if (!persistable(board)) return null;
  const { intent, omitted } = await boardPayload(board);
  const existing = boardObjectMapping(board.id);
  if (existing) {
    const updated = await updateObject(existing, { title: board.title, payload: intent });
    if (updated) {
      return { objectId: existing, readToken: "", omittedPins: omitted };
    }
    clearMapping(board.id);
  }
  try {
    const minted = await mintObject("board", board.title, intent);
    retainMapping(board.id, minted.object_id);
    return { objectId: minted.object_id, readToken: minted.read_token, omittedPins: omitted };
  } catch {
    return null;
  }
}

export async function archiveBoardObject(localId: string): Promise<void> {
  const objectId = boardObjectMapping(localId);
  if (!objectId) return;
  await updateObject(objectId, { archived: true });
  clearMapping(localId);
}

export async function boardShareToken(board: Board): Promise<{ objectId: string; readToken: string; omittedPins: number } | null> {
  const synced = await syncBoardObject(board);
  if (!synced) return null;
  if (synced.readToken) return synced;
  const cached = readTokenFor(synced.objectId);
  if (cached) return { objectId: synced.objectId, readToken: cached, omittedPins: synced.omittedPins };
  const owned = await fetchOwnedObject(synced.objectId);
  return owned?.read_token ? { objectId: synced.objectId, readToken: owned.read_token, omittedPins: synced.omittedPins } : null;
}

let started = false;
export function startBoardSync() {
  if (started || typeof window === "undefined") return;
  started = true;
  const reconcile = () => {
    const boards = listBoards();
    const localIds = new Set(boards.map((board) => board.id));
    for (const board of boards) {
      void syncBoardObject(board);
    }
    try {
      for (let index = 0; index < window.localStorage.length; index += 1) {
        const key = window.localStorage.key(index);
        if (!key?.startsWith("dime_board_object:")) continue;
        const localId = key.slice("dime_board_object:".length);
        if (!localIds.has(localId)) void archiveBoardObject(localId);
      }
    } catch {}
  };
  window.addEventListener("dime:boards", reconcile);
  reconcile();
}
