import { useEffect, useState } from "react";
import { serializeViewContext, type ViewContext } from "@/lib/view-context";

export type QueuedMessage = { text: string; context?: ViewContext; seed?: { start: number; end: number; text: string } | null; paused?: boolean };

type QueueDeps = {
  live: unknown;
  runOutcome: { current: "done" | "error" | "stopped" | null };
  tabId: string;
  onSubmit?: (text: string) => void;
  appendMessage: (tabId: string, message: { role: "user"; text: string }) => void;
  runSubmission: (text: string, context: ViewContext | undefined, tabId: string) => void;
  setFollowing: (value: boolean) => void;
};

export function useChatQueue({ live, runOutcome, tabId, onSubmit, appendMessage, runSubmission, setFollowing }: QueueDeps) {
  const [pending, setPending] = useState<QueuedMessage | null>(null);
  const drainPending = (item: QueuedMessage) => {
    setPending(null);
    const text = item.text.trim();
    onSubmit?.(text);
    const turnText = item.context ? serializeViewContext(item.context, text) : text;
    appendMessage(tabId, { role: "user", text: turnText });
    runSubmission(text, item.context, tabId);
    setFollowing(true);
  };
  useEffect(() => {
    if (live || !pending) return;
    if (runOutcome.current !== "done") {
      if (!pending.paused) setPending(cur => (cur ? { ...cur, paused: true } : cur));
      return;
    }
    runOutcome.current = null;
    drainPending(pending);
  }, [live, pending]);
  const cancelPending = (): QueuedMessage | null => {
    if (!pending) return null;
    const item = pending;
    setPending(null);
    return item;
  };
  const sendPendingNow = () => {
    const item = pending;
    if (!item) return;
    if (live) {
      setPending(cur => (cur ? { ...cur, paused: false } : cur));
      return;
    }
    runOutcome.current = null;
    drainPending(item);
  };
  return { pending, setPending, cancelPending, sendPendingNow };
}
