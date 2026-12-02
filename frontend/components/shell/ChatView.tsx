"use client";

import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy } from "lucide-react";
import { Button } from "../ds/Button";
import { PromptBar } from "../ds/PromptBar";
import { CitationChip } from "../ds/CitationChip";
import { EvidenceTrace } from "../ds/EvidenceTrace";
import { StreamingText } from "../ds/StreamingText";
import { AnswerVerification, OmittedNote, StoppedNote } from "../site/harness/AnswerView";
import { StreamArtifacts } from "../site/harness/ArtifactsView";
import { useDimeChat } from "../site/harness/useDimeChat";
import type { ChatMsg } from "../site/harness/types";
import type { DimeArtifact, ToolState, VerificationCarry } from "../../lib/dime-stream";
import { citationDetails } from "../../lib/citation-details";
import { failureCopy } from "../../lib/stream/labels";
import { clearWorkflowDraft, createWorkflowDraft, loadWorkflowDraft, saveWorkflowDraft, workflowDraftWasSent, type WorkflowDraft } from "../../lib/workflow-drafts";
import { splitViewContext } from "../../lib/view-context";
import { getHomeSnapshot, type HomeSnapshot } from "../../lib/warehouse";
import { landingStarts, type LandingStart } from "../../lib/landing-starts";
import { Skeleton } from "../ds/Skeleton";

const suggestedPrompts = [
  { text: "Can Miami aggregate salaries for Giannis under the apron?", detail: "Roster construction and cap rules" },
  { text: "Which five-man units have the best net rating on the Hornets?", detail: "Lineup performance" },
  { text: "Compare Jokić and Kennard on efficiency and usage", detail: "Player evaluation" },
];

const replayPrompt = "Build a scouting report on Shai Gilgeous-Alexander";

function UserTurn({ text }: { text: string }) {
  const { context, text: prose } = splitViewContext(text);
  if (!context) return <div className="user-turn">{prose}</div>;
  return <div className="user-turn"><span className="user-turn-context" title="View context attached from the surface you asked this in">{context.summary}</span>{prose}</div>;
}

export function PiAnswer({ text, carry, prefix }: { text: string; carry: VerificationCarry | null; prefix: string }) {
  const sources = new Map((carry?.sources ?? []).map(source => [source.ref, source]));
  if (!carry?.submission?.blocks.length) return <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>;
  return <>{carry.submission.blocks.map((block, index) => <div key={index} className="my-3">
    <ReactMarkdown remarkPlugins={[remarkGfm]}>{block.text}</ReactMarkdown>
    {block.anchors.map((anchor, anchorIndex) => {
      const source = sources.get(anchor.ref);
      return source ? <CitationChip key={anchorIndex} index={anchorIndex} claim={`${source.label} · row ${anchor.row + 1} · ${anchor.columns.join(", ")}`} detail={citationDetails(source, anchor, prefix)} /> : <span key={anchorIndex} className="text-meta text-orange">Source {anchor.ref} unavailable</span>;
    })}
  </div>)}</>;
}

function FailureNotice({ failure, onRetry }: { failure: { kind: string; message: string }; onRetry?: () => void }) {
  const copy = failureCopy(failure.kind);
  return (
    <div role="alert" className="my-4 flex items-center gap-3 rounded-lg border border-red/25 bg-red-tint px-4 py-3 text-meta">
      <div className="flex-1">
        <div className="font-bold text-ink">{copy.title}</div>
        <p className="mt-0.5 leading-relaxed text-ink-2">{copy.body}</p>
      </div>
      {onRetry && <button className="failure-retry" onClick={onRetry}>Try again</button>}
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

export function AssistantTurn({ message, prefix, thread, onFollowUp, onRetry }: { message: Extract<ChatMsg, { role: "assistant" }>; prefix: string; thread?: string; onFollowUp: (text: string) => void; onRetry?: () => void }) {
  return <article className="assistant-turn">
    <EvidenceTrace busy={false} thinking={message.thinking ?? []} tools={message.tools ?? []} />
    <PiAnswer text={message.text} carry={message.carry} prefix={prefix} />
    {message.carry?.submission?.omitted?.length ? <OmittedNote omitted={message.carry.submission.omitted} /> : null}
    {message.stopped ? <StoppedNote /> : null}
    <StreamArtifacts artifacts={message.artifacts} shareContext={message.carry?.runId && thread ? { run_id: message.carry.runId, thread } : undefined} />
    <div className="flex items-baseline justify-between gap-3">
      <div className="min-w-0 grow"><AnswerVerification carry={message.carry} artifacts={message.artifacts} prefix={prefix} /></div>
      {message.text && <CopyAnswerButton text={message.text} />}
    </div>
    {message.failure && <FailureNotice failure={message.failure} onRetry={onRetry} />}
    {message.suggestions.map(suggestion => <button key={suggestion} className="suggestion-row text-meta" onClick={() => onFollowUp(suggestion)}>{suggestion}</button>)}
  </article>;
}

export function LiveTurn({ live, thread }: { live: { thinking: { label: string }[]; tools: ToolState[]; text: string; carry: VerificationCarry | null; artifacts: DimeArtifact[] }; thread: string }) {
  return (
    <article className="assistant-turn" aria-label="Dime response">
      <EvidenceTrace busy thinking={live.thinking} tools={live.tools} />
      <StreamingText streaming><PiAnswer text={live.text} carry={live.carry} prefix={`${thread}-live-`} /></StreamingText>
      <StreamArtifacts artifacts={live.artifacts} shareContext={live.carry?.runId ? { run_id: live.carry.runId, thread } : undefined} />
    </article>
  );
}

type LandingSurface = "today" | "workflows" | LandingStart["tab"];

function LandingStarts({ onOpenSurface }: { onOpenSurface: (tab: LandingSurface, params?: { team?: string }) => void }) {
  const [data, setData] = useState<HomeSnapshot | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError(false);
    getHomeSnapshot().then(value => { if (active) setData(value); }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [attempt]);
  if (error) return <section className="landing-starts" aria-labelledby="landing-starts-title">
    <h2 id="landing-starts-title">Warehouse-backed starts</h2>
    <div role="alert" className="landing-start-error">
      <p>Could not load warehouse-backed starts. No sample data is substituted.</p>
      <button type="button" onClick={() => setAttempt(value => value + 1)}>Try again</button>
    </div>
  </section>;
  if (!data) return <section className="landing-starts" aria-labelledby="landing-starts-title" role="status" aria-label="Loading warehouse-backed starts">
    <h2 id="landing-starts-title">Warehouse-backed starts</h2>
    <div className="grid gap-2" aria-hidden="true"><Skeleton className="h-12" /><Skeleton className="h-12" /><Skeleton className="h-12" /></div>
  </section>;
  const starts = landingStarts(data);
  return <section className="landing-starts" aria-labelledby="landing-starts-title">
    <h2 id="landing-starts-title">Warehouse-backed starts</h2>
    <div className="landing-start-list">{starts.map(start => <button key={start.id} type="button" className="landing-start" onClick={() => onOpenSurface(start.tab, start.team ? { team: start.team } : undefined)}>
      <span className="min-w-0"><span className="landing-start-title">{start.title}</span><span className="landing-start-detail">{start.detail}</span></span>
      <span className="landing-start-action">Open</span>
    </button>)}</div>
    <p className="landing-start-source">Real warehouse rows only. Missing coverage stays explicit.</p>
  </section>;
}

export function ChatView({ thread, replay, skipHistory, onRunDone, workflowRequest, onWorkflowConsumed, onNavigate }: { thread: string; replay: string | null; skipHistory?: boolean; onRunDone: (question: string) => void; workflowRequest?: { thread: string; text: string } | null; onWorkflowConsumed?: () => void; onNavigate?: (tab: LandingSurface, params?: { team?: string }) => void }) {
  const [workflowDraft, setWorkflowDraft] = useState<WorkflowDraft | null>(() => replay ? null : loadWorkflowDraft(thread) ?? (workflowRequest?.thread === thread ? createWorkflowDraft(thread, workflowRequest.text) : null));
  const chat = useDimeChat({ thread, replay, skipHistory, onRunDone, onSubmit: () => {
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
  const composer = <>{pendingContext && <div className="composer-context"><span>{pendingContext.summary}</span></div>}<PromptBar value={chat.draft} onChange={changeDraft} onSend={submitWithContext} onStop={chat.stop} busy={busy || chat.historyLoading} models={chat.modelOptions} model={chat.model} onModelChange={chat.setModel} modelError={chat.modelsError} onRetry={chat.retryModels} providers={chat.providers} modelsLoading={chat.modelsLoading} /></>;
  const empty = chat.messages.length === 0 && !chat.live;
  const openSurface = (tab: LandingSurface, params?: { team?: string }) => {
    if (onNavigate) onNavigate(tab, params);
    else window.dispatchEvent(new CustomEvent("dime:navigate", { detail: { tab } }));
  };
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
            <div className="chat-prompt-list">{suggestedPrompts.map(prompt => <button key={prompt.text} className="chat-prompt" disabled={chat.historyLoading} onClick={event => {
              if (chat.canSubmit) {
                chat.submit(prompt.text);
                return;
              }
              const surface = event.currentTarget.closest(".chat-empty");
              changeDraft(prompt.text);
              surface?.querySelector("textarea")?.focus();
            }}>
              <span className="min-w-0"><span className="chat-prompt-text">{prompt.text}</span><span className="chat-prompt-detail">{prompt.detail}</span></span>
              <span className="chat-prompt-action">{chat.canSubmit ? "Ask now" : "Use question"}</span>
            </button>)}</div>
          </div>
        </div>
        <aside className="chat-orientation" aria-labelledby="chat-orientation-title">
          <LandingStarts onOpenSurface={openSurface} />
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
          </div>
        </aside>
      </div>
      {chat.historyLoading && <p role="status" className="mt-4 text-meta text-ink-3">Loading conversation…</p>}
      {chat.historyError && <p role="alert" className="mt-4 text-meta text-red">{chat.historyError}</p>}
    </section> : <>
      <div className="conversation" ref={chat.scrollRef} aria-label="Conversation" onScroll={chat.onConversationScroll}>
        {chat.messages.map((message, index) => message.role === "user" ? <UserTurn key={index} text={message.text} /> : <AssistantTurn key={index} message={message} prefix={`${thread}-${index}-`} thread={thread} onFollowUp={chat.submit} onRetry={() => chat.retry(index)} />)}
        {chat.live && <LiveTurn live={chat.live} thread={thread} />}
      </div>
      <div className="composer-dock">{composer}<p className="mt-2 text-center text-meta text-ink-3">Dime can be wrong. Check the cited rows before relying on a number.</p></div>
    </>}
  </div>;
}
