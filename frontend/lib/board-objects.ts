import { boardIsCurrent, boardsArePersistent, boardScope, isLegacyBoard, type Board, type BoardChange } from "./boards";
import { fetchOwnedObject, mintObject, readTokenFor, updateObjectDetailed } from "./objects-client";
import { toolDraftScope } from "./tool-draft-scope";

const mappingKey = (localId: string, scope: string) => `dime_board_object${scope}:${localId}`;
const unsavedMappings = new WeakMap<Window, Map<string, string | null>>();

export function boardObjectMapping(localId: string, scope = boardScope()): string | null {
  const key = mappingKey(localId, scope);
  try {
    const pending = unsavedMappings.get(window);
    if (pending?.has(key)) return pending.get(key) ?? null;
    const stored = window.localStorage.getItem(key);
    if (stored === null && isLegacyBoard(localId, scope)) return window.localStorage.getItem(mappingKey(localId, ""));
    return stored || null;
  } catch { return null; }
}

function retainMapping(localId: string, objectId: string | null, scope: string) {
  const key = mappingKey(localId, scope);
  try {
    if (objectId || isLegacyBoard(localId, scope)) window.localStorage.setItem(key, objectId ?? "");
    else window.localStorage.removeItem(key);
    unsavedMappings.get(window)?.delete(key);
  } catch {
    const pending = unsavedMappings.get(window) ?? new Map<string, string | null>();
    pending.set(key, objectId);
    unsavedMappings.set(window, pending);
  }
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

export async function mintPinObject(pin: { ref?: { run_id: string; thread: string; artifact_index: number }; artifact: { title?: string } }): Promise<string | null> {
  if (!pin.ref) return null;
  const scope = toolDraftScope();
  if (scope === null || scope !== boardScope()) return null;
  const key = `dime_pin_object${scope}:${pin.ref.run_id}:${pin.ref.artifact_index}`;
  try {
    const cached = window.localStorage.getItem(key);
    if (cached) {
      const owned = await fetchOwnedObject(cached);
      return owned && scope === toolDraftScope() ? cached : null;
    }
  } catch {}
  try {
    const minted = await mintObject("artifact_ref", pin.artifact.title || "pinned artifact", {
      run_id: pin.ref.run_id,
      thread: pin.ref.thread,
      artifact_index: pin.ref.artifact_index,
    });
    try { window.localStorage.setItem(key, minted.object_id); } catch {}
    return scope === toolDraftScope() ? minted.object_id : null;
  } catch {
    return null;
  }
}

async function boardPayload(board: Board): Promise<{ intent: ReturnType<typeof boardIntent> & { pins: { kind: string; object_id: string; note?: string }[] }; omitted: number } | null> {
  const pins: { kind: string; object_id: string; note?: string }[] = [];
  let omitted = Math.max(0, (board.pins?.length ?? 0) - 20);
  for (const pin of (board.pins ?? []).slice(0, 20)) {
    if (!boardIsCurrent(board)) return null;
    const objectId = await mintPinObject(pin);
    if (objectId) {
      pins.push({ kind: "artifact_ref", object_id: objectId });
    } else {
      omitted += 1;
    }
  }
  return { intent: { ...boardIntent(board), pins }, omitted };
}

// Two edits during the first mint must update the same object. A queued delete
// must also wait for that mint rather than looking for the mapping too soon.
const writes = new Map<string, Promise<unknown>>();
async function enqueue<T>(id: string, scope: string, action: () => Promise<T>) {
  const key = mappingKey(id, scope);
  const write = Promise.resolve(writes.get(key)).then(action);
  writes.set(key, write);
  try { return await write; }
  finally { if (writes.get(key) === write) writes.delete(key); }
}

export async function syncBoardObject(board: Board): Promise<{ objectId: string; readToken: string; omittedPins: number } | null> {
  const scope = toolDraftScope();
  if (scope === null || scope !== boardScope() || !boardIsCurrent(board) || !persistable(board)) return null;
  return enqueue(board.id, scope, async () => {
    if (scope !== toolDraftScope()) return null;
    const payload = await boardPayload(board);
    if (!payload || scope !== toolDraftScope()) return null;
    const { intent, omitted } = payload;
    const existing = boardObjectMapping(board.id, scope);
    if (existing) {
      const result = await updateObjectDetailed(existing, { title: board.title, payload: intent });
      if (scope !== toolDraftScope()) return null;
      if (result.ok) {
        if (unsavedMappings.get(window)?.has(mappingKey(board.id, scope))) retainMapping(board.id, existing, scope);
        return { objectId: existing, readToken: "", omittedPins: omitted };
      }
      if (!result.permanent) return null;
    }
    try {
      const minted = await mintObject("board", board.title, intent);
      retainMapping(board.id, minted.object_id, scope);
      if (scope !== toolDraftScope()) return null;
      return { objectId: minted.object_id, readToken: minted.read_token, omittedPins: omitted };
    } catch { return null; }
  });
}

export async function archiveBoardObject(localId: string): Promise<void> {
  const scope = toolDraftScope();
  if (scope === null || scope !== boardScope()) return;
  await enqueue(localId, scope, async () => {
    if (scope !== toolDraftScope()) return;
    const objectId = boardObjectMapping(localId, scope);
    if (!objectId) return;
    const result = await updateObjectDetailed(objectId, { archived: true });
    if (result.ok || result.permanent) retainMapping(localId, null, scope);
  });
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

export function startBoardSync() {
  function sync(event: Event) {
    const change = (event as CustomEvent<BoardChange>).detail;
    if (!change || !boardsArePersistent()) return;
    if ("saved" in change) void syncBoardObject(change.saved);
    else if (change.deleted) void archiveBoardObject(change.deleted);
  }
  window.addEventListener("dime:boards", sync);
  return () => window.removeEventListener("dime:boards", sync);
}
