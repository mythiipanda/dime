import { getClientId } from "./api";

const PINS_KEY = () => `dime_pinned_threads_${getClientId()}`;
const MAX_PINS = 50;

export function loadPinnedThreads(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const rows = JSON.parse(window.localStorage.getItem(PINS_KEY()) ?? "[]");
    if (!Array.isArray(rows)) return [];
    return rows.filter((row): row is string => typeof row === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(row)).slice(0, MAX_PINS);
  } catch {
    return [];
  }
}

export function togglePinnedThread(id: string): string[] {
  const current = loadPinnedThreads();
  const next = current.includes(id) ? current.filter(row => row !== id) : [id, ...current].slice(0, MAX_PINS);
  try {
    window.localStorage.setItem(PINS_KEY(), JSON.stringify(next));
  } catch {
  }
  return next;
}
