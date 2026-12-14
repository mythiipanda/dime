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
  const handoffConsumed = useRef(false);
  useEffect(() => {
    const previous = previousDraft.current;
    previousDraft.current = draft;
    const range = seedRange.current;
    if (!range || previous === draft) return;
    if (draft.slice(range.start, range.end) === range.text) return;
    const adjusted = adjustAskSeedRange(range, previous, draft);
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
      const validSeed = stored.seed && draft.slice(stored.seed.start, stored.seed.end) === stored.seed.text ? stored.seed : null;
      if (stored.seed && !validSeed) return;
      seedRange.current = validSeed;
      setHandoffContext(stored.context);
      return;
    }
    const base = workflowDraft ? workflowDraft.text : draft;
    const storedStaged = loadChatContinuity(thread)?.stagedContext ?? null;
    const oldSeed = storedStaged?.seed ?? null;
    const bothComparisons = storedStaged?.context?.kind === "compare" && handoff.context?.kind === "compare";
    const replacing = !!(bothComparisons && oldSeed && base.slice(oldSeed.start, oldSeed.end) === oldSeed.text);
    const addition = handoff.text.trim();
    let merged: string;
    let nextSeed: AskSeedRange | null;
    if (replacing && oldSeed) {
      merged = `${base.slice(0, oldSeed.start)}${addition}${base.slice(oldSeed.end)}`;
      nextSeed = { start: oldSeed.start, end: oldSeed.start + addition.length, text: addition };
    } else {
      merged = mergeAskHandoff(base, handoff.text);
      nextSeed = locateAskSeed(base, handoff.text);
    }
    if (!merged.trim()) return;
    if (workflowDraft) {
      const edited = { ...workflowDraft, text: merged, edited: true };
      saveWorkflowDraft(edited);
      setWorkflowDraft(edited);
      onWorkflowConsumed?.();
    }
    seedRange.current = nextSeed;
    setDraft(merged);
    if (handoff.context) setHandoffContext(handoff.context);
    const userContent = base.trimEnd();
    const storedCaret = loadChatContinuity(thread)?.caret ?? null;
    const delta = replacing && oldSeed ? addition.length - (oldSeed.end - oldSeed.start) : 0;
    const shiftCaret = (position: number) => {
      if (!replacing || !oldSeed) return position;
      const newEnd = oldSeed.start + addition.length;
      if (position <= oldSeed.start) return position;
      if (position < oldSeed.end) return newEnd;
      return Math.max(newEnd, position + delta);
    };
    let start: number;
    let end: number;
    if (userContent.trim() && storedCaret) {
      end = Math.min(shiftCaret(storedCaret.end), merged.length);
      start = Math.min(shiftCaret(storedCaret.start), end);
    } else if (userContent.trim() && !replacing) {
      start = userContent.length;
      end = userContent.length;
    } else if (!userContent.trim()) {
      start = merged.length;
      end = merged.length;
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
    setHandoffContext(context);
  };
  const captureSeed = () => seedRange.current;
  return { context: handoffContext, dismiss, clear, restore, captureSeed };
}
