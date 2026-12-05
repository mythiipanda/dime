"use client";

import { useEffect, useRef, useState } from "react";
import { X, ArrowDown, Check, Copy } from "lucide-react";
import { Button } from "../ds/Button";
import { PromptBar } from "../ds/PromptBar";
import { AnswerMarkdown } from "../ds/AnswerMarkdown";
import { CitationChip } from "../ds/CitationChip";
import { ToolChips } from "../ds/ToolChips";
import { StreamingText } from "../ds/StreamingText";
import { AnswerVerification, OmittedNote, StoppedNote } from "../site/harness/AnswerView";
import { StreamArtifacts, ArtifactShimmer } from "../site/harness/ArtifactsView";
import { useDimeChat } from "../site/harness/useDimeChat";
import type { ChatMsg } from "../site/harness/types";
import type { DimeArtifact, ToolState, VerificationCarry } from "../../lib/dime-stream";
import { citationDetails } from "../../lib/citation-details";
import { failureCopy } from "../../lib/stream/labels";
import { clearWorkflowDraft, createWorkflowDraft, loadWorkflowDraft, saveWorkflowDraft, workflowDraftWasSent, type WorkflowDraft } from "../../lib/workflow-drafts";
import { splitViewContext } from "../../lib/view-context";

const LARGE_ARTIFACT_KINDS = ["table", "cap_summary", "memo", "team_card", "player_card", "trade_verdict"];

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
  { text: "Where do the Celtics' shots come from, and how does that compare to league average?", detail: "Cited answer with shot profile" },
  { text: "Which five-man units have the best net rating on the Hornets?", detail: "Cited answer from real lineup data" },
  { text: "How much cap space can the Nets create this summer?", detail: "Cited answer with cap-sheet artifacts" },
  { text: "Can the Lakers aggregate salaries in a trade for Giannis Antetokounmpo?", detail: "Cited answer with a trade-legality verdict" },
];

const replayPrompt = "Build a scouting report on Shai Gilgeous-Alexander";

const demoScenarios = [
  { href: "/trades?team=MIA", title: "Trade deadline war room", detail: "Build a Miami star trade and check it against the apron" },
  { href: "/draft", title: "Draft night board", detail: "Rank and compare this class with real measurements" },
  { href: "/cap?team=BOS", title: "Cap sheet planning", detail: "Walk Boston's second-apron ledger year by year" },
];

function UserTurn({ text }: { text: string }) {
  const { context, text: prose } = splitViewContext(text);
  if (!context) return <div className="user-turn">{prose}</div>;
  return <div className="user-turn"><span className="user-turn-context" title="View context attached from the surface you asked this in">{context.summary}</span>{prose}</div>;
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

function CopyAnswerButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className="flex shrink-0 items-center">
      <button
        className="icon-button text-ink-3"
        aria-label={copied ? "Copied" : "Copy answer"}
        onClick={() => {
          void navigator.clipboard.writeText(text).then(() => setCopied(true));
        }}
      >
        {copied ? <Check width={13} height={13} /> : <Copy width={13} height={13} />}
      </button>
    </div>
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

export function AssistantTurn({ message, prefix, thread, onFollowUp, onRetry, hoistLarge = false }: { message: Extract<ChatMsg, { role: "assistant" }>; prefix: string; thread?: string; onFollowUp: (text: string) => void; onRetry?: () => void; hoistLarge?: boolean }) {
  const turnMeta = formatTurnMeta(message.durationMs, message.tools?.length, message.artifacts.length);
  return <article className="assistant-turn">
    {turnMeta && <div className="turn-meta">{turnMeta}</div>}
    <ToolChips busy={false} thinking={message.thinking ?? []} tools={message.tools ?? []} />
    {message.inFlight && <InFlightNotice />}
    {message.failure && <FailureNotice failure={message.failure} partial={!!(message.text.trim() || message.artifacts.length)} onRetry={onRetry} />}
    <PiAnswer text={message.text} carry={message.carry} prefix={prefix} />
    {message.carry?.submission?.omitted?.length ? <OmittedNote omitted={message.carry.submission.omitted} /> : null}
    {message.stopped ? <StoppedNote /> : null}
    <StreamArtifacts artifacts={message.artifacts} excludeKinds={hoistLarge ? LARGE_ARTIFACT_KINDS : undefined} shareContext={message.carry?.runId && thread ? { run_id: message.carry.runId, thread } : undefined} />
    <div className="flex items-baseline justify-between gap-3">
      <div className="min-w-0 grow"><AnswerVerification carry={message.carry} artifacts={message.artifacts} prefix={prefix} /></div>
      {message.text && <CopyAnswerButton text={message.text} />}
    </div>
    {(message.suggestions.length > 0 ? message.suggestions : (message.carry?.submission?.followups ?? [])).map(suggestion => <button key={suggestion} className="suggestion-row text-meta" onClick={() => onFollowUp(suggestion)}>{suggestion}</button>)}
  </article>;
}

export function LiveTurn({ live, thread, hoistLarge = false }: { live: { thinking: { label: string }[]; tools: ToolState[]; text: string; carry: VerificationCarry | null; artifacts: DimeArtifact[]; startedAt?: number }; thread: string; hoistLarge?: boolean }) {
  return (
    <article className="assistant-turn" aria-label="Dime response">
      <ToolChips busy thinking={live.thinking} tools={live.tools} startedAt={live.startedAt} />
      <StreamingText streaming><PiAnswer text={live.text} carry={live.carry} prefix={`${thread}-live-`} animating /></StreamingText>
      <StreamArtifacts artifacts={live.artifacts} excludeKinds={hoistLarge ? LARGE_ARTIFACT_KINDS : undefined} shareContext={live.carry?.runId ? { run_id: live.carry.runId, thread } : undefined} />
    </article>
  );
}

export function ChatView({ thread, replay, skipHistory, onRunDone, onRunStart, workflowRequest, onWorkflowConsumed, onNavigate }: { thread: string; replay: string | null; skipHistory?: boolean; onRunDone: (question: string) => void; onRunStart?: (question: string) => void; workflowRequest?: { thread: string; text: string } | null; onWorkflowConsumed?: () => void; onNavigate?: (tab: "today" | "workflows") => void }) {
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
    if (workflowDraft.request === workflowRequest.text && chat.modelOptions.some(model => model.id === chat.model && model.available !== false)) chat.submit(workflowDraft.text, workflowDraft.context);
    onWorkflowConsumed?.();
  }, [workflowRequest, workflowDraft, workflowSent, thread, chat.draft, chat.historyLoading, chat.modelsLoading, chat.live, chat.modelOptions, chat.model, chat.submit, onWorkflowConsumed]);
  const replayStarted = useRef(false);
  useEffect(() => {
    if (!replay || chat.historyLoading || replayStarted.current) return;
    replayStarted.current = true;
    chat.submit(replayPrompt);
  }, [replay, chat.historyLoading, chat.submit]);
  const busy = !!chat.live;
  const submitWithContext = (text?: string) => chat.submit(text, workflowDraft?.context);
  const pendingContext = workflowDraft?.context ?? null;
  const composer = <div className="composer-stack">
    {pendingContext && <div className="composer-context"><span>{pendingContext.summary}</span></div>}
    <PromptBar value={chat.draft} onChange={changeDraft} onSend={submitWithContext} onStop={chat.stop} busy={busy || chat.historyLoading} models={chat.modelOptions} model={chat.model} onModelChange={chat.setModel} modelError={chat.modelsError} onRetry={chat.retryModels} providers={chat.providers} modelsLoading={chat.modelsLoading} />
  </div>;
  const empty = chat.messages.length === 0 && !chat.live;
  const openSurface = (tab: "today" | "workflows") => {
    if (onNavigate) onNavigate(tab);
    else window.dispatchEvent(new CustomEvent("dime:navigate", { detail: { tab } }));
  };
  const wide = useWideLayout();
  const streamArtifacts = [...chat.messages.flatMap(message => message.role === "assistant" ? message.artifacts : []), ...(chat.live?.artifacts ?? [])];
  const railArtifacts = streamArtifacts.filter(artifact => LARGE_ARTIFACT_KINDS.includes(artifact.kind));
  const [railDismissedAt, setRailDismissedAt] = useState(0);
  const railDismissed = railDismissedAt >= railArtifacts.length && railArtifacts.length > 0;
  const liveWorking = !!chat.live && !chat.live.done;
  const [stickyOpen, setStickyOpen] = useState(false);
  useEffect(() => {
    if (railArtifacts.length > 0) setStickyOpen(true);
  }, [railArtifacts.length]);
  const hoistLarge = wide && (railArtifacts.length > 0 || stickyOpen) && !railDismissed;
  useEffect(() => {
    if (!hoistLarge) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !(event.target instanceof HTMLElement && ["INPUT", "TEXTAREA"].includes(event.target.tagName))) setRailDismissedAt(railArtifacts.length);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [hoistLarge, railArtifacts.length]);
  return <div className="chat-view">
    {replay && <div className=" bg-inset px-6 py-2 text-center text-meta text-ink-2">Development replay · illustrative data, not live analysis</div>}
    {empty ? <section className="chat-empty" aria-labelledby="chat-empty-title">
      <div className="chat-empty-layout">
        <div className="chat-empty-main">
          <h1 id="chat-empty-title">Ask the basketball question. <br className="chat-empty-title-break" />Judge the evidence.</h1>
          <p className="chat-empty-intro">Dime answers NBA roster, matchup and player questions from its basketball data warehouse. Open the citations to inspect the rows behind a claim; when coverage is missing, the answer says so.</p>
          {composer}
          <div className="chat-prompts">
            <h2>Start with a real question</h2>
            <div className="chat-prompt-list">{suggestedPrompts.map(prompt => <button key={prompt.text} className="chat-prompt" disabled={chat.historyLoading || busy} onClick={event => {
              if (chat.canSubmit) {
                chat.submit(prompt.text);
                return;
              }
              const surface = event.currentTarget.closest(".chat-empty");
              changeDraft(prompt.text);
              surface?.querySelector("textarea")?.focus();
            }}>
              <span className="min-w-0"><span className="chat-prompt-text">{prompt.text}</span><span className="chat-prompt-detail">{prompt.detail}</span></span>
              <span className="chat-prompt-action">{chat.canSubmit ? "Ask this" : "Use question"}</span>
            </button>)}</div>
          </div>
          <div className="chat-prompts">
            <h2>Or walk into a live war room</h2>
            <div className="chat-prompt-list">{demoScenarios.map(scenario => <a key={scenario.href} className="chat-prompt" href={scenario.href}>
              <span className="min-w-0"><span className="chat-prompt-text">{scenario.title}</span><span className="chat-prompt-detail">{scenario.detail}</span></span>
              <span className="chat-prompt-action">Open</span>
            </a>)}</div>
          </div>
        </div>
        <aside className="chat-orientation" aria-labelledby="chat-orientation-title">
          <h2 id="chat-orientation-title">What a good answer includes</h2>
          <div className="orientation-fact">
            <h3>Cited claims</h3>
            <p>Citations open the source rows behind the analysis, so a number can be checked where it came from.</p>
          </div>
          <div className="orientation-fact">
            <h3>Honest coverage</h3>
            <p>Missing or stale data is labeled. Dime does not substitute sample rows or pretend the warehouse is a live feed.</p>
          </div>
          <div className="orientation-fact">
            <h3>A clear next step</h3>
            <p>Follow up in chat, move into a guided workflow, or inspect the warehouse view when the question changes.</p>
          </div>
          <div className="chat-orientation-actions">
            <Button size="sm" variant="secondary" onClick={() => openSurface("workflows")}>Browse guided workflows</Button>
            <Button size="sm" variant="quiet" onClick={() => openSurface("today")}>See today’s league snapshot</Button>
          </div>
        </aside>
      </div>
      {chat.historyLoading && <p role="status" className="mt-4 text-meta text-ink-3">Loading conversation…</p>}
      {chat.historyError && <p role="alert" className="mt-4 text-meta text-red">{chat.historyError}</p>}
    </section> : <>
      <h1 className="sr-only">{chat.messages.find(m => m.role === "user")?.text.slice(0, 80) || "Conversation"}</h1>
      <div className="chat-split">
        <div className="chat-main">
          <div className="conversation-shell">
            <div className="conversation" ref={chat.scrollRef} role="log" aria-live="polite" aria-busy={busy} aria-label="Conversation" onScroll={chat.onConversationScroll}>
              {chat.messages.map((message, index) => message.role === "user" ? <UserTurn key={index} text={message.text} /> : <AssistantTurn key={index} message={message} prefix={`${thread}-${index}-`} thread={thread} onFollowUp={chat.submit} onRetry={() => chat.retry(index)} hoistLarge={hoistLarge} />)}
              {chat.live && <LiveTurn live={chat.live} thread={thread} hoistLarge={hoistLarge} />}
              {chat.pending && <div className="opacity-55" aria-label="Queued message sends when the current answer finishes"><UserTurn text={chat.pending} /></div>}
            </div>
            {!chat.following && <button type="button" className="jump-latest" onClick={chat.jumpToLatest}><ArrowDown aria-hidden="true" className="size-3.5" />Jump to latest</button>}
          </div>
          <div className="composer-dock">{composer}<p className="mt-2 text-center text-meta text-ink-3">Dime can be wrong. Check the cited rows before relying on a number.</p></div>
        </div>
        {!hoistLarge && railDismissed && wide && (
          <button type="button" className="rail-reopen" aria-label={`Show artifacts panel (${railArtifacts.length})`} onClick={() => setRailDismissedAt(0)}>
            Artifacts <span className="tabular-nums text-ink-3">{railArtifacts.length}</span>
          </button>
        )}
        {hoistLarge && <aside className="artifact-rail" aria-label="Artifacts">
          <div className="rail-head">
            <span className="rail-title">Artifacts</span>
            <span className="flex items-center gap-1"><span className="rail-count">{railArtifacts.length > 0 ? railArtifacts.length : ""}</span><button type="button" className="icon-button" aria-label="Close artifact panel" title="Close artifact panel (Esc)" onClick={() => setRailDismissedAt(railArtifacts.length)}><X size={14} aria-hidden="true" /></button></span>
          </div>
          {chat.messages.map((message, index) => message.role === "assistant" && message.artifacts.some(artifact => LARGE_ARTIFACT_KINDS.includes(artifact.kind)) ? (
            <StreamArtifacts key={index} artifacts={message.artifacts} includeKinds={LARGE_ARTIFACT_KINDS} shareContext={message.carry?.runId && thread ? { run_id: message.carry.runId, thread } : undefined} />
          ) : null)}
          {chat.live && <StreamArtifacts artifacts={chat.live.artifacts} includeKinds={LARGE_ARTIFACT_KINDS} shareContext={chat.live.carry?.runId ? { run_id: chat.live.carry.runId, thread } : undefined} />}
          {liveWorking && <div className="mt-4"><ArtifactShimmer /></div>}
        </aside>}
      </div>
    </>}
  </div>;
}
