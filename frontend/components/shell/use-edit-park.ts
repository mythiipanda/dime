import { useEffect, useLayoutEffect, useRef } from "react";
import type { ComposerAttachment } from "../../lib/attachments";
import type { AskSeedRange } from "../../lib/ask-handoff";
import { loadChatContinuity, patchChatContinuity, type EditParkBundle } from "../../lib/chat-continuity";
import type { ViewContext } from "../../lib/view-context";

type EditParkDeps = {
  thread: string;
  editing: unknown;
  draft: string;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  scrollRef: React.RefObject<HTMLElement | null>;
  editEndReason: React.RefObject<"cancel" | "submit" | null>;
  beginEdit: (index: number) => void;
  setDraft: (text: string) => void;
  attachments: ComposerAttachment[];
  setAttachments: (next: ComposerAttachment[]) => void;
  handoff: { context: ViewContext | null; clear: () => void; restore: (context: ViewContext, seed: AskSeedRange | null, restoredDraft: string) => void; captureSeed: () => AskSeedRange | null };
};

export function useEditPark({ thread, editing, draft, inputRef, scrollRef, editEndReason, beginEdit, setDraft, attachments, setAttachments, handoff }: EditParkDeps) {
  const editPark = useRef<EditParkBundle | null>(null);
  const pendingRestore = useRef<{ text: string; caret: { start: number; end: number } | null; inputScroll: number | null } | null>(null);
  const restoreInputScrollRef = useRef<(inputScroll: number) => void>(() => {});
  const tryApplyPending = (): boolean => {
    const pending = pendingRestore.current;
    if (!pending) return false;
    const input = inputRef.current;
    if (!input || input.value !== pending.text) return false;
    if (pending.caret) {
      input.focus({ preventScroll: true });
      input.setSelectionRange(Math.min(pending.caret.start, input.value.length), Math.min(pending.caret.end, input.value.length));
    }
    if (pending.inputScroll != null) restoreInputScrollRef.current(pending.inputScroll);
    pendingRestore.current = null;
    return true;
  };
  const restoreInputScroll = (inputScroll: number) => {
    let cancelled = false;
    const input = inputRef.current;
    if (!input) return;
    const cancel = () => { cancelled = true; };
    input.addEventListener("wheel", cancel, { once: true });
    input.addEventListener("keydown", cancel, { once: true });
    input.addEventListener("touchmove", cancel, { once: true });
    let frames = 0;
    const step = () => {
      if (cancelled) return;
      const el = inputRef.current;
      if (!el) return;
      const target = Math.min(inputScroll, Math.max(0, el.scrollHeight - el.clientHeight));
      el.scrollTop = target;
      frames += 1;
      if (frames < 24 && typeof requestAnimationFrame === "function") requestAnimationFrame(step);
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => requestAnimationFrame(step));
    else step();
  };
  restoreInputScrollRef.current = restoreInputScroll;
  const restoreBundle = (parked: EditParkBundle, restoreScroll: boolean) => {
    setAttachments(parked.attachments);
    if (parked.context) handoff.restore(parked.context, parked.seed, parked.draftText);
    else handoff.clear();
    if (parked.caret || typeof parked.inputScrollTop === "number") {
      pendingRestore.current = {
        text: parked.draftText,
        caret: parked.caret ?? null,
        inputScroll: typeof parked.inputScrollTop === "number" ? parked.inputScrollTop : null,
      };
      tryApplyPending();
    }
    if (restoreScroll && typeof parked.scrollTop === "number") {
      const scroll = parked.scrollTop;
      const applyScroll = () => {
        const transcript = scrollRef.current;
        if (transcript) transcript.scrollTop = scroll;
      };
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => requestAnimationFrame(applyScroll));
      else setTimeout(applyScroll, 0);
    }
  };
  const startEdit = (index: number) => {
    if (!editing) {
      const input = inputRef.current;
      const bundle: EditParkBundle = {
        draftText: draft,
        caret: input ? { start: input.selectionStart, end: input.selectionEnd } : null,
        attachments,
        context: handoff.context ?? null,
        seed: handoff.captureSeed(),
        scrollTop: scrollRef.current?.scrollTop ?? document.querySelector(".conversation")?.scrollTop ?? null,
        inputScrollTop: input ? input.scrollTop : null,
      };
      editPark.current = bundle;
      patchChatContinuity(thread, bundle.caret ? { editPark: bundle, caret: bundle.caret } : { editPark: bundle });
      if (attachments.length) setAttachments([]);
      handoff.clear();
    }
    pendingRestore.current = null;
    beginEdit(index);
  };
  const restoreEditPark = (restoreScroll = true) => {
    const parked = editPark.current;
    editPark.current = null;
    patchChatContinuity(thread, { editPark: null });
    if (!parked) return;
    restoreBundle(parked, restoreScroll);
  };
  useEffect(() => {
    const orphaned = loadChatContinuity(thread)?.editPark;
    if (!orphaned) return;
    patchChatContinuity(thread, { editPark: null });
    setDraft(orphaned.draftText);
    restoreBundle(orphaned, false);
  }, []);
  useLayoutEffect(() => {
    tryApplyPending();
  }, [draft]);
  const wasEditing = useRef(false);
  useLayoutEffect(() => {
    if (wasEditing.current && !editing) restoreEditPark(editEndReason.current !== "submit");
    wasEditing.current = !!editing;
  }, [editing]);
  return { startEdit };
}
