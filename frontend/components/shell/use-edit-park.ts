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
  historyLoading: boolean;
  editEndReason: React.RefObject<"cancel" | "submit" | null>;
  beginEdit: (index: number) => void;
  setDraft: (text: string) => void;
  attachments: ComposerAttachment[];
  setAttachments: (next: ComposerAttachment[]) => void;
  handoff: { context: ViewContext | null; clear: () => void; restore: (context: ViewContext, seed: AskSeedRange | null, restoredDraft: string) => void; captureSeed: () => AskSeedRange | null };
};

export function useEditPark({ thread, editing, draft, inputRef, scrollRef, historyLoading, editEndReason, beginEdit, setDraft, attachments, setAttachments, handoff }: EditParkDeps) {
  const editPark = useRef<EditParkBundle | null>(null);
  const pendingRestore = useRef<{ text: string; caret: { start: number; end: number } | null; inputScroll: number | null } | null>(null);
  const tryApplyPending = (): boolean => {
    const pending = pendingRestore.current;
    if (!pending) return false;
    const input = inputRef.current;
    if (!input || input.value !== pending.text) return false;
    if (pending.caret) {
      input.focus({ preventScroll: true });
      input.setSelectionRange(Math.min(pending.caret.start, input.value.length), Math.min(pending.caret.end, input.value.length));
    }
    pendingRestore.current = null;
    return true;
  };
  const pendingInputScroll = useRef<{ text: string; scroll: number } | null>(null);
  const applyInputScroll = () => {
    const pending = pendingInputScroll.current;
    if (!pending || historyLoading) return;
    const input = inputRef.current;
    if (!input || input.value !== pending.text) return;
    const write = () => {
      const el = inputRef.current;
      if (!el || el.value !== pending.text) return;
      el.scrollTop = Math.min(pending.scroll, Math.max(0, el.scrollHeight - el.clientHeight));
    };
    pendingInputScroll.current = null;
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(write);
    else write();
  };
  const restoreBundle = (parked: EditParkBundle, restoreScroll: boolean) => {
    setAttachments(parked.attachments);
    if (parked.context) handoff.restore(parked.context, parked.seed, parked.draftText);
    else handoff.clear();
    if (parked.caret) {
      pendingRestore.current = { text: parked.draftText, caret: parked.caret, inputScroll: null };
      tryApplyPending();
    }
    if (typeof parked.inputScrollTop === "number") {
      pendingInputScroll.current = { text: parked.draftText, scroll: parked.inputScrollTop };
      applyInputScroll();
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
    pendingInputScroll.current = null;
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
  useEffect(() => {
    const cancel = (event: Event) => {
      if (event.target === inputRef.current) pendingInputScroll.current = null;
    };
    document.addEventListener("wheel", cancel, { capture: true });
    document.addEventListener("keydown", cancel, { capture: true });
    document.addEventListener("touchmove", cancel, { capture: true });
    return () => {
      document.removeEventListener("wheel", cancel, { capture: true });
      document.removeEventListener("keydown", cancel, { capture: true });
      document.removeEventListener("touchmove", cancel, { capture: true });
    };
  }, [inputRef]);
  useLayoutEffect(() => {
    tryApplyPending();
    applyInputScroll();
  }, [draft, historyLoading]);
  const wasEditing = useRef(false);
  useLayoutEffect(() => {
    if (wasEditing.current && !editing) restoreEditPark(editEndReason.current !== "submit");
    wasEditing.current = !!editing;
  }, [editing]);
  return { startEdit };
}
