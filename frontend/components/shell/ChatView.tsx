"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Check, ChevronRight, Copy, PanelRight, Pencil, RotateCcw } from "lucide-react";
import { KIND_ICONS } from "../dime/ArtifactShell";
import { PromptBar } from "../ds/PromptBar";
import { MessageAction, MessageActions } from "../ds/MessageActions";
import { AnswerMarkdown } from "../ds/AnswerMarkdown";
import { CitationChip } from "../ds/CitationChip";
import { ToolChips } from "../ds/ToolChips";
import { StreamingText } from "../ds/StreamingText";
import { AnswerVerification, OmittedNote, StoppedNote } from "../site/harness/AnswerView";
import { StreamArtifacts, ArtifactRail, artifactDedupeKey, type RailEntry } from "../site/harness/ArtifactsView";
import { useDimeChat } from "../site/harness/useDimeChat";
import type { ChatMsg } from "../site/harness/types";
import type { DimeArtifact, ToolState, VerificationCarry } from "../../lib/dime-stream";
import { citationDetails } from "../../lib/citation-details";
import { AUTO_MODEL_ID } from "../../lib/modelCapability";
import { failureCopy } from "../../lib/stream/labels";
import { clearWorkflowDraft, createWorkflowDraft, loadWorkflowDraft, saveWorkflowDraft, workflowDraftWasSent, type WorkflowDraft } from "../../lib/workflow-drafts";
import { splitViewContext } from "../../lib/view-context";
import { mergeAttachments, type ComposerAttachment } from "../../lib/attachments";
import { Message, MessageBubble, MessageBubbleContent, MessageContent, MessageFooter, MessageHeader } from "../motion/agents/message";
import { StreamingResponse } from "../motion/agents/streaming-response";

const HOISTED_KINDS = ["cap_summary", "memo", "team_card", "player_card", "trade_verdict", "chart", "compare", "scatter", "shot_chart"];

function useWideLayout() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(min-width: 1280px)");
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
}

const suggestedPrompts = [
  { text: "Where do the Celtics' shots come from, and how does that compare to league average?" },
  { text: "Which five-man units have the best net rating on the Hornets?" },
  { text: "How much cap space can the Nets create this summer?" },
  { text: "Can the Lakers aggregate salaries in a trade for Giannis Antetokounmpo?" },
];

const replayPrompt = "Build a scouting report on Shai Gilgeous-Alexander";

function UserTurn({ text, onEdit }: { text: string; onEdit?: () => void }) {
  const { context, text: prose } = splitViewContext(text);
  const userData = context?.kind === "user_data";
  return <Message from="user" animateIn className="user-turn-wrap">
    <MessageContent>
      <MessageBubble variant="soft" align="end" animateIn>
        <MessageBubbleContent className="user-turn">{context ? <span className={userData ? "user-turn-context user-turn-context-data" : "user-turn-context"} title={userData ? "User-supplied data pasted in as context, not warehouse evidence" : "View context attached from the surface you asked this in"}>{context.summary}</span> : null}{prose}</MessageBubbleContent>
      </MessageBubble>
    </MessageContent>
    {onEdit ? <button type="button" className="icon-button user-edit" aria-label="Edit question" title="Edit question" onClick={onEdit}><Pencil className="size-3.5" aria-hidden="true" /></button> : null}
  </Message>;
}

function EditedTurn({ text, children }: { text: string; children: ReactNode }) {
  const { text: prose } = splitViewContext(text);
  return <details className="edited-turn">
    <summary><ChevronRight className="edited-turn-caret size-3.5" aria-hidden="true" /><span className="edited-turn-label">Edited</span><span className="edited-turn-question">{prose}</span></summary>
    <div className="edited-turn-body">{children}</div>
  </details>;
}

export function PiAnswer({ text, carry, prefix, animating = false }: { text: string; carry: VerificationCarry | null; prefix: string; animating?: boolean }) {
  const sources = new Map((carry?.sources ?? []).map(source => [source.ref, source]));
  if (!text && !carry?.submission?.blocks.length) return null;
  if (!carry?.submission?.blocks.length) return <AnswerMarkdown animating={animating} className="answer-verdict">{text}</AnswerMarkdown>;
  return <>{carry.submission.blocks.map((block, index) => <div key={index} className="my-3">
    <AnswerMarkdown animating={animating} className={index === 0 ? "answer-verdict" : undefined}>{block.text}</AnswerMarkdown>
    {block.anchors.map((anchor, anchorIndex) => {
      const source = sources.get(anchor.ref);
      return source ? <CitationChip key={anchorIndex} index={anchorIndex} claim={`${source.label} · row ${anchor.row + 1} · ${anchor.columns.join(", ")}`} detail={citationDetails(source, anchor, prefix)} /> : <span key={anchorIndex} className="text-meta text-orange">Source {anchor.ref} unavailable</span>;
    })}
  </div>)}</>;
}

function FailureNotice({ failure, partial, onRetry }: { failure: { kind: string; message: string }; partial?: boolean; onRetry?: () => void }) {
  const copy = failureCopy(failure.kind);
  const body = partial && failure.kind === "timeout"
    ? "The analysis ran past the time limit. The answer below is partial — it may be incomplete or unverified."
    : copy.body;
  return (
    <div role="alert" className="my-4 flex items-center gap-3 rounded-lg border border-red/25 bg-red-tint px-4 py-3 text-meta">
      <div className="flex-1">
        <div className="font-bold text-ink">{copy.title}</div>
        <p className="mt-0.5 leading-relaxed text-ink-2">{body}</p>
      </div>
      {onRetry && <button className="failure-retry" onClick={onRetry}>Try again</button>}
    </div>
  );
}

function InFlightNotice() {
  return (
    <div className="my-4 flex items-center gap-3 rounded-lg border border-line bg-inset px-4 py-3 text-meta" aria-label="Analysis still running">
      <div className="flex-1">
        <div className="font-bold text-ink">This analysis is still running</div>
        <p className="mt-0.5 leading-relaxed text-ink-2">It finishes even if you leave. The answer appears here when it is ready.</p>
      </div>
      <span className="records-pulse animate-pulse" aria-hidden="true" />
    </div>
  );
}

function PendingRunNotice({ checking, onRefresh }: { checking: boolean; onRefresh: () => void }) {
  return (
    <div className="pending-run-notice" style={{ width: "min(920px, calc(100% - 48px))" }}>
      <span role="status">This run is still executing on the server — the answer will appear here when complete</span>
      <button type="button" className="pending-run-refresh" disabled={checking} onClick={onRefresh}>{checking ? "Checking…" : "Check now"}</button>
    </div>
  );
}

function CopyAnswerAction({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <MessageAction label={copied ? "Copied" : "Copy answer"} onClick={() => {
      void navigator.clipboard.writeText(text).then(() => setCopied(true));
    }}>
      {copied ? <Check width={13} height={13} aria-hidden="true" /> : <Copy width={13} height={13} aria-hidden="true" />}
    </MessageAction>
  );
}

function formatTurnMeta(durationMs?: number, tools?: number, artifacts?: number): string | null {
  const segments: string[] = [];
  if (durationMs !== undefined && Number.isFinite(durationMs) && durationMs >= 0) {
    const totalSeconds = Math.round(durationMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    segments.push(minutes > 0 ? `${minutes} min ${seconds} s` : `${seconds} s`);
  }
  if (tools) segments.push(`${tools} tool call${tools === 1 ? "" : "s"}`);
  if (artifacts) segments.push(`${artifacts} artifact${artifacts === 1 ? "" : "s"}`);
  return segments.length ? segments.join(" · ") : null;
}

function FollowUpPills({ suggestions, onFollowUp }: { suggestions: string[]; onFollowUp: (text: string) => void }) {
  if (!suggestions.length) return null;
  return (
    <div className="followup-pills" aria-label="Follow-up suggestions">
      {suggestions.map(suggestion => <button key={suggestion} type="button" className="followup-pill" onClick={() => onFollowUp(suggestion)}>{suggestion}</button>)}
    </div>
  );
}

export function AssistantTurn({ message, prefix, thread, onFollowUp, onRetry, hoistLarge = false, suppressInFlightNotice = false }: { message: Extract<ChatMsg, { role: "assistant" }>; prefix: string; thread?: string; onFollowUp: (text: string) => void; onRetry?: () => void; hoistLarge?: boolean; suppressInFlightNotice?: boolean }) {
  const turnMeta = formatTurnMeta(message.durationMs, message.tools?.length, message.artifacts.length);
  return <Message from="assistant" className="assistant-turn">
    <MessageContent className="gap-0">
      {turnMeta && <MessageHeader className="turn-meta">{turnMeta}</MessageHeader>}
      <ToolChips busy={false} thinking={message.thinking ?? []} tools={message.tools ?? []} />
      {message.inFlight && !suppressInFlightNotice && <InFlightNotice />}
      {message.failure && <FailureNotice failure={message.failure} partial={!!(message.text.trim() || message.artifacts.length)} onRetry={onRetry} />}
      <StreamingResponse status={message.failure ? "error" : "complete"} showActions={false} announce={false} contentClassName="agent-response-content">
        <PiAnswer text={message.text} carry={message.carry} prefix={prefix} />
      </StreamingResponse>
      {message.carry?.submission?.omitted?.length ? <OmittedNote omitted={message.carry.submission.omitted} /> : null}
      {message.stopped ? <StoppedNote /> : null}
      <div className="w-full min-w-0"><StreamArtifacts artifacts={message.artifacts} excludeKinds={hoistLarge ? HOISTED_KINDS : undefined} anchorPrefix={`aa-${prefix}`} shareContext={message.carry?.runId && thread ? { run_id: message.carry.runId, thread } : undefined} /></div>
      <MessageFooter className="min-h-0 items-baseline justify-between gap-3 text-ui">
        <div className="min-w-0 grow"><AnswerVerification carry={message.carry} artifacts={message.artifacts} prefix={prefix} /></div>
        <MessageActions>
          {onRetry && message.failure ? <MessageAction label="Retry this answer" onClick={onRetry}><RotateCcw width={13} height={13} aria-hidden="true" /></MessageAction> : null}
          {message.text ? <CopyAnswerAction text={message.text} /> : null}
        </MessageActions>
      </MessageFooter>
      <MessageFooter className="block min-h-0"><FollowUpPills suggestions={message.suggestions.length > 0 ? message.suggestions : (message.carry?.submission?.followups ?? [])} onFollowUp={onFollowUp} /></MessageFooter>
    </MessageContent>
  </Message>;
}

export function LiveTurn({ live, thread, hoistLarge = false }: { live: { thinking: { label: string }[]; tools: ToolState[]; text: string; carry: VerificationCarry | null; artifacts: DimeArtifact[]; startedAt?: number }; thread: string; hoistLarge?: boolean }) {
  return (
    <Message from="assistant" className="assistant-turn" aria-label="Dime response">
      <MessageContent className="gap-0">
        <ToolChips busy thinking={live.thinking} tools={live.tools} startedAt={live.startedAt} />
        <StreamingResponse status="streaming" showActions={false} announce={false} contentClassName="agent-response-content">
          <StreamingText streaming><PiAnswer text={live.text} carry={live.carry} prefix={`${thread}-live-`} animating /></StreamingText>
        </StreamingResponse>
        <div className="w-full min-w-0"><StreamArtifacts artifacts={live.artifacts} excludeKinds={hoistLarge ? HOISTED_KINDS : undefined} anchorPrefix={`aa-${thread}-live-`} shareContext={live.carry?.runId ? { run_id: live.carry.runId, thread } : undefined} /></div>
      </MessageContent>
    </Message>
  );
}

function scrollToArtifactAnchor(anchorId: string) {
  const target = document.querySelector(`[data-artifact-anchor="${anchorId}"]`);
  if (!(target instanceof HTMLElement)) return;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  target.classList.remove("anchor-flash");
  void target.offsetWidth;
  target.classList.add("anchor-flash");
  window.setTimeout(() => target.classList.remove("anchor-flash"), 1600);
}

function collectRailEntries(messages: ChatMsg[], live: { artifacts: DimeArtifact[]; carry: VerificationCarry | null } | null | undefined, thread: string): RailEntry[] {
  const entries: RailEntry[] = [];
  const seenArtifacts = new Set<string>();
  const unseen = (artifact: DimeArtifact) => {
    const key = artifactDedupeKey(artifact);
    if (seenArtifacts.has(key)) return false;
    seenArtifacts.add(key);
    return true;
  };
  let latestTurnKey: string | null = null;
  messages.forEach((message, messageIndex) => {
    if (message.role !== "assistant" || message.artifacts.length === 0) return;
    latestTurnKey = `m${messageIndex}`;
  });
  if (live?.artifacts.length) latestTurnKey = "live";
  messages.forEach((message, messageIndex) => {
    if (message.role !== "assistant") return;
    message.artifacts.forEach((artifact, artifactIndex) => {
      if (!unseen(artifact)) return;
      entries.push({
        key: `m${messageIndex}-${artifactIndex}`,
        artifact,
        shareContext: message.carry?.runId && thread ? { run_id: message.carry.runId, thread, index: artifactIndex } : undefined,
        anchorId: `aa-${thread}-${messageIndex}-${artifactIndex}`,
        inlineOnly: !HOISTED_KINDS.includes(artifact.kind),
        defaultExpanded: `m${messageIndex}` === latestTurnKey,
      });
    });
  });
  live?.artifacts.forEach((artifact, artifactIndex) => {
    if (!unseen(artifact)) return;
    entries.push({
      key: `live-${artifactIndex}`,
      artifact,
      shareContext: live.carry?.runId ? { run_id: live.carry.runId, thread, index: artifactIndex } : undefined,
      anchorId: `aa-${thread}-live-${artifactIndex}`,
      inlineOnly: !HOISTED_KINDS.includes(artifact.kind),
      defaultExpanded: true,
    });
  });
  return entries;
}

const RAIL_PREVIEW_LIMIT = 5;

function RailStrip({ entries, onOpen, onNavigate }: { entries: RailEntry[]; onOpen: () => void; onNavigate: (anchorId: string) => void }) {
  const preview = entries.slice(0, RAIL_PREVIEW_LIMIT);
  const overflow = entries.length - preview.length;
  return (
    <div className="rail-strip" role="navigation" aria-label="Artifacts in this thread">
      <button type="button" className="icon-button" style={{ width: 28, height: 28 }} aria-label={`Show artifacts panel (${entries.length})`} title="Show artifacts panel" onClick={onOpen}>
        <PanelRight width={14} height={14} aria-hidden="true" />
      </button>
      <span className="rail-strip-count tabular-nums" aria-hidden="true">{entries.length}</span>
      {preview.map(entry => {
        const KindIcon = KIND_ICONS[entry.artifact.kind] ?? KIND_ICONS.memo;
        return (
          <button key={entry.key} type="button" className="icon-button" style={{ width: 28, height: 28 }} aria-label={`Jump to artifact: ${entry.artifact.title}`} title={entry.artifact.title} onClick={() => onNavigate(entry.anchorId)}>
            <KindIcon width={13} height={13} aria-hidden="true" />
          </button>
        );
      })}
      {overflow > 0 ? <button type="button" className="rail-strip-count tabular-nums" aria-label={`Show ${overflow} more artifacts in the panel`} title={`${overflow} more artifacts`} onClick={onOpen}>+{overflow}</button> : null}
    </div>
  );
}

export function ChatView({ thread, replay, skipHistory, onRunDone, onRunStart, workflowRequest, onWorkflowConsumed }: { thread: string; replay: string | null; skipHistory?: boolean; onRunDone: (question: string) => void; onRunStart?: (question: string) => void; workflowRequest?: { thread: string; text: string } | null; onWorkflowConsumed?: () => void }) {
  const [workflowDraft, setWorkflowDraft] = useState<WorkflowDraft | null>(() => replay ? null : loadWorkflowDraft(thread) ?? (workflowRequest?.thread === thread ? createWorkflowDraft(thread, workflowRequest.text) : null));
  const chat = useDimeChat({ thread, replay, skipHistory, onRunDone, onSubmit: (question) => {
    onRunStart?.(question);
    if (!workflowDraft) return;
    clearWorkflowDraft(thread);
    setWorkflowDraft(null);
    onWorkflowConsumed?.();
  } });
  const workflowSent = workflowDraft !== null && workflowDraftWasSent(workflowDraft, chat.messages);
  useEffect(() => {
    if (workflowDraft) chat.setDraft(workflowDraft.text);
  }, [workflowDraft, chat.setDraft]);
  useEffect(() => {
    if (!workflowSent || !workflowDraft) return;
    clearWorkflowDraft(thread);
    setWorkflowDraft(null);
    if (chat.draft === workflowDraft.text) chat.setDraft("");
    onWorkflowConsumed?.();
  }, [thread, workflowSent, workflowDraft, chat.draft, chat.setDraft, onWorkflowConsumed]);
  const changeDraft = (text: string) => {
    if (workflowDraft) {
      const edited = { ...workflowDraft, text, edited: true };
      saveWorkflowDraft(edited);
      setWorkflowDraft(edited);
      onWorkflowConsumed?.();
    }
    chat.setDraft(text);
  };
  const consumedWorkflow = useRef<typeof workflowRequest>(null);
  useEffect(() => {
    if (!workflowRequest || workflowRequest.thread !== thread || !workflowDraft || workflowSent || consumedWorkflow.current === workflowRequest) return;
    if (workflowDraft.edited || workflowDraft.text !== workflowDraft.request) { onWorkflowConsumed?.(); return; }
    if (chat.historyLoading || chat.modelsLoading || chat.live || chat.draft !== workflowDraft.text) return;
    consumedWorkflow.current = workflowRequest;
    if (workflowDraft.request === workflowRequest.text && (chat.model === AUTO_MODEL_ID || chat.modelOptions.some(model => model.id === chat.model && model.available !== false))) chat.submit(workflowDraft.text, workflowDraft.context);
    onWorkflowConsumed?.();
  }, [workflowRequest, workflowDraft, workflowSent, thread, chat.draft, chat.historyLoading, chat.modelsLoading, chat.live, chat.modelOptions, chat.model, chat.submit, onWorkflowConsumed]);
  const replayStarted = useRef(false);
  useEffect(() => {
    if (!replay || chat.historyLoading || replayStarted.current) return;
    replayStarted.current = true;
    chat.submit(replayPrompt);
  }, [replay, chat.historyLoading, chat.submit]);
  const busy = !!chat.live;
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const baseContext = workflowDraft?.context ?? chat.editing?.context ?? undefined;
  const submitWithContext = (text?: string) => {
    const q = (text ?? chat.draft).trim();
    if (!q) return;
    chat.submit(text, mergeAttachments(baseContext, attachments));
    setAttachments([]);
  };
  const pendingContext = baseContext ?? null;
  const composer = <div className="composer-stack">
    {chat.editing && <div className="composer-edit"><span>Editing question</span><button type="button" onClick={chat.cancelEdit}>Cancel</button></div>}
    {pendingContext && <div className="composer-context"><span>{pendingContext.summary}</span></div>}
    <PromptBar value={chat.draft} onChange={changeDraft} onSend={submitWithContext} onStop={chat.stop} busy={busy || chat.historyLoading} models={chat.modelOptions} model={chat.model} onModelChange={chat.setModel} modelError={chat.modelsError} onRetry={chat.retryModels} providers={chat.providers} modelsLoading={chat.modelsLoading} starters={suggestedPrompts} attachments={attachments} onAttachmentsChange={setAttachments} inputRef={chat.inputRef} />
  </div>;
  const empty = chat.messages.length === 0 && !chat.live && !chat.pendingServerRun;
  const modelMissing = !chat.modelsLoading && chat.model !== AUTO_MODEL_ID && !chat.modelOptions.some(item => item.available !== false);
  const promptsBlocked = !replay && (chat.modelsError || modelMissing);
  const wide = useWideLayout();
  const entries = collectRailEntries(chat.messages, chat.live, thread);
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
    const reveal = () => {
      const target = Array.from(el.querySelectorAll<HTMLElement>("[data-artifact-anchor]")).reverse().find(node => node.getBoundingClientRect().width > 0);
      const view = el.getBoundingClientRect();
      const header = document.querySelector(".dime-header")?.getBoundingClientRect();
      const covered = header ? Math.max(0, header.bottom - view.top) : 0;
      const top = target ? Math.max(0, el.scrollTop + target.getBoundingClientRect().top - view.top - covered - 24) : el.scrollHeight;
      if (typeof el.scrollTo === "function") el.scrollTo({ top, behavior: "auto" });
      else el.scrollTop = top;
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => requestAnimationFrame(reveal));
    else setTimeout(reveal, 0);
  }, [thread, chat.historyLoading, chat.live, chat.messages, chat.scrollRef]);
  const [railDismissedAt, setRailDismissedAt] = useState(0);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [railNavOpen, setRailNavOpen] = useState(false);
  const railDismissed = railDismissedAt >= entries.length && entries.length > 0;
  const hasArtifacts = entries.length > 0;
  const hasHoistedArtifacts = entries.some(entry => !entry.inlineOnly);
  const panelOpen = wide && hasArtifacts && !railDismissed && (hasHoistedArtifacts || railNavOpen);
  const hoistLarge = panelOpen;
  const liveWorking = !!chat.live && !chat.live.done;
  const stripVisible = hasArtifacts && !panelOpen && !overlayOpen;
  useEffect(() => {
    if (!wide) { if (railNavOpen) setRailNavOpen(false); return; }
    if (overlayOpen) setOverlayOpen(false);
  }, [wide, overlayOpen, railNavOpen]);
  const closeRails = () => {
    setRailDismissedAt(entries.length);
    setRailNavOpen(false);
    setOverlayOpen(false);
  };
  useEffect(() => {
    if (!panelOpen && !overlayOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !(event.target instanceof HTMLElement && ["INPUT", "TEXTAREA"].includes(event.target.tagName))) closeRails();
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [panelOpen, overlayOpen, entries.length]);
  const navigateToArtifact = (anchorId: string) => {
    setOverlayOpen(false);
    scrollToArtifactAnchor(anchorId);
  };
  const openRail = () => {
    if (wide) {
      setRailDismissedAt(0);
      setRailNavOpen(true);
    } else setOverlayOpen(true);
  };
  const pendingServerVisible = !!chat.pendingServerRun && !chat.live;
  const pendingQuestionMissing = pendingServerVisible && !chat.messages.some(message => message.role === "user" && message.text === chat.pendingServerRun?.question);
  const conversationRows: ReactNode[] = [];
  for (let index = 0; index < chat.messages.length; index += 1) {
    const message = chat.messages[index];
    if (message.role === "assistant" && message.superseded) continue;
    if (message.role === "assistant") {
      conversationRows.push(<AssistantTurn key={index} message={message} prefix={`${thread}-${index}-`} thread={thread} onFollowUp={chat.submit} onRetry={() => chat.retry(index)} hoistLarge={hoistLarge} suppressInFlightNotice={pendingServerVisible} />);
      continue;
    }
    if (!message.superseded) {
      conversationRows.push(<UserTurn key={index} text={message.text} onEdit={busy || chat.historyLoading ? undefined : () => chat.beginEdit(index)} />);
      continue;
    }
    const replaced: ReactNode[] = [<UserTurn key={`${index}-user`} text={message.text} />];
    let end = index + 1;
    while (end < chat.messages.length && chat.messages[end].role !== "user") {
      const assistant = chat.messages[end];
      if (assistant.role === "assistant") replaced.push(<AssistantTurn key={end} message={assistant} prefix={`${thread}-${end}-`} thread={thread} onFollowUp={chat.submit} hoistLarge={hoistLarge} suppressInFlightNotice={pendingServerVisible} />);
      end += 1;
    }
    conversationRows.push(<EditedTurn key={index} text={message.text}>{replaced}</EditedTurn>);
    index = end - 1;
  }
  return <div className="chat-view">
    {replay && <div className=" bg-inset px-6 py-2 text-center text-meta text-ink-2">Development replay · illustrative data, not live analysis</div>}
    {pendingServerVisible && <PendingRunNotice checking={chat.pendingRunChecking} onRefresh={chat.refreshPendingRun} />}
    {empty ? <section className="chat-empty" aria-label="Ask Dime">
      <h1 className="sr-only">Ask Dime</h1>
      {composer}
      <div className="chat-prompt-list">{suggestedPrompts.map(prompt => <div key={prompt.text} className="chat-prompt-row">
        <button type="button" className="chat-prompt" disabled={chat.historyLoading || promptsBlocked} title={promptsBlocked ? "Connect a model provider to use example questions" : undefined} onClick={event => {
          changeDraft(prompt.text);
          event.currentTarget.closest(".chat-empty")?.querySelector("textarea")?.focus();
        }}>
          <span className="chat-prompt-text">{prompt.text}</span>
        </button>
        <button type="button" className="chat-prompt-send" aria-label="Send this question" title="Send this question" disabled={chat.historyLoading || busy || promptsBlocked || !chat.canSubmit} onClick={() => submitWithContext(prompt.text)}>
          <ArrowUp aria-hidden="true" className="size-3.5" />
        </button>
      </div>)}</div>
      {chat.historyLoading && <p role="status" className="mt-4 text-meta text-ink-3">Loading conversation…</p>}
      {chat.historyError && <p role="alert" className="mt-4 text-meta text-red">{chat.historyError}</p>}
    </section> : <>
      <h1 className="sr-only">{chat.messages.find(m => m.role === "user" && !m.superseded)?.text.slice(0, 80) || "Conversation"}</h1>
      <div className="chat-split">
        <div className="chat-main">
          <div className="conversation-shell">
            <div className="conversation" ref={chat.scrollRef} role="log" aria-live="polite" aria-busy={busy} aria-label="Conversation" onScroll={chat.onConversationScroll} style={{ width: "min(920px, calc(100% - 48px))", paddingBottom: 48, maskImage: "linear-gradient(to bottom, transparent 0, black 22px)", WebkitMaskImage: "linear-gradient(to bottom, transparent 0, black 22px)" }}>
              {conversationRows}
              {pendingQuestionMissing && chat.pendingServerRun && <UserTurn text={chat.pendingServerRun.question} />}
              {chat.live && <LiveTurn live={chat.live} thread={thread} hoistLarge={hoistLarge} />}
              {chat.pending && <div className="opacity-55" aria-label="Queued message sends when the current answer finishes"><UserTurn text={chat.pending} /></div>}
            </div>
          </div>
          <div className="composer-dock border-t border-line" style={{ paddingLeft: "max(24px, calc((100% - 920px) / 2))", paddingRight: "max(24px, calc((100% - 920px) / 2))" }}>
            {!chat.following && <div className="flex justify-center pb-2"><button type="button" className="jump-latest" style={{ margin: 0 }} onClick={chat.jumpToLatest}><ArrowDown aria-hidden="true" className="size-3.5" />Jump to latest</button></div>}
            {composer}
          </div>
        </div>
        {stripVisible && <RailStrip entries={entries} onOpen={openRail} onNavigate={navigateToArtifact} />}
        {panelOpen && (
          <aside className="artifact-rail" aria-label="Artifacts in this thread">
            <ArtifactRail entries={entries} mode="panel" liveWorking={liveWorking} onClose={closeRails} onNavigate={navigateToArtifact} />
          </aside>
        )}
        {overlayOpen && (
          <div className="rail-overlay-backdrop" onClick={() => setOverlayOpen(false)}>
            <aside className="rail-overlay" aria-label="Artifacts in this thread" onClick={(event) => event.stopPropagation()}>
              <ArtifactRail entries={entries} mode="overlay" liveWorking={liveWorking} onClose={() => setOverlayOpen(false)} onNavigate={navigateToArtifact} />
            </aside>
          </div>
        )}
      </div>
    </>}
  </div>;
}
