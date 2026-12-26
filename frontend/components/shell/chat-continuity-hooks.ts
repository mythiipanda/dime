import { useEffect, useRef, type RefObject } from "react";
import { loadChatContinuity, patchChatContinuity } from "../../lib/chat-continuity";
import { readSearchJump, type SearchJump } from "../../lib/search-jump";

type ScrollChatShape = {
    historyLoading: boolean;
    live: unknown;
    messages: unknown[];
    scrollRef: RefObject<HTMLElement | null>;
};

export type JumpTarget = { element: HTMLElement; range?: Range };

function normalizedNeedle(query: string): string {
    return query.trim().replace(/\s+/g, " ").toLowerCase();
}

function normalizedText(value: string): string {
    return value.replace(/\s+/g, " ").toLowerCase();
}

function occurrenceCount(text: string, needle: string): number {
    if (!needle) return 0;
    let count = 0;
    let at = 0;
    while ((at = text.indexOf(needle, at)) !== -1) {
        count += 1;
        at += needle.length;
    }
    return count;
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function queryPatternSource(query: string): string {
    return query.trim().split(/\s+/).filter(Boolean).map(escapeRegExp).join("\\s+");
}

function directTurns(container: HTMLElement): HTMLElement[] {
    return Array.from(container.querySelectorAll<HTMLElement>(".conversation > .user-turn-wrap"));
}

function assistantForTurn(userTurn: HTMLElement): HTMLElement | null {
    let node = userTurn.nextElementSibling;
    while (node && !node.classList.contains("user-turn-wrap")) {
        if (node.classList.contains("assistant-turn")) return node as HTMLElement;
        node = node.nextElementSibling;
    }
    return null;
}

function passageBlock(scope: HTMLElement, query: string, occurrence: number): { element: HTMLElement; occurrence: number } | null {
    const needle = normalizedNeedle(query);
    if (!needle) return null;
    const blocks = Array.from(scope.querySelectorAll<HTMLElement>("p, li, blockquote, pre, td, th, h1, h2, h3, h4, h5, h6"));
    let seen = 0;
    for (const block of blocks) {
        const count = occurrenceCount(normalizedText(block.textContent ?? ""), needle);
        if (count > 0 && seen + count > occurrence) return { element: block, occurrence: occurrence - seen };
        seen += count;
    }
    if (occurrenceCount(normalizedText(scope.textContent ?? ""), needle) > occurrence) return { element: scope, occurrence };
    return null;
}

function textRangeFor(element: HTMLElement, query: string, occurrence: number): Range | null {
    const source = queryPatternSource(query);
    if (!source) return null;
    const doc = element.ownerDocument;
    const walker = doc.createTreeWalker(element, 4);
    let seen = 0;
    let node = walker.nextNode();
    while (node) {
        const text = node.nodeValue ?? "";
        const pattern = new RegExp(source, "gi");
        let match: RegExpExecArray | null;
        while ((match = pattern.exec(text)) !== null) {
            if (seen === occurrence) {
                const range = doc.createRange();
                range.setStart(node, match.index);
                range.setEnd(node, match.index + match[0].length);
                return range;
            }
            seen += 1;
        }
        node = walker.nextNode();
    }
    return null;
}

function passageWithin(scope: HTMLElement, jump: SearchJump): JumpTarget | null {
    if (scope.querySelector("[data-markdown-fallback]")) return null;
    const block = passageBlock(scope, jump.query, jump.occurrence);
    if (!block) return null;
    return { element: block.element, range: textRangeFor(block.element, jump.query, block.occurrence) ?? undefined };
}

export function jumpTargetFor(container: HTMLElement, jump: SearchJump): JumpTarget | null {
    const userTurn = directTurns(container)[jump.turn - 1];
    if (!userTurn) return null;
    if (jump.role === "human") {
        const bubble = userTurn.querySelector<HTMLElement>(".user-turn") ?? userTurn;
        return passageWithin(bubble, jump) ?? { element: bubble };
    }
    const assistant = assistantForTurn(userTurn);
    if (!assistant) return null;
    const scope = assistant.querySelector<HTMLElement>(".agent-response-content") ?? assistant;
    if (scope.querySelector("[data-markdown-fallback]")) return null;
    return passageWithin(scope, jump) ?? { element: scope };
}

function consumeJumpParam(): void {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("jump")) return;
    url.searchParams.delete("jump");
    window.history.replaceState({}, "", url);
}

function unwrapMark(mark: HTMLElement): void {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    if (parent instanceof HTMLElement) parent.normalize();
}

function markRange(range: Range): HTMLElement | null {
    const doc = range.startContainer.ownerDocument;
    if (!doc) return null;
    const mark = doc.createElement("mark");
    mark.className = "search-jump-match";
    try {
        range.surroundContents(mark);
        return mark;
    } catch {
        return null;
    }
}

function targetRect(target: JumpTarget, viewportHeight: number): DOMRect {
    const element = target.element.getBoundingClientRect();
    const ranged = target.range?.getBoundingClientRect();
    if (ranged && (ranged.width > 0 || ranged.height > 0) && element.height > viewportHeight * 0.65) return ranged;
    return element;
}

function scrollToJumpTarget(el: HTMLElement, jumpTarget: JumpTarget): void {
    consumeJumpParam();
    const rect = targetRect(jumpTarget, el.clientHeight);
    const view = el.getBoundingClientRect();
    const header = document.querySelector(".dime-header")?.getBoundingClientRect();
    const covered = header ? Math.max(0, header.bottom - view.top) : 0;
    const top = Math.max(0, el.scrollTop + rect.top - view.top - covered - 18);
    if (typeof el.scrollTo === "function") el.scrollTo({ top, behavior: "auto" });
    else el.scrollTop = top;
    const mark = jumpTarget.range ? markRange(jumpTarget.range) : null;
    jumpTarget.element.classList.add("search-jump-hit");
    window.setTimeout(() => {
        jumpTarget.element.classList.remove("search-jump-hit");
        if (mark?.isConnected) unwrapMark(mark);
    }, 5000);
}

const pendingJumpObservers = new WeakMap<HTMLElement, { key: string; observer: MutationObserver; timeout: number }>();

function clearPendingJumpObserver(el: HTMLElement): void {
    const pending = pendingJumpObservers.get(el);
    if (!pending) return;
    pending.observer.disconnect();
    window.clearTimeout(pending.timeout);
    pendingJumpObservers.delete(el);
}

function revealJumpTarget(el: HTMLElement, jump: SearchJump): boolean {
    const target = jumpTargetFor(el, jump);
    if (target) {
        clearPendingJumpObserver(el);
        scrollToJumpTarget(el, target);
        return true;
    }
    const key = JSON.stringify(jump);
    const pending = pendingJumpObservers.get(el);
    if (pending?.key === key) return false;
    clearPendingJumpObserver(el);
    const observer = new MutationObserver(() => {
        const nextTarget = jumpTargetFor(el, jump);
        if (!nextTarget) return;
        clearPendingJumpObserver(el);
        scrollToJumpTarget(el, nextTarget);
    });
    observer.observe(el, { childList: true, subtree: true, characterData: true });
    const timeout = window.setTimeout(() => clearPendingJumpObserver(el), 10_000);
    pendingJumpObservers.set(el, { key, observer, timeout });
    return false;
}

function restoreAfterMarkdown(el: HTMLElement, reveal: () => void) {
    if (!el.querySelector("[data-markdown-fallback]")) return;
    const inputs = new window.AbortController();
    const observer = new window.MutationObserver(() => {
        if (el.querySelector("[data-markdown-fallback]")) return;
        cancel();
        if (el.isConnected) reveal();
    });
    function cancel() {
        observer.disconnect();
        inputs.abort();
    }
    observer.observe(el, { childList: true, subtree: true });
    for (const event of ["wheel", "touchstart", "pointerdown", "keydown", "dime:search-jump"]) {
        window.addEventListener(event, cancel, { capture: true, passive: true, signal: inputs.signal });
    }
    return cancel;
}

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
        const jump = replay ? null : readSearchJump(window.location.search, thread);
        const applyScroll = (top: number) => {
            if (typeof el.scrollTo === "function") el.scrollTo({ top, behavior: "auto" });
            else el.scrollTop = top;
        };
        const reveal = () => {
            if (jump && revealJumpTarget(el, jump)) return;
            if (saved && typeof saved.scrollTop === "number") {
                const max = Math.max(0, el.scrollHeight - el.clientHeight);
                applyScroll(saved.following === false ? Math.min(saved.scrollTop, max) : el.scrollHeight);
                return;
            }
            const artifactTarget = Array.from(el.querySelectorAll<HTMLElement>("[data-artifact-anchor]")).reverse().find(node => node.getBoundingClientRect().width > 0);
            const view = el.getBoundingClientRect();
            const header = document.querySelector(".dime-header")?.getBoundingClientRect();
            const covered = header ? Math.max(0, header.bottom - view.top) : 0;
            const top = artifactTarget ? Math.max(0, el.scrollTop + artifactTarget.getBoundingClientRect().top - view.top - covered - 24) : el.scrollHeight;
            applyScroll(top);
        };
        const stopWaiting = jump ? undefined : restoreAfterMarkdown(el, reveal);
        const settle = () => {
            if (!el.isConnected) return;
            reveal();
            if (stopWaiting) return;
            const placed = el.scrollTop;
            window.setTimeout(() => {
                if (el.isConnected && el.scrollTop === placed) reveal();
            }, 350);
        };
        if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => requestAnimationFrame(settle));
        else setTimeout(settle, 0);
        return stopWaiting;
    }, [thread, replay, chat.historyLoading, chat.live, chat.messages, chat.scrollRef]);
    useEffect(() => {
        if (replay) return;
        const onJump = () => {
            const el = chat.scrollRef.current;
            if (!el || chat.messages.length === 0) return;
            const jump = readSearchJump(window.location.search, thread);
            if (!jump) return;
            revealJumpTarget(el, jump);
        };
        window.addEventListener("dime:search-jump", onJump);
        return () => window.removeEventListener("dime:search-jump", onJump);
    }, [thread, replay, chat.messages, chat.scrollRef]);
}

export function useContinuityCaret(thread: string, replay: string | null, historyLoading: boolean, live: unknown, inputRef: RefObject<HTMLTextAreaElement | HTMLInputElement | null>, editing?: unknown) {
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
            if (!input || event.target !== input || document.activeElement !== input || editing) return;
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
    }, [thread, replay, inputRef, editing]);
}
