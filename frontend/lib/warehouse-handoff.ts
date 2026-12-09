const KEY = "dime_warehouse_shot_handoff_v1";

export interface WarehouseShotHandoff {
  player: string;
}

export function consumeWarehouseShotHandoff(): WarehouseShotHandoff | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(KEY);
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const player = (parsed as Record<string, unknown>).player;
    return typeof player === "string" && player.trim() ? { player: player.trim() } : null;
  } catch {
    return null;
  }
}

export function navigateToWarehouseShotChart(player: string) {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify({ player }));
  } catch {}
  window.dispatchEvent(new CustomEvent("dime:navigate", { detail: { tab: "data" } }));
}
