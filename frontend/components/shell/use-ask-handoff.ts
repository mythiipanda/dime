"use client";

import { useEffect, useRef, useState } from "react";
import { adjustAskSeedRange, consumeAskHandoff, locateAskSeed, mergeAskHandoff, removeAskSeed, type AskSeedRange } from "../../lib/ask-handoff";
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
}): { context: ViewContext | null; dismiss: (currentDraft: string) => void; clear: () => void; restore: (context: ViewContext, seed: AskSeedRange | null, restoredDraft: string) => void; captureSeed: () => AskSeedRange | null } {
  const [handoffContext, setHandoffContext] = useState<ViewContext | null>(null);
  const seedRange = useRef<AskSeedRange | null>(null);
  const previousDraft = useRef(draft);
  const appliedSeedDraft = useRef<string | null>(null);
  const handoffConsumed = useRef(false);
  useEffect(() => {
    const previous = previousDraft.current;
    previousDraft.current = draft;
    if (appliedSeedDraft.current === draft) {
      appliedSeedDraft.current = null;
      return;
    }
    if (previous === draft || !seedRange.current) return;
    const adjusted = adjustAskSeedRange(seedRange.current, previous, draft);
    seedRange.current = adjusted;
    if (!adjusted) setHandoffContext(null);
  }, [draft]);
  useEffect(() => {
    if (handoffConsumed.current || replay) return;
    handoffConsumed.current = true;
    const handoff = consumeAskHandoff();
    if (!handoff) {
      const stored = loadChatContinuity(thread)?.stagedContext;
      if (!stored) return;
      seedRange.current = stored.seed && draft.slice(stored.seed.start, stored.seed.end) === stored.seed.text ? stored.seed : null;
      appliedSeedDraft.current = draft;
      setHandoffContext(stored.context);
      return;
    }
    const base = workflowDraft ? workflowDraft.text : draft;
    const merged = mergeAskHandoff(base, handoff.text);
    if (!merged.trim()) return;
    if (workflowDraft) {
      const edited = { ...workflowDraft, text: merged, edited: true };
      saveWorkflowDraft(edited);
      setWorkflowDraft(edited);
      onWorkflowConsumed?.();
    }
    seedRange.current = locateAskSeed(base, handoff.text);
    appliedSeedDraft.current = merged;
    setDraft(merged);
    if (handoff.context) setHandoffContext(handoff.context);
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
  const clear = () => {
    seedRange.current = null;
    setHandoffContext(null);
  };
  const dismiss = (currentDraft: string) => {
    const range = seedRange.current;
    const next = range ? removeAskSeed(currentDraft, range) ?? currentDraft : currentDraft;
    if (next !== currentDraft) setDraft(next);
    clear();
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
  useEffect(() => {
    if (replay) return;
    patchChatContinuity(thread, { stagedContext: handoffContext ? { context: handoffContext, seed: seedRange.current } : null });
  }, [handoffContext, draft, thread, replay]);
  const restore = (context: ViewContext, seed: AskSeedRange | null, restoredDraft: string) => {
    seedRange.current = seed && restoredDraft.slice(seed.start, seed.end) === seed.text ? seed : null;
    appliedSeedDraft.current = restoredDraft;
    setHandoffContext(context);
  };
  const captureSeed = () => seedRange.current;
  return { context: handoffContext, dismiss, clear, restore, captureSeed };
}
