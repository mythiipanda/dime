import { useEffect, useRef } from "react";
import type { ComposerAttachment } from "../../lib/attachments";
import type { AskSeedRange } from "../../lib/ask-handoff";
import { loadChatContinuity, patchChatContinuity, type EditParkBundle } from "../../lib/chat-continuity";
import type { ViewContext } from "../../lib/view-context";

type EditParkDeps = {
  thread: string;
  editing: unknown;
  draft: string;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  beginEdit: (index: number) => void;
  setDraft: (text: string) => void;
  attachments: ComposerAttachment[];
  setAttachments: (next: ComposerAttachment[]) => void;
  handoff: { context: ViewContext | null; clear: () => void; restore: (context: ViewContext, seed: AskSeedRange | null, restoredDraft: string) => void; captureSeed: () => AskSeedRange | null };
};

export function useEditPark({ thread, editing, draft, inputRef, beginEdit, setDraft, attachments, setAttachments, handoff }: EditParkDeps) {
  const editPark = useRef<EditParkBundle | null>(null);
  const restoreCaret = (caret: { start: number; end: number }) => {
    const apply = () => {
      const input = inputRef.current;
      if (!input) return;
      input.focus({ preventScroll: true });
      input.setSelectionRange(Math.min(caret.start, input.value.length), Math.min(caret.end, input.value.length));
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(apply);
    else setTimeout(apply, 0);
  };
  const restoreBundle = (parked: EditParkBundle) => {
    setAttachments(parked.attachments);
    if (parked.context) handoff.restore(parked.context, parked.seed, parked.draftText);
    else handoff.clear();
    if (parked.caret) restoreCaret(parked.caret);
    if (typeof parked.scrollTop === "number") {
      const scroll = parked.scrollTop;
      const applyScroll = () => {
        const transcript = document.querySelector(".conversation");
        if (transcript) transcript.scrollTop = scroll;
      };
      requestAnimationFrame(applyScroll);
      for (const ms of [120, 320, 560]) window.setTimeout(applyScroll, ms);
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
        scrollTop: document.querySelector(".conversation")?.scrollTop ?? null,
      };
      editPark.current = bundle;
      patchChatContinuity(thread, { editPark: bundle });
      if (attachments.length) setAttachments([]);
      handoff.clear();
    }
    beginEdit(index);
  };
  const restoreEditPark = () => {
    const parked = editPark.current;
    editPark.current = null;
    patchChatContinuity(thread, { editPark: null });
    if (!parked) return;
    restoreBundle(parked);
  };
  useEffect(() => {
    const orphaned = loadChatContinuity(thread)?.editPark;
    if (!orphaned) return;
    patchChatContinuity(thread, { editPark: null });
    setDraft(orphaned.draftText);
    restoreBundle(orphaned);
  }, []);
  const wasEditing = useRef(false);
  useEffect(() => {
    if (wasEditing.current && !editing) restoreEditPark();
    wasEditing.current = !!editing;
  }, [editing]);
  return { startEdit };
}
