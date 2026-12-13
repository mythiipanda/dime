"use client";

import { useEffect, useRef, useState } from "react";
import { consumeAskHandoff, mergeAskHandoff } from "../../lib/ask-handoff";
import { loadChatContinuity, patchChatContinuity } from "../../lib/chat-continuity";
import { saveWorkflowDraft, type WorkflowDraft } from "../../lib/workflow-drafts";
import type { ViewContext } from "../../lib/view-context";

export function useAskHandoff({
  thread,
  replay,
  workflowDraft,
  setWorkflowDraft,
  onWorkflowConsumed,
  draft,
  setDraft,
  inputRef,
}: {
  thread: string;
  replay: string | null;
  workflowDraft: WorkflowDraft | null;
  setWorkflowDraft: (next: WorkflowDraft | null) => void;
  onWorkflowConsumed?: () => void;
  draft: string;
  setDraft: (text: string) => void;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
}): { context: ViewContext | null; dismiss: (currentDraft: string) => void } {
  const [handoffContext, setHandoffContext] = useState<ViewContext | null>(null);
  const [seedText, setSeedText] = useState<string | null>(null);
  const handoffConsumed = useRef(false);
  useEffect(() => {
    if (handoffConsumed.current || replay) return;
    handoffConsumed.current = true;
    const handoff = consumeAskHandoff();
    if (!handoff) return;
    const base = workflowDraft ? workflowDraft.text : draft;
    const merged = mergeAskHandoff(base, handoff.text);
    if (!merged.trim()) return;
    if (workflowDraft) {
      const edited = { ...workflowDraft, text: merged, edited: true };
      saveWorkflowDraft(edited);
      setWorkflowDraft(edited);
      onWorkflowConsumed?.();
    }
    setDraft(merged);
    if (handoff.context) setHandoffContext(handoff.context);
    setSeedText(handoff.text);
    const userContent = base.trimEnd();
    const storedCaret = loadChatContinuity(thread)?.caret ?? null;
    let start: number;
    let end: number;
    if (userContent.trim() && storedCaret) {
      end = Math.min(storedCaret.end, userContent.length);
      start = Math.min(storedCaret.start, end);
    } else if (userContent.trim()) {
      start = userContent.length;
      end = userContent.length;
    } else {
      start = merged.length;
      end = merged.length;
    }
    patchChatContinuity(thread, { caret: { start, end } });
    const focusComposer = () => {
      const input = inputRef.current;
      if (!input) return;
      input.focus({ preventScroll: true });
      input.setSelectionRange(Math.min(start, input.value.length), Math.min(end, input.value.length));
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(focusComposer);
    else setTimeout(focusComposer, 0);
  }, [replay]);
  const dismiss = (currentDraft: string) => {
    let next = currentDraft;
    if (seedText) {
      if (currentDraft === seedText) next = "";
      else if (currentDraft.endsWith(seedText)) next = currentDraft.slice(0, currentDraft.length - seedText.length).trimEnd();
    }
    if (next !== currentDraft) setDraft(next);
    setHandoffContext(null);
    setSeedText(null);
    const storedCaret = loadChatContinuity(thread)?.caret ?? null;
    const end = Math.min(storedCaret?.end ?? next.length, next.length);
    const start = Math.min(storedCaret?.start ?? end, end);
    patchChatContinuity(thread, { caret: { start, end } });
    const focusComposer = () => {
      const input = inputRef.current;
      if (!input) return;
      input.focus({ preventScroll: true });
      input.setSelectionRange(Math.min(start, input.value.length), Math.min(end, input.value.length));
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(focusComposer);
    else setTimeout(focusComposer, 0);
  };
  return { context: handoffContext, dismiss };
}
