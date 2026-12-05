"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, Check, ChevronRight, Copy, Pencil, RotateCcw } from "lucide-react";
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

const INLINE_ONLY_KINDS = ["report_link", "notebook_link"];
const HOISTED_KINDS = ["table", "cap_summary", "memo", "team_card", "player_card", "trade_verdict", "chart", "compare", "scatter", "shot_chart"];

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
  return <div className="user-turn-wrap">
    <div className="user-turn">{context ? <span className={userData ? "user-turn-context user-turn-context-data" : "user-turn-context"} title={userData ? "User-supplied data pasted in as context — not warehouse evidence" : "View context attached from the surface you asked this in"}>{context.summary}</span> : null}{prose}</div>
    {onEdit ? <button type="button" className="icon-button user-edit" aria-label="Edit question" title="Edit question" onClick={onEdit}><Pencil className="size-3.5" aria-hidden="true" /></button> : null}
  </div>;
}

function EditedTurn({ text, children }: { text: string; children: ReactNode }) {
  const { text: prose } = splitViewContext(text);
  return <details className="edited-turn">
    <summary><ChevronRight className="edited-turn-caret size-3.5" aria-hidden="true" /><span className="edited-turn-label">Edited</span><span className="edited-turn-question">{prose}</span></summary>
    <div className="edited-turn-body">{children}</div>
  </details>;
}

function sourceSummary(source: import("../../lib/evidence").PiSource) {
  const data = source.data && typeof source.data === "object" && !Array.isArray(source.data) ? source.data as Record<string, unknown> : {};
  const meta = data.meta && typeof data.meta === "object" ? data.meta as Record<string, unknown> : {};
  const provenance = data.provenance && typeof data.provenance === "object" ? data.provenance as Record<string, unknown> : {};
  const pick = (...values: unknown[]) => values.find((value): value is string => typeof value === "string" && !!value.trim()) || "";
  return {
    table: pick(meta.table, source.label, source.tool) || "Not recorded",
    season: pick(meta.season, provenance.season, data.season) || "Not recorded",
    origin: pick(meta.source, provenance.origin, source.tool) || "Dime evidence",
    query: pick(data.sql, meta.sql, meta.query, provenance.sql),
    args: Object.entries(source.args ?? {}).map(([key, value]) => `${key} ${typeof value === "object" ? JSON.stringify(value) : String(value)}`).join(" · "),
    count: source.rows.length,
  };
}

function collapseSources(sources: import("../../lib/evidence").PiSource[]): { source: import("../../lib/evidence").PiSource; repeat: number }[] {
  const groups: { key: string; source: import("../../lib/evidence").PiSource; repeat: number }[] = [];
  for (const source of sources) {
    const sql = source.data && typeof source.data === "object" && !Array.isArray(source.data) ? String((source.data as Record<string, unknown>).sql ?? "") : "";
    const key = `${source.tool}|${JSON.stringify(source.args ?? {})}|${sql}`;
    const existing = groups.find(group => group.key === key);
    if (existing) existing.repeat += 1;
    else groups.push({ key, source, repeat: 1 });
  }
  return groups;
}

function SourcesDrawer({ sources }: { sources: import("../../lib/evidence").PiSource[] }) {
  if (!sources.length) return null;
  const collapsed = collapseSources(sources);
  return (
    <details className="answer-sources mt-3 rounded-lg border border-line bg-inset text-meta" aria-label="Sources and provenance">
      <summary className="cursor-pointer select-none px-3 py-2 font-bold text-ink-2 outline-accent focus-visible:outline-2">
        {collapsed.length} {collapsed.length === 1 ? "source" : "sources"}
      </summary>
      <ol className="border-t border-line px-3 py-2">
        {collapsed.map(({ source, repeat }) => {
          const summary = sourceSummary(source);
          return <li key={source.ref} className="border-b border-line py-2 last:border-b-0">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="font-bold text-ink">{source.label}</span>
              {repeat > 1 ? <span className="rounded bg-surface px-1.5 py-px text-meta font-bold tabular-nums text-ink-3" title={`This exact call was repeated ${repeat} times during the run`}>×{repeat}</span> : null}
              <span className="text-ink-3">{summary.table} · {summary.season} · {summary.count || "No"} rows · {summary.origin}</span>
            </div>
            {summary.query
              ? <pre className="mt-1 max-h-28 overflow-auto whitespace-pre-wrap rounded-md bg-surface p-2 leading-relaxed text-ink-2">{summary.query}</pre>
              : summary.args
                ? <p className="mt-1 text-ink-3">{summary.args}</p>
                : null}
          </li>;
        })}
      </ol>
    </details>
  );
}

export function PiAnswer({ text, carry, prefix, animating = false }: { text: string; carry: VerificationCarry | null; prefix: string; animating?: boolean }) {
  const sources = new Map((carry?.sources ?? []).map(source => [source.ref, source]));
  if (!text && !carry?.submission?.blocks.length) return null;
  const drawer = <SourcesDrawer sources={carry?.sources ?? []} />;
  if (!carry?.submission?.blocks.length) return <><AnswerMarkdown animating={animating} className="answer-verdict">{text}</AnswerMarkdown>{drawer}</>;
  return <>{carry.submission.blocks.map((block, index) => <div key={index} className="my-3">
    <AnswerMarkdown animating={animating} className={index === 0 ? "answer-verdict" : undefined}>{block.text}</AnswerMarkdown>
    {block.anchors.map((anchor, anchorIndex) => {
      const source = sources.get(anchor.ref);
      return source ? <CitationChip key={anchorIndex} index={anchorIndex} claim={`${source.label} · row ${anchor.row + 1} · ${anchor.columns.join(", ")}`} detail={citationDetails(source, anchor, prefix)} /> : <span key={anchorIndex} className="text-meta text-orange">Source {anchor.ref} unavailable</span>;
    })}
  </div>)}{drawer}</>;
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
    <div className="pending-run-notice">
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
  return <article className="assistant-turn">
    {turnMeta && <div className="turn-meta">{turnMeta}</div>}
    <ToolChips busy={false} thinking={message.thinking ?? []} tools={message.tools ?? []} />
    {message.inFlight && !suppressInFlightNotice && <InFlightNotice />}
    {message.failure && <FailureNotice failure={message.failure} partial={!!(message.text.trim() || message.artifacts.length)} onRetry={onRetry} />}
    <PiAnswer text={message.text} carry={message.carry} prefix={prefix} />
    {message.carry?.submission?.omitted?.length ? <OmittedNote omitted={message.carry.submission.omitted} /> : null}
    {message.stopped ? <StoppedNote /> : null}
    <StreamArtifacts artifacts={message.artifacts} excludeKinds={hoistLarge ? HOISTED_KINDS : undefined} anchorPrefix={`aa-${prefix}`} shareContext={message.carry?.runId && thread ? { run_id: message.carry.runId, thread } : undefined} />
    <div className="flex items-baseline justify-between gap-3">
      <div className="min-w-0 grow"><AnswerVerification carry={message.carry} artifacts={message.artifacts} prefix={prefix} /></div>
      <MessageActions>
        {onRetry && message.failure ? <MessageAction label="Retry this answer" onClick={onRetry}><RotateCcw width={13} height={13} aria-hidden="true" /></MessageAction> : null}
        {message.text ? <CopyAnswerAction text={message.text} /> : null}
      </MessageActions>
    </div>
    <FollowUpPills suggestions={message.suggestions.length > 0 ? message.suggestions : (message.carry?.submission?.followups ?? [])} onFollowUp={onFollowUp} />
  </article>;
}

export function LiveTurn({ live, thread, hoistLarge = false }: { live: { thinking: { label: string }[]; tools: ToolState[]; text: string; carry: VerificationCarry | null; artifacts: DimeArtifact[]; startedAt?: number }; thread: string; hoistLarge?: boolean }) {
  return (
    <article className="assistant-turn" aria-label="Dime response">
      <ToolChips busy thinking={live.thinking} tools={live.tools} startedAt={live.startedAt} />
      <StreamingText streaming><PiAnswer text={live.text} carry={live.carry} prefix={`${thread}-live-`} animating /></StreamingText>
      <StreamArtifacts artifacts={live.artifacts} excludeKinds={hoistLarge ? HOISTED_KINDS : undefined} anchorPrefix={`aa-${thread}-live-`} shareContext={live.carry?.runId ? { run_id: live.carry.runId, thread } : undefined} />
    </article>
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
  const [armedPrompt, setArmedPrompt] = useState<string | null>(null);
  const submitRef = useRef(submitWithContext);
  useEffect(() => {
    submitRef.current = submitWithContext;
  });
  useEffect(() => {
    if (!armedPrompt) return;
    if (chat.draft !== armedPrompt) {
      setArmedPrompt(null);
      return;
    }
    const timer = setTimeout(() => {
      setArmedPrompt(null);
      if (chat.canSubmit) submitRef.current(armedPrompt);
    }, 1500);
    return () => clearTimeout(timer);
  }, [armedPrompt, chat.draft, chat.canSubmit]);
  const wide = useWideLayout();
  const entries: RailEntry[] = [];
  const seenArtifacts = new Set<string>();
  const unseen = (artifact: DimeArtifact) => {
    const key = artifactDedupeKey(artifact);
    if (seenArtifacts.has(key)) return false;
    seenArtifacts.add(key);
    return true;
  };
  let latestTurnKey: string | null = null;
  chat.messages.forEach((message, messageIndex) => {
    if (message.role !== "assistant" || message.artifacts.length === 0) return;
    latestTurnKey = `m${messageIndex}`;
  });
  if (chat.live?.artifacts.length) latestTurnKey = "live";
  chat.messages.forEach((message, messageIndex) => {
    if (message.role !== "assistant") return;
    message.artifacts.forEach((artifact, artifactIndex) => {
      if (!unseen(artifact)) return;
      entries.push({
        key: `m${messageIndex}-${artifactIndex}`,
        artifact,
        shareContext: message.carry?.runId && thread ? { run_id: message.carry.runId, thread, index: artifactIndex } : undefined,
        anchorId: `aa-${thread}-${messageIndex}-${artifactIndex}`,
        inlineOnly: INLINE_ONLY_KINDS.includes(artifact.kind),
        defaultExpanded: `m${messageIndex}` === latestTurnKey,
      });
    });
  });
  chat.live?.artifacts.forEach((artifact, artifactIndex) => {
    if (!unseen(artifact)) return;
    entries.push({
      key: `live-${artifactIndex}`,
      artifact,
      shareContext: chat.live?.carry?.runId ? { run_id: chat.live.carry.runId, thread, index: artifactIndex } : undefined,
      anchorId: `aa-${thread}-live-${artifactIndex}`,
      inlineOnly: INLINE_ONLY_KINDS.includes(artifact.kind),
      defaultExpanded: true,
    });
  });
  const [railDismissedAt, setRailDismissedAt] = useState(0);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const railDismissed = railDismissedAt >= entries.length && entries.length > 0;
  const hasArtifacts = entries.length > 0;
  const panelOpen = wide && hasArtifacts && !railDismissed;
  const hoistLarge = panelOpen;
  const liveWorking = !!chat.live && !chat.live.done;
  const stripVisible = hasArtifacts && !panelOpen && !overlayOpen;
  useEffect(() => {
    if (!wide) return;
    if (overlayOpen) setOverlayOpen(false);
  }, [wide, overlayOpen]);
  const closeRails = () => {
    setRailDismissedAt(entries.length);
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
    const target = document.querySelector(`[data-artifact-anchor="${anchorId}"]`);
    if (!(target instanceof HTMLElement)) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    target.classList.remove("anchor-flash");
    void target.offsetWidth;
    target.classList.add("anchor-flash");
    window.setTimeout(() => target.classList.remove("anchor-flash"), 1600);
  };
  const openRail = () => {
    if (wide) setRailDismissedAt(0);
    else setOverlayOpen(true);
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
      <div className="chat-prompt-list">{suggestedPrompts.map(prompt => <button key={prompt.text} className="chat-prompt" disabled={chat.historyLoading || busy} onClick={event => {
        const surface = event.currentTarget.closest(".chat-empty");
        if (!chat.canSubmit) {
          changeDraft(prompt.text);
          surface?.querySelector("textarea")?.focus();
          return;
        }
        if (armedPrompt === prompt.text) {
          setArmedPrompt(null);
          surface?.querySelector("textarea")?.focus();
          return;
        }
        changeDraft(prompt.text);
        setArmedPrompt(prompt.text);
      }}>
        <span className="chat-prompt-text">{prompt.text}</span>
        {armedPrompt === prompt.text ? <span className="chat-prompt-arming" role="status">Sending — press again to edit</span> : null}
      </button>)}</div>
      {chat.historyLoading && <p role="status" className="mt-4 text-meta text-ink-3">Loading conversation…</p>}
      {chat.historyError && <p role="alert" className="mt-4 text-meta text-red">{chat.historyError}</p>}
    </section> : <>
      <h1 className="sr-only">{chat.messages.find(m => m.role === "user" && !m.superseded)?.text.slice(0, 80) || "Conversation"}</h1>
      <div className="chat-split">
        <div className="chat-main">
          <div className="conversation-shell">
            <div className="conversation" ref={chat.scrollRef} role="log" aria-live="polite" aria-busy={busy} aria-label="Conversation" onScroll={chat.onConversationScroll}>
              {conversationRows}
              {pendingQuestionMissing && chat.pendingServerRun && <UserTurn text={chat.pendingServerRun.question} />}
              {chat.live && <LiveTurn live={chat.live} thread={thread} hoistLarge={hoistLarge} />}
              {chat.pending && <div className="opacity-55" aria-label="Queued message sends when the current answer finishes"><UserTurn text={chat.pending} /></div>}
            </div>
            {!chat.following && <button type="button" className="jump-latest" onClick={chat.jumpToLatest}><ArrowDown aria-hidden="true" className="size-3.5" />Jump to latest</button>}
          </div>
          <div className="composer-dock">{composer}</div>
        </div>
        {stripVisible && (
          <button type="button" className="rail-strip" aria-label={`Show artifacts panel (${entries.length})`} onClick={openRail}>
            <span className="rail-strip-label">Artifacts</span>
            <span className="rail-strip-count tabular-nums">{entries.length}</span>
          </button>
        )}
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
