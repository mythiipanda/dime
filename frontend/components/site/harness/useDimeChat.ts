"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { PaletteEntry } from "@/components/site/DimeCommandPalette";
import type { PickerModel } from "@/components/site/DimeModelPicker";
import { toast } from "sonner";
import { ChatRequest, getModels, getThreadRunStatus } from "@/lib/api";
import { cacheChatRun, chatModel, rememberChatModel, clearPendingChatRun, loadChatRuns, loadPendingChatRun, markChatTurnSuperseded, pendingRunCompleted, pendingRunExpired, savePendingChatRun, type PendingChatRun } from "@/lib/chat-persistence";
import { modelDisplayName } from "@/lib/modelNames";
import { AUTO_MODEL_ID } from "@/lib/modelCapability";
import { streamDimeChat } from "@/lib/dime-stream";
import { serializeViewContext, splitViewContext, type ViewContext } from "@/lib/view-context";
import { loadChatDraft, saveChatDraft } from "@/lib/chat-drafts";
import { loadChatContinuity, patchChatContinuity } from "@/lib/chat-continuity";
import { isAtBottom, scrolledUp } from "@/lib/scroll";
import { answerContentEmpty } from "@/lib/stream/sanitize";
import { useChatQueue, type QueuedMessage } from "./use-chat-queue";
import {
  assistantMessageFromSnapshot,
  REFERENCE_TAB,
  type ChatMsg,
  type LiveRun,
  type Tab,
  type ViewKey,
} from "./types";

const VIEW_LABELS: { id: "chat" | ViewKey; label: string }[] = [
  { id: "chat", label: "Chat" },
  { id: "matchups", label: "Matchups" },
  { id: "trades", label: "Trades" },
  { id: "awards", label: "Awards" },
  { id: "warehouse", label: "Warehouse" },
];

type EditTarget = { text: string; occurrence: number; context: ViewContext | null; previousDraft: string };

function resolveEditIndex(rows: ChatMsg[], target: EditTarget): number {
  let seen = 0;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (row.role !== "user" || row.text !== target.text) continue;
    seen += 1;
    if (seen === target.occurrence) return index;
  }
  return -1;
}

function assistantTurnRetryable(msg: ChatMsg): boolean {
  if (msg.role !== "assistant" || msg.inFlight) return false;
  const omitted = msg.carry?.submission?.omitted ?? [];
  const emptyContent = answerContentEmpty(msg.text, msg.carry, msg.artifacts);
  return !!msg.failure || !!msg.stopped || !!msg.payloadNoise || omitted.length > 0 || emptyContent;
}

function useConversationScroll(thread: string | undefined, replay: string | null | undefined, scrollRef: React.RefObject<HTMLElement | null>) {
  const followingRef = useRef(true);
  const [following, setFollowingState] = useState(() => loadChatContinuity(thread ?? "")?.following ?? true);
  const lastScrollTop = useRef(0);
  const setFollowing = (value: boolean) => {
    followingRef.current = value;
    setFollowingState(value);
  };
  useEffect(() => {
    followingRef.current = following;
  }, [following]);
  const scrollSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestScrollTop = useRef<number | null>(null);
  const persistScrollPosition = () => {
    if (!thread || replay) return;
    const cached = latestScrollTop.current ?? scrollRef.current?.scrollTop;
    if (typeof cached !== "number") return;
    patchChatContinuity(thread, { scrollTop: cached, following: followingRef.current });
  };
  useEffect(() => () => {
    if (scrollSaveTimer.current) clearTimeout(scrollSaveTimer.current);
    persistScrollPosition();
  }, [thread]);
  const jumpToLatest = () => {
    const el = scrollRef.current;
    if (!el) return;
    setFollowing(true);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: el.scrollHeight, behavior: reduced ? "auto" : "smooth" });
  };
  const onConversationScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    if (scrolledUp(lastScrollTop.current, el.scrollTop)) setFollowing(false);
    if (isAtBottom(el)) setFollowing(true);
    lastScrollTop.current = el.scrollTop;
    latestScrollTop.current = el.scrollTop;
    if (scrollSaveTimer.current || !thread || replay) return;
    scrollSaveTimer.current = setTimeout(() => {
      scrollSaveTimer.current = null;
      persistScrollPosition();
    }, 200);
  };
  return { following, followingRef, setFollowing, jumpToLatest, onConversationScroll };
}

export function useDimeChat(options?: { thread: string; replay?: string | null; skipHistory?: boolean; onRunDone?: (question: string) => void; onSubmit?: (question: string) => void }) {
  const [tabs, setTabs] = useState<Tab[]>([{ id: REFERENCE_TAB, label: "New analysis" }]);
  const [activeTab, setActiveTab] = useState(REFERENCE_TAB);
  const [messagesByTab, setMessagesByTab] = useState<Record<string, ChatMsg[]>>({});
  const [modelOptions, setModelOptions] = useState<PickerModel[]>([]);
  const [model, setModel] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<"chat" | ViewKey>("chat");
  const thread = options?.thread;
  const messages = messagesByTab[thread ?? activeTab] ?? [];
  const [historyLoading, setHistoryLoading] = useState(!!thread && !options?.skipHistory);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [modelsError, setModelsError] = useState(false);
  const [modelsLoading, setModelsLoading] = useState(!options?.replay);
  const [providers, setProviders] = useState<string[]>([]);
  const [modelsAttempt, setModelsAttempt] = useState(0);
  const showReference = activeTab === REFERENCE_TAB && messages.length === 0;
  const [live, setLive] = useState<LiveRun | null>(null);
  const [pendingServerRun, setPendingServerRun] = useState<PendingChatRun | null>(null);
  const [pendingRunChecking, setPendingRunChecking] = useState(false);
  const [pendingRunCheck, setPendingRunCheck] = useState(0);
  const [draft, setDraftState] = useState(() => loadChatDraft(options?.thread ?? "") ?? "");
  const [draftSaveFailed, setDraftSaveFailed] = useState(false);
  const setDraft = (text: string) => {
    setDraftState(text);
    setDraftSaveFailed(!saveChatDraft(thread ?? "", text, !historyLoading && !historyError && !messages.length));
  };
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [mobileNavShown, setMobileNavShown] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const liveId = useRef(0);
  const runOutcome = useRef<"done" | "error" | "stopped" | null>(null);
  const liveQuestion = useRef("");
  const abortRef = useRef<ChatRequest | null>(null);
  const [stopping, setStopping] = useState(false);

  const [historyRefresh, setHistoryRefresh] = useState(0);
  const historyLoaded = useRef<string | null>(null);
  const clearServerRunMarker = (question?: string) => {
    if (!thread) return;
    clearPendingChatRun(thread, question);
    setPendingServerRun(current => question && current?.question !== question ? current : null);
  };
  useEffect(() => {
    if (!thread) return;
    if (options?.skipHistory) {
      setHistoryLoading(false);
      setHistoryError(null);
      return;
    }
    let cancelled = false;
    if (historyLoaded.current !== thread) setHistoryLoading(true);
    setHistoryError(null);
    const applyRuns = (runs: { question: string; snapshot: import("@/lib/dime-stream").StreamSnapshot; inFlight?: boolean; superseded?: boolean }[]) =>
      setMessagesByTab(current => ({ ...current, [thread]: runs.flatMap(({ question, snapshot, inFlight, superseded }): ChatMsg[] => [
        { role: "user", text: question, ...(superseded ? { superseded } : {}) },
        { ...assistantMessageFromSnapshot(snapshot, ""), ...(superseded ? { superseded } : {}), ...(inFlight ? { inFlight: true, failure: null } : {}) },
      ]) }));
    let poll: ReturnType<typeof setTimeout> | undefined;
    const load = () => loadChatRuns(thread).then(runs => {
      if (cancelled) return;
      applyRuns(runs);
      const stillRunning = runs.some(run => run.inFlight);
      if (stillRunning) poll = setTimeout(() => { void load(); }, 15000);
    });
    void load().catch(() => { if (!cancelled) setHistoryError("Could not load this conversation."); })
      .finally(() => { if (!cancelled) { historyLoaded.current = thread; setHistoryLoading(false); } });
    return () => { cancelled = true; if (poll) clearTimeout(poll); };
  }, [thread, options?.skipHistory, historyRefresh]);

  useEffect(() => {
    setPendingServerRun(thread && !options?.replay ? loadPendingChatRun(thread) : null);
  }, [thread, options?.replay]);

  const liveActive = !!live;
  useEffect(() => {
    if (!thread || options?.replay || !pendingServerRun || liveActive) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (pendingRunExpired(pendingServerRun)) {
        clearPendingChatRun(thread, pendingServerRun.question);
        if (!cancelled) {
          setPendingServerRun(null);
          setHistoryRefresh(value => value + 1);
        }
        return;
      }
      if (!cancelled) setPendingRunChecking(true);
      const status = await getThreadRunStatus(thread);
      if (cancelled) return;
      setPendingRunChecking(false);
      if (status.serverReachable && status.runs.some(run => pendingRunCompleted(run, pendingServerRun))) {
        clearPendingChatRun(thread, pendingServerRun.question);
        setPendingServerRun(null);
        setHistoryRefresh(value => value + 1);
        return;
      }
      timer = setTimeout(() => { void poll(); }, 4000);
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [thread, options?.replay, pendingServerRun, liveActive, pendingRunCheck]);

  const addTab = () => {
    const id = `t${Date.now()}`;
    setTabs((t) => [...t, { id, label: "New analysis" }]);
    setMessagesByTab((m) => ({ ...m, [id]: [] }));
    setActiveTab(id);
  };

  const closeTab = (id: string) => {
    setTabs((current) => {
      const remaining = current.filter((t) => t.id !== id);
      const next =
        remaining.length > 0 ? remaining : [{ id: `t${Date.now()}`, label: "New analysis" }];
      setActiveTab((was) => (was === id ? next[next.length - 1].id : was));
      return next;
    });
    setMessagesByTab((m) => {
      const next = { ...m };
      delete next[id];
      return next;
    });
  };

  const appendMessage = (tabId: string, message: ChatMsg) => {
    setMessagesByTab((m) => ({ ...m, [tabId]: [...(m[tabId] ?? []), message] }));
  };

  const runSubmission = (q: string, context: import("@/lib/view-context").ViewContext | undefined, tabId: string) => {
    if (thread && model && !options?.replay) rememberChatModel(thread, model);
    abortRef.current?.disconnect();
    const ctrl = new ChatRequest();
    setStopping(false);
    abortRef.current = ctrl;
    liveId.current += 1;
    const id = liveId.current;
    const startedAt = Date.now();
    liveQuestion.current = q;
    const turnText = context ? serializeViewContext(context, q) : q;
    if (thread && !options?.replay) setPendingServerRun(savePendingChatRun(thread, turnText));
    setLive({
      id,
      startedAt,
      text: "",
      thinking: [], reasoning: "",
      tools: [],
      artifacts: [],
      suggestions: [],
      carry: null,
      failed: null,
      done: false,
    });
    streamDimeChat(
      q,
      {
        onUpdate: (snap) =>
          setLive((cur) => (cur && cur.id === id ? { ...cur, ...snap } : cur)),
        onDone: (snap) => {
          if (liveId.current !== id) return;
          abortRef.current = null;
          setStopping(false);
          runOutcome.current = snap.halted ? "stopped" : snap.failed ? "error" : "done";
          setLive((cur) => (cur && cur.id === id ? null : cur));
          snap.durationMs = Date.now() - startedAt;
          appendMessage(tabId, assistantMessageFromSnapshot(snap, "", snap.halted === true));
          if (thread && !options?.replay) {
            clearServerRunMarker(turnText);
            cacheChatRun(thread, turnText, snap);
            options?.onRunDone?.(q);
          }
        },
        onError: (snap, message) => {
          if (liveId.current !== id) return;
          abortRef.current = null;
          setStopping(false);
          runOutcome.current = "error";
          setLive((cur) => (cur && cur.id === id ? null : cur));
          snap.durationMs = Date.now() - startedAt;
          const recoverable = ["interrupted", "timeout"].includes(snap.failed?.kind ?? "") && thread && !options?.replay;
          const msg = assistantMessageFromSnapshot(snap, message, snap.halted === true);
          appendMessage(tabId, recoverable ? { ...msg, failure: null, inFlight: true } : msg);
          if (thread && !options?.replay) {
            if (!recoverable) clearServerRunMarker(turnText);
            cacheChatRun(thread, turnText, snap);
            options?.onRunDone?.(q);
          }
          if (recoverable) setHistoryRefresh(value => value + 1);
        },
      },
      { request: ctrl, model: model === AUTO_MODEL_ID ? null : model, thread, replay: options?.replay, turn: messages.filter(m => m.role === "assistant").length, ...(context ? { context } : {}) },
    );
  };

  const canSubmit = () => !live && !historyLoading && (options?.replay || (!modelsLoading && !modelsError &&
    modelOptions.some(item => item.available !== false && (model === AUTO_MODEL_ID || item.id === model))));

  const [editTarget, setEditTarget] = useState<EditTarget | null>(null);
  const editEndReason = useRef<"cancel" | "submit" | null>(null);

  const focusComposerEnd = () => {
    window.setTimeout(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }, 0);
  };

  const beginEdit = (index: number) => {
    const tabId = thread ?? activeTab;
    const message = (messagesByTab[tabId] ?? [])[index];
    if (!message || message.role !== "user" || message.superseded || live || historyLoading) return;
    const { context, text } = splitViewContext(message.text);
    const occurrence = (messagesByTab[tabId] ?? []).slice(0, index + 1).filter(row => row.role === "user" && row.text === message.text).length;
    setEditTarget({ text: message.text, occurrence, context, previousDraft: editTarget?.previousDraft ?? draft });
    setDraft(text);
    focusComposerEnd();
  };

  const cancelEdit = () => {
    const previousDraft = editTarget?.previousDraft ?? "";
    editEndReason.current = "cancel";
    setEditTarget(null);
    setDraft(previousDraft);
  };

  useEffect(() => {
    if (!editTarget) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.target !== inputRef.current) return;
      event.preventDefault();
      cancelEdit();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editTarget]);

  const replaceAndResubmit = (index: number, q: string, context: ViewContext | undefined, tabId: string) => {
    const msgs = messagesByTab[tabId] ?? [];
    const target = msgs[index];
    if (!target || target.role !== "user") return false;
    const occurrence = msgs.slice(0, index + 1).filter(message => message.role === "user" && message.text === target.text).length;
    const turnText = context ? serializeViewContext(context, q) : q;
    setMessagesByTab(current => {
      const rows = [...(current[tabId] ?? [])];
      const nextUser = rows.findIndex((message, rowIndex) => rowIndex > index && message.role === "user");
      const end = nextUser === -1 ? rows.length : nextUser;
      return {
        ...current,
        [tabId]: rows.map((message, rowIndex) => {
          if (rowIndex === index && message.role === "user") return { ...message, superseded: true };
          if (rowIndex > index && rowIndex < end && message.role === "assistant") return { ...message, superseded: true };
          return message;
        }),
      };
    });
    appendMessage(tabId, { role: "user", text: turnText });
    if (thread && !options?.replay) markChatTurnSuperseded(thread, target.text, occurrence);
    runSubmission(q, context, tabId);
    return true;
  };

  const submit = (raw?: string, context?: ViewContext, queueMeta?: { seed?: { start: number; end: number; text: string } | null }): boolean => {
    const q = (raw ?? draft).trim();
    if (!q) return false;
    if (!canSubmit()) {
      if (live && !historyLoading && !pending) {
        setPending({ text: raw ?? draft, context: context ?? editTarget?.context ?? undefined, seed: queueMeta?.seed ?? null });
        editEndReason.current = "submit";
        setEditTarget(null);
        setDraft("");
        return true;
      }
      return false;
    }
    options?.onSubmit?.(q);
    const tabId = thread ?? activeTab;
    const effectiveContext = context ?? editTarget?.context ?? undefined;
    const editIndex = editTarget ? resolveEditIndex(messagesByTab[tabId] ?? [], editTarget) : -1;
    const replacing = editTarget && editIndex >= 0 ? replaceAndResubmit(editIndex, q, effectiveContext, tabId) : false;
    if (!replacing) {
      const turnText = effectiveContext ? serializeViewContext(effectiveContext, q) : q;
      appendMessage(tabId, { role: "user", text: turnText });
      runSubmission(q, effectiveContext, tabId);
    }
    const parkedDraft = editTarget?.previousDraft ?? "";
    editEndReason.current = "submit";
    setEditTarget(null);
    setFollowing(true);
    setDraft(parkedDraft);
    return true;
  };



  const retry = (index: number) => {
    const tabId = thread ?? activeTab;
    const msgs = messagesByTab[tabId] ?? [];
    const target = msgs[index];
    if (!target || !assistantTurnRetryable(target) || !canSubmit()) return;
    let userText: string | null = null;
    for (let i = index - 1; i >= 0; i -= 1) {
      if (msgs[i].role === "user") { userText = msgs[i].text; break; }
    }
    if (!userText) return;
    const { context, text } = splitViewContext(userText);
    setMessagesByTab((m) => ({ ...m, [tabId]: (m[tabId] ?? []).filter((_, i) => i !== index) }));
    runSubmission(text, context ?? undefined, tabId);
  };

  const replayRef = useRef(!!options?.replay);
  useEffect(() => () => { if (!replayRef.current) abortRef.current?.disconnect(); }, []);

  useEffect(() => {
    if (options?.replay) return;
    let active = true;
    setModelsError(false);
    setModelsLoading(true);
    getModels({ refresh: modelsAttempt > 0 })
      .then((res) => {
        if (!active) return;
        setProviders(Object.keys(res.available ?? {}));
        setModelOptions(
          res.models.map((m) => ({
            id: m.id,
            engine: m.engine,
            label: m.label ?? modelDisplayName(m.id),
            default: m.default,
            available: m.available,
            custom: m.custom,
            probeError: m.probe_error,
          })),
        );
        const available = res.models.filter(m => m.available !== false);
        // An offline selection must not redirect the next question to a different provider.
        const remembered = thread && chatModel(thread);
        setModel(remembered || available.find(item => item.default)?.id || available[0]?.id || null);
        if (modelsAttempt > 0 && remembered && remembered !== AUTO_MODEL_ID && !available.some(item => item.id === remembered)) {
          toast.error("This chat’s model is still unavailable.");
        } else if (modelsAttempt > 0 && !available.length) {
          const offline = res.models.find(item => item.custom);
          toast.error(offline ? `${offline.label} is still unavailable. Check your model server.` : "No model connected. Check your provider settings and restart the Dime server.");
        }
      })
      .catch(() => { if (active) setModelsError(true); }).finally(() => { if (active) setModelsLoading(false); });
    return () => {
      active = false;
    };
  }, [modelsAttempt, options?.replay, thread]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const openMobileNav = () => {
    setMobileNavOpen(true);
    window.setTimeout(() => setMobileNavShown(true), 0);
  };

  const closeMobileNav = () => {
    setMobileNavShown(false);
    window.setTimeout(() => {
      setMobileNavOpen(false);
      menuBtnRef.current?.focus();
    }, 200);
  };

  useEffect(() => {
    if (!mobileNavOpen) return;
    const t = window.setTimeout(() => {
      sheetRef.current?.querySelector<HTMLElement>("button")?.focus();
    }, 60);
    return () => window.clearTimeout(t);
  }, [mobileNavOpen]);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeMobileNav();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileNavOpen]);

  const { following, followingRef, setFollowing, jumpToLatest, onConversationScroll } = useConversationScroll(thread, options?.replay, scrollRef);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !followingRef.current) return;
    if (options?.replay === "sample" && messages.length <= 2) return;
    const running = live != null && !live.done;
    if (typeof el.scrollTo === "function") el.scrollTo({ top: el.scrollHeight, behavior: running ? "auto" : (window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth") });
  }, [messages, live, options?.replay]);

  const paletteEntries: PaletteEntry[] = useMemo(
    () => [
      ...VIEW_LABELS.map((v) => ({
        id: `view-${v.id}`,
        label: v.label,
        kind: "view" as const,
        run: () => setActiveView(v.id),
      })),
      {
        id: "action-new",
        label: "New analysis",
        kind: "action",
        run: () => {
          setActiveView("chat");
          addTab();
        },
      },
      {
        id: "action-collapse",
        label: "Collapse sidebar",
        kind: "action",
        run: () => window.dispatchEvent(new Event("dime:collapse-sidebar")),
      },
      {
        id: "action-clear",
        label: "Clear chat input",
        kind: "action",
        run: () => {
          setActiveView("chat");
          setDraft("");
          inputRef.current?.focus();
        },
      },
    ],
    [],
  );

  const { pending, setPending, cancelPending, sendPendingNow } = useChatQueue({
    live,
    runOutcome,
    tabId: thread ?? activeTab,
    onSubmit: options?.onSubmit,
    appendMessage,
    runSubmission,
    setFollowing,
    canSend: () => !!canSubmit(),
  });
  return {
    historyLoading,
    historyError,
    modelsError,
    retryModels: () => setModelsAttempt(value => value + 1),
    stopping,
    stop: async () => {
      const request = abortRef.current;
      if (!request || !live || stopping) return;
      setStopping(true);
      const stopped = await request.stop();
      if (abortRef.current !== request) return;
      setStopping(false);
      if (!stopped) {
        toast.error("Couldn’t confirm the stop. This run may still finish.");
        return;
      }
      abortRef.current = null;
      liveId.current += 1;
      clearServerRunMarker();
      runOutcome.current = "stopped";
      const snap = { ...live, done: true, halted: true };
      appendMessage(thread ?? activeTab, assistantMessageFromSnapshot(snap, "", true));
      if (thread && !options?.replay) {
        cacheChatRun(thread, liveQuestion.current, snap);
        options?.onRunDone?.(liveQuestion.current);
      }
      setLive(null);
    },
    tabs,
    activeTab,
    setActiveTab,
    messages,
    showReference,
    live,
    pending,
    cancelPending,
    sendPendingNow,
    pendingServerRun,
    pendingRunChecking,
    refreshPendingRun: () => setPendingRunCheck(value => value + 1),
    draft,
    draftSaveFailed,
    setDraft,
    modelOptions,
    modelsLoading,
    providers,
    model,
    setModel: (id: string) => {
      if (thread && !options?.replay) rememberChatModel(thread, id);
      setModel(id);
    },
    activeView,
    setActiveView,
    paletteOpen,
    setPaletteOpen,
    paletteEntries,
    mobileNavOpen,
    mobileNavShown,
    openMobileNav,
    closeMobileNav,
    inputRef,
    scrollRef,
    onConversationScroll,
    following,
    followingRef,
    jumpToLatest,
    menuBtnRef,
    sheetRef,
    addTab,
    closeTab,
    submit,
    retry,
    editing: editTarget,
    beginEdit,
    cancelEdit,
    editEndReason,
    canSubmit: canSubmit(),
  };
}
