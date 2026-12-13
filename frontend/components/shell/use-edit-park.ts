import { useEffect, useRef } from "react";
import type { ComposerAttachment } from "../../lib/attachments";
import type { AskSeedRange } from "../../lib/ask-handoff";
import type { ViewContext } from "../../lib/view-context";

type EditParkDeps = {
  editing: unknown;
  draft: string;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  beginEdit: (index: number) => void;
  attachments: ComposerAttachment[];
  setAttachments: (next: ComposerAttachment[]) => void;
  handoff: { context: ViewContext | null; clear: () => void; restore: (context: ViewContext, seed: AskSeedRange | null, restoredDraft: string) => void; captureSeed: () => AskSeedRange | null };
};

export function useEditPark({ editing, draft, inputRef, beginEdit, attachments, setAttachments, handoff }: EditParkDeps) {
  const editPark = useRef<{ draftText: string; caret: { start: number; end: number } | null; attachments: ComposerAttachment[]; context: ViewContext | null; seed: AskSeedRange | null } | null>(null);
  const startEdit = (index: number) => {
    if (!editing) {
      const input = inputRef.current;
      editPark.current = {
        draftText: draft,
        caret: input ? { start: input.selectionStart, end: input.selectionEnd } : null,
        attachments,
        context: handoff.context ?? null,
        seed: handoff.captureSeed(),
      };
      if (attachments.length) setAttachments([]);
      handoff.clear();
    }
    beginEdit(index);
  };
  const restoreEditPark = () => {
    const parked = editPark.current;
    editPark.current = null;
    if (!parked) return;
    if (parked.attachments.length) setAttachments(parked.attachments);
    if (parked.context) handoff.restore(parked.context, parked.seed, parked.draftText);
    if (parked.caret) {
      const caret = parked.caret;
      requestAnimationFrame(() => {
        const input = inputRef.current;
        if (!input) return;
        input.focus({ preventScroll: true });
        input.setSelectionRange(Math.min(caret.start, input.value.length), Math.min(caret.end, input.value.length));
      });
    }
  };
  const wasEditing = useRef(false);
  useEffect(() => {
    if (wasEditing.current && !editing) restoreEditPark();
    wasEditing.current = !!editing;
  }, [editing]);
  return { startEdit };
}
