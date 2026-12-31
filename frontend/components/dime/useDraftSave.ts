"use client";

import { useCallback, useEffect, useMemo, useState, type MouseEvent } from "react";
import type { SyncStatusState } from "@/components/ds/SyncStatus";

type Save = () => Promise<boolean>;
type Session = {
  active: boolean;
  pending?: { save: Save };
  writing?: Promise<boolean>;
  timer?: number;
};

async function attempt(save: Save) {
  try {
    return await save();
  } catch {
    return false;
  }
}

export function useDraftSave(scope: string, delay = 600) {
  const [status, setStatus] = useState<SyncStatusState>("synced");
  const session = useMemo<Session>(() => ({ active: false }), [scope]);

  const flush = useCallback((): Promise<boolean> => {
    window.clearTimeout(session.timer);
    session.timer = undefined;
    if (session.writing) return session.writing;
    if (!session.pending) return Promise.resolve(true);

    async function write() {
      try {
        if (session.active) setStatus("syncing");
        while (session.pending) {
          const submitted = session.pending;
          const ok = await attempt(submitted.save);
          // A newer edit supersedes this snapshot, even if this request failed.
          if (session.pending !== submitted) continue;
          if (ok) session.pending = undefined;
          if (session.active) setStatus(ok ? "synced" : "save-failed");
          return ok;
        }
        return true;
      } finally {
        session.writing = undefined;
      }
    }
    session.writing = write();
    return session.writing;
  }, [session]);

  const queue = useCallback((save: Save) => {
    if (!session.active) return;
    session.pending = { save };
    if (session.writing) return;
    setStatus("session-only");
    window.clearTimeout(session.timer);
    session.timer = window.setTimeout(flush, delay);
  }, [session, delay, flush]);

  useEffect(() => {
    session.active = true;
    setStatus("synced");
    function savePending() {
      if (session.timer !== undefined) void flush();
    }
    function prepareClose(event: Event) {
      if (!session.pending) return;
      const { waitUntil } = (event as CustomEvent<{ waitUntil: (save: Promise<boolean>) => void }>).detail;
      // A failed save waits for an explicit retry.
      savePending();
      waitUntil(session.writing ?? Promise.resolve(false));
    }
    function protectDraft(event: BeforeUnloadEvent) {
      if (!session.pending) return;
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("dime:prepare-close", prepareClose);
    window.addEventListener("pagehide", savePending);
    window.addEventListener("beforeunload", protectDraft);
    return () => {
      session.active = false;
      window.removeEventListener("dime:prepare-close", prepareClose);
      window.removeEventListener("pagehide", savePending);
      window.removeEventListener("beforeunload", protectDraft);
      savePending();
    };
  }, [session, flush]);

  async function onNavigate(event: MouseEvent<HTMLAnchorElement>) {
    if (!session.pending || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const link = event.currentTarget;
    if (session.timer === undefined && !session.writing) return;
    if (await flush() && session.active && !session.pending) window.location.assign(link.href);
  }

  return { queue, flush, status, onNavigate };
}
