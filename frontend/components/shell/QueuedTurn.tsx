"use client";

import { makeAttachment } from "../../lib/attachments";
import { serializeViewContext, type ViewContext } from "../../lib/view-context";
import type { ComposerAttachment } from "../../lib/attachments";
import type { ReactNode } from "react";

type QueuedItem = { text: string; context?: ViewContext };

export function queuedRestorePieces(item: QueuedItem): { attachments: ComposerAttachment[]; stagedContext: ViewContext | null } {
  const userFiles = item.context?.entities?.user_files;
  const attachments: ComposerAttachment[] = Array.isArray(userFiles)
    ? userFiles.flatMap((file, index) => {
        if (!file || typeof file !== "object") return [];
        const entry = file as { name?: unknown; content?: unknown; truncated?: unknown };
        if (typeof entry.name !== "string" || typeof entry.content !== "string") return [];
        return [{ ...makeAttachment(`restored-${Date.now()}-${index}`, entry.name, entry.content), truncated: entry.truncated === true }];
      })
    : [];
  const stagedContext = item.context && item.context.kind !== "user_data"
    ? { ...item.context, entities: Object.fromEntries(Object.entries(item.context.entities).filter(([key]) => key !== "user_files")) }
    : null;
  return { attachments, stagedContext };
}

export function QueuedTurnRow({ children, onCancel, paused = false, onSendNow, sendNowDisabled = false }: { children: ReactNode; onCancel: () => void; paused?: boolean; onSendNow?: () => void; sendNowDisabled?: boolean }) {
  return <div aria-label={paused ? "Queued message paused — send it explicitly or cancel" : "Queued message sends when the current answer finishes"}>
    {children}
    <div className="composer-edit queued-edit">
      <span>{paused ? "Paused" : "Queued — sends when the current answer finishes"}</span>
      {paused && onSendNow ? <button type="button" aria-label="Send queued message now" className="queued-cancel queued-send-now" disabled={sendNowDisabled} onClick={onSendNow}>Send now</button> : null}
      <button type="button" aria-label="Cancel queued message" className="queued-cancel" onClick={onCancel}>Cancel</button>
    </div>
  </div>;
}

export function queuedWireText(item: QueuedItem): string {
  return item.context ? serializeViewContext(item.context, item.text) : item.text;
}
