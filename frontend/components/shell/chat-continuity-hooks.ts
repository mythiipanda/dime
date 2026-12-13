import { useEffect, useRef, type RefObject } from "react";
import { loadChatContinuity, patchChatContinuity } from "../../lib/chat-continuity";

type ScrollChatShape = {
    historyLoading: boolean;
    live: unknown;
    messages: unknown[];
    scrollRef: RefObject<HTMLElement | null>;
};

export function useContinuityScrollRestore(thread: string, replay: string | null, chat: ScrollChatShape) {
    const sawHistoryLoad = useRef(false);
    const restoredScroll = useRef<string | null>(null);
    useEffect(() => {
        if (chat.historyLoading) sawHistoryLoad.current = true;
    }, [chat.historyLoading]);
    useEffect(() => {
        if (!sawHistoryLoad.current || chat.historyLoading || chat.live || chat.messages.length === 0 || restoredScroll.current === thread) return;
        restoredScroll.current = thread;
        const el = chat.scrollRef.current;
        if (!el) return;
        const saved = replay ? null : loadChatContinuity(thread);
        const applyScroll = (top: number) => {
            if (typeof el.scrollTo === "function") el.scrollTo({ top, behavior: "auto" });
            else el.scrollTop = top;
        };
        const reveal = () => {
            if (saved && typeof saved.scrollTop === "number") {
                const max = Math.max(0, el.scrollHeight - el.clientHeight);
                applyScroll(saved.following === false ? Math.min(saved.scrollTop, max) : el.scrollHeight);
                return;
            }
            const target = Array.from(el.querySelectorAll<HTMLElement>("[data-artifact-anchor]")).reverse().find(node => node.getBoundingClientRect().width > 0);
            const view = el.getBoundingClientRect();
            const header = document.querySelector(".dime-header")?.getBoundingClientRect();
            const covered = header ? Math.max(0, header.bottom - view.top) : 0;
            const top = target ? Math.max(0, el.scrollTop + target.getBoundingClientRect().top - view.top - covered - 24) : el.scrollHeight;
            applyScroll(top);
        };
        const settle = () => {
            reveal();
            const placed = el.scrollTop;
            window.setTimeout(() => {
                if (el.scrollTop === placed) reveal();
            }, 350);
        };
        if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => requestAnimationFrame(settle));
        else setTimeout(settle, 0);
    }, [thread, replay, chat.historyLoading, chat.live, chat.messages, chat.scrollRef]);
}

export function useContinuityCaret(thread: string, replay: string | null, historyLoading: boolean, live: unknown, inputRef: RefObject<HTMLTextAreaElement | HTMLInputElement | null>) {
    const restoredFocus = useRef<string | null>(null);
    useEffect(() => {
        if (historyLoading || live || restoredFocus.current === thread) return;
        restoredFocus.current = thread;
        if (replay) return;
        const caret = loadChatContinuity(thread)?.caret;
        if (!caret) return;
        window.setTimeout(() => {
            const input = inputRef.current;
            if (!input) return;
            input.focus({ preventScroll: true });
            const end = Math.min(caret.end, input.value.length);
            input.setSelectionRange(Math.min(caret.start, end), end);
        }, 0);
    }, [thread, replay, historyLoading, live, inputRef]);
    useEffect(() => {
        if (replay) return;
        const saveCaret = (event: Event) => {
            const input = inputRef.current;
            if (!input || event.target !== input || document.activeElement !== input) return;
            patchChatContinuity(thread, { caret: { start: input.selectionStart ?? 0, end: input.selectionEnd ?? 0 } });
        };
        const onFocusOut = (event: FocusEvent) => {
            const input = inputRef.current;
            if (!input || event.target !== input) return;
            const next = event.relatedTarget;
            if (next instanceof HTMLElement && input.closest(".chat-view")?.contains(next)) patchChatContinuity(thread, { caret: null });
        };
        document.addEventListener("focusin", saveCaret);
        document.addEventListener("input", saveCaret);
        document.addEventListener("keyup", saveCaret);
        document.addEventListener("click", saveCaret);
        document.addEventListener("select", saveCaret, true);
        document.addEventListener("focusout", onFocusOut);
        return () => {
            document.removeEventListener("focusin", saveCaret);
            document.removeEventListener("input", saveCaret);
            document.removeEventListener("keyup", saveCaret);
            document.removeEventListener("click", saveCaret);
            document.removeEventListener("select", saveCaret, true);
            document.removeEventListener("focusout", onFocusOut);
        };
    }, [thread, replay, inputRef]);
}
