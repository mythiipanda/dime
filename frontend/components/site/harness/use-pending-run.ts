import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { cancelChatRun, getThreadRunStatus, type ChatRequest } from "@/lib/api";
import {
  attachChatRunId, cacheChatRun, clearPendingChatRun, loadPendingChatRun,
  pendingRunCompleted, pendingRunExpired, savePendingChatRun, type PendingChatRun,
} from "@/lib/chat-persistence";
import { DimeStream } from "@/lib/dime-stream";

type Phase = "checking" | "working" | "saving" | "offline" | "stopping";

export function usePendingRun(thread: string | undefined, live: boolean) {
  const [pending, setPending] = useState<PendingChatRun | null>(null);
  const [phase, setPhase] = useState<Phase>("checking");
  const [checking, setChecking] = useState(false);
  const [check, setCheck] = useState(0);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const refresh = () => setCheck(value => value + 1);
  const stopping = phase === "stopping";

  useEffect(() => {
    setPending(thread ? loadPendingChatRun(thread) : null);
    setPhase("checking");
  }, [thread]);

  function track(request: ChatRequest, question: string) {
    if (!thread) return;
    const turn = savePendingChatRun(thread, question);
    setPending(turn);
    setPhase("checking");
    request.onRunId = runId => {
      attachChatRunId(thread, turn, runId);
      setPending(current => current === turn ? { ...turn, runId } : current);
    };
  }

  function clear(question?: string) {
    if (!thread) return;
    clearPendingChatRun(thread, question);
    setPending(current => question && current?.question !== question ? current : null);
  }

  const settle = useCallback((turn: PendingChatRun, outcome: "complete" | "cancelled" | "missing") => {
    if (!thread) return;
    if (outcome !== "complete") {
      const stream = new DimeStream();
      stream.fail(outcome === "cancelled" ? "cancelled" : "incomplete_run", "");
      stream.finish();
      cacheChatRun(thread, turn.question, stream.snapshot(), turn.runId);
    }
    clearPendingChatRun(thread, turn.question, turn.runId);
    setPending(current => current === turn ? null : current);
    setHistoryRefresh(value => value + 1);
    window.dispatchEvent(new window.Event("dime:threads-changed"));
    window.dispatchEvent(new window.Event("dime:work-changed"));
  }, [thread]);

  useEffect(() => {
    if (!thread || !pending || live || stopping) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      setChecking(true);
      const status = await getThreadRunStatus(thread);
      if (cancelled) return;
      setChecking(false);
      if (status.serverReachable && status.runs.some(run => pendingRunCompleted(run, pending))) {
        settle(pending, "complete");
        return;
      }
      const active = status.pending?.find(run => run.id === pending.runId);
      if (!active && ((status.pending && pending.runId) || pendingRunExpired(pending))) {
        settle(pending, "missing");
        return;
      }
      setPhase(!status.serverReachable ? "offline" : active && !active.stoppable ? "saving" : "working");
      timer = setTimeout(poll, 4000);
    };
    void poll();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [thread, pending, live, stopping, check, settle]);

  async function stop() {
    if (!thread || !pending?.runId || phase !== "working") return;
    setPhase("stopping");
    const stopped = await cancelChatRun(pending.runId, thread);
    setPhase("checking");
    if (stopped) settle(pending, "cancelled");
    else toast.error("Couldn’t confirm the stop. Checking for an answer.");
  }

  return { pending, phase, checking, refresh, stop, track, clear, historyRefresh };
}
