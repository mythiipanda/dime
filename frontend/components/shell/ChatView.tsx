"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { PushPinIcon, ArrowDownIcon, ArrowUpIcon, ArrowUpRightIcon, CheckIcon, CaretRightIcon, CopyIcon, SidebarSimpleIcon, PencilIcon } from "@phosphor-icons/react";
import { PromptBar } from "../ds/PromptBar";
import { useSaveEvidence } from "../notebooks/SaveEvidence";
import { answerEvidence } from "@/lib/notebook-evidence";
import { MessageAction, MessageActions } from "../ds/MessageActions";
import { AnswerMarkdown } from "../ds/AnswerMarkdown";
import { CitationChip, CitationReturnButton, useCitationReturn } from "../ds/CitationChip";
import { ToolChips } from "../ds/ToolChips";
import { ReasoningTrace } from "../ds/ReasoningTrace";
import { StreamingText } from "../ds/StreamingText";
import { AnswerVerification, StoppedFrame, TurnFailure, TurnIssue } from "../site/harness/AnswerView";
import { StreamArtifacts, ArtifactRail, artifactDedupeKey, type RailEntry } from "../site/harness/ArtifactsView";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "../ui/dialog";
import { useDimeChat } from "../site/harness/useDimeChat";
import type { ChatMsg } from "../site/harness/types";
import type { DimeArtifact, ToolState, VerificationCarry } from "../../lib/dime-stream";
import { citationDetails } from "../../lib/citation-details";
import { replayPrompts } from "../../lib/replay";
import { AUTO_MODEL_ID } from "../../lib/modelCapability";
import { answerContentEmpty, normalizeAnswerText } from "../../lib/stream/sanitize";
import { clearWorkflowDraft, createWorkflowDraft, loadWorkflowDraft, saveWorkflowDraft, workflowDraftWasSent, type WorkflowDraft } from "../../lib/workflow-drafts";
import { splitViewContext, type ViewContext } from "../../lib/view-context";
import { mergeAttachments, type ComposerAttachment } from "../../lib/attachments";
import { loadChatContinuity, patchChatContinuity } from "../../lib/chat-continuity";
import { caretInsertion } from "../../lib/caret-insert";
import { QueuedTurnRow, queuedRestorePieces, queuedWireText } from "./QueuedTurn";
import { ChatEmptyState } from "./ChatEmptyState";
import { useContinuityCaret, useContinuityScrollRestore } from "./chat-continuity-hooks";
import { ToolAgent, ToolAgentStart } from "./ToolAgent";
import { useAskHandoff } from "./use-ask-handoff";
import { useEditPark } from "./use-edit-park";
import { useComposerGrowthCompensation } from "./use-composer-growth";
import { SourcePicker } from "./SourcePicker";
import type { ProjectIndex } from "./useProjects";
import { ComposerContextChip } from "./composer-context-chip";
import { Message, MessageBubble, MessageBubbleContent, MessageContent, MessageFooter } from "../motion/agents/message";
import { StreamingResponse } from "../motion/agents/streaming-response";
import { EvidenceDrawerHost, useEvidenceDrawer } from "../dime/EvidenceDrawer";
import { findFigureLinks, injectFigureLinks, parseEvidenceHref } from "../../lib/evidence-links";
import type { AnchorSelector, PiSource } from "../../lib/evidence";

const HOISTED_KINDS = ["cap_summary", "memo", "team_card", "player_card", "trade_verdict", "chart", "compare", "scatter", "shot_chart"];

function useNarrowLayout() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(max-width: 640px)");
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return narrow;
}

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

const menuPrompts = [
  { text: "Can the Lakers aggregate salaries in a trade for Giannis Antetokounmpo?" },
];

function UserTurn({ text, onEdit }: { text: string; onEdit?: () => void }) {
  const { context, text: prose } = splitViewContext(text);
  const userData = context?.kind === "user_data";
  return <Message from="user" animateIn className="user-turn-wrap">
    <MessageContent>
      <MessageBubble variant="soft" align="end" animateIn>
        <MessageBubbleContent className="user-turn">{context ? <span className="user-turn-context" title={userData ? "Data pasted into this question" : undefined}><strong>{context.kind === "source" ? "Source" : userData ? "Attached" : "From"}</strong> · {context.summary}</span> : null}{prose}</MessageBubbleContent>
      </MessageBubble>
    </MessageContent>
    {onEdit ? <button type="button" className="icon-button user-edit" aria-label="Edit question" title="Edit question" onClick={onEdit}><PencilIcon className="size-3.5" aria-hidden="true" /></button> : null}
  </Message>;
}

function EditedTurn({ text, children }: { text: string; children: ReactNode }) {
  const { text: prose } = splitViewContext(text);
  return <details className="edited-turn">
    <summary><CaretRightIcon className="edited-turn-caret size-3.5" aria-hidden="true" /><span className="edited-turn-label">Edited</span><span className="edited-turn-question">{prose}</span></summary>
    <div className="edited-turn-body">{children}</div>
  </details>;
}

type AnchorProps = { href?: string; children?: ReactNode };

function useEvidenceLinkComponents(sources: ReadonlyMap<string, PiSource>, keyPrefix: string) {
  const drawer = useEvidenceDrawer();
  return useMemo(() => {
    if (!drawer) return undefined;
    const renderAnchor = ({ href, children }: AnchorProps) => {
      const parts = parseEvidenceHref(typeof href === "string" ? href : undefined);
      if (!parts) return <a href={href}>{children}</a>;
      const source = sources.get(parts.ref);
      if (!source || parts.row >= source.rows.length) return <span>{children}</span>;
      const label = typeof children === "string" ? children : parts.ref;
      const figureKey = parts.occurrence === null ? undefined : `${keyPrefix}.${parts.occurrence}`;
      return (
        <button
          type="button"
          className="evidence-figure-link"
          aria-label={`${label} — inspect the source row behind this figure`}
          data-figure-key={figureKey}
          onClick={() => drawer.openEvidence({ source, row: parts.row, columns: parts.columns, figureKey, figure: label })}
        >
          {children}
        </button>
      );
    };
    return { a: renderAnchor };
  }, [drawer, sources, keyPrefix]);
}

function EvidenceBlockMarkdown({ text, anchors, sources, animating, className, keyPrefix }: { text: string; anchors: AnchorSelector[]; sources: ReadonlyMap<string, PiSource>; animating: boolean; className?: string; keyPrefix: string }) {
  const components = useEvidenceLinkComponents(sources, keyPrefix);
  const linked = useMemo(() => {
    const normalized = normalizeAnswerText(text);
    return injectFigureLinks(normalized, findFigureLinks(normalized, anchors, sources));
  }, [text, anchors, sources]);
  return <AnswerMarkdown animating={animating} className={className} components={components}>{linked}</AnswerMarkdown>;
}

export function PiAnswer({ text, carry, prefix, animating = false }: { text: string; carry: VerificationCarry | null; prefix: string; animating?: boolean }) {
  const sources = useMemo(() => new Map((carry?.sources ?? []).map(source => [source.ref, source])), [carry]);
  if (!text && !carry?.submission?.blocks.length) return null;
  if (!carry?.submission?.blocks.length) return <AnswerMarkdown animating={animating} className="answer-verdict">{normalizeAnswerText(text)}</AnswerMarkdown>;
  return <>{carry.submission.blocks.map((block, index) => <div key={index} className="my-3">
    <EvidenceBlockMarkdown text={block.text} anchors={block.anchors} sources={sources} animating={animating} className={index === 0 ? "answer-verdict" : undefined} keyPrefix={`${prefix}b${index}`} />
    {block.anchors.map((anchor, anchorIndex) => {
      const source = sources.get(anchor.ref);
      return source ? <CitationChip key={anchorIndex} index={anchorIndex} chipId={`${prefix}citation-b${index}-a${anchorIndex}`} claim={`${source.label} · row ${anchor.row + 1} · ${anchor.columns.join(", ")}`} detail={citationDetails(source, anchor, prefix)} /> : <span key={anchorIndex} className="text-meta text-orange">Source {anchor.ref} unavailable</span>;
    })}
  </div>)}</>;
}

function InFlightNotice() {
  return (
    <div className="my-4 flex items-center gap-3 rounded-control border border-line bg-inset px-4 py-3 text-meta" aria-label="Analysis still running">
      <div className="flex-1">
        <div className="font-bold text-ink">This analysis is still running</div>
      </div>
      <span className="records-pulse animate-pulse" aria-hidden="true" />
    </div>
  );
}

function PendingRunNotice({ checking, onRefresh }: { checking: boolean; onRefresh: () => void }) {
  return (
    <div className="pending-run-notice" style={{ width: "min(920px, calc(100% - 48px))" }}>
      <span role="status">This answer is still being prepared — it will appear here when it's ready</span>
      <button type="button" className="pending-run-refresh" disabled={checking} onClick={onRefresh}>{checking ? "Checking…" : "Check now"}</button>
    </div>
  );
}

function lastActiveAssistantIndex(messages: ChatMsg[]): number {
  for (let scan = messages.length - 1; scan >= 0; scan -= 1) {
    if (messages[scan].role === "assistant" && !messages[scan].superseded) return scan;
  }
  return -1;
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
      void navigator.clipboard.writeText(normalizeAnswerText(text)).then(() => setCopied(true));
    }}>
      {copied ? <CheckIcon width={14} height={14} aria-hidden="true" /> : <CopyIcon width={14} height={14} aria-hidden="true" />}
    </MessageAction>
  );
}

function FollowUpPills({ suggestions, onFollowUp }: { suggestions: string[]; onFollowUp: (text: string) => void }) {
  if (!suggestions.length) return null;
  return (
    <div className="followup-pills" aria-label="Follow-up suggestions">
      {suggestions.map(suggestion => <button key={suggestion} type="button" className="followup-pill" onClick={() => onFollowUp(suggestion)}><span>{suggestion}</span><ArrowUpRightIcon size={16} aria-hidden="true" /></button>)}
    </div>
  );
}

function SampleComposer({ messages, busy, onFollowUp }: {
  messages: ChatMsg[];
  busy: boolean;
  onFollowUp: (question: string) => void;
}) {
  const answers = messages.filter(message => message.role === "assistant").length;
  return (
    <div className="border-t border-line py-2">
      {busy || !answers ? <p role="status" className="py-3 text-ui text-ink-2">Reading the sample data…</p>
        : answers === 1 ? <FollowUpPills suggestions={["How does Alex compare with Blake?"]} onFollowUp={onFollowUp} />
        : <a href="/ask?replay=sample" className="prompt-setup-action">Replay sample chat</a>}
    </div>
  );
}

export function AssistantTurn({ message, prefix, thread, onFollowUp, onRetry, onEditQuestion, hoistLarge = false, suppressInFlightNotice = false }: { message: Extract<ChatMsg, { role: "assistant" }>; prefix: string; thread?: string; onFollowUp: (text: string) => void; onRetry?: () => void; onEditQuestion?: () => void; hoistLarge?: boolean; suppressInFlightNotice?: boolean }) {
  const saveEvidence = useSaveEvidence();
  const omitted = message.carry?.submission?.omitted ?? [];
  const emptyContent = answerContentEmpty(message.text, message.carry, message.artifacts);
  const figuresInAnswer = /\d/.test(message.text) || message.artifacts.length > 0;
  const contentlessRecovery = emptyContent && !message.inFlight;
  const degraded = !message.failure && (!!message.payloadNoise || omitted.length > 0 || contentlessRecovery);
  const suggestedFollowUps = message.suggestions.length > 0 ? message.suggestions : (message.carry?.submission?.followups ?? []);
  const followUps = contentlessRecovery ? [] : suggestedFollowUps;
  return <Message from="assistant" className="assistant-turn">
    <MessageContent className="gap-0">
      <ReasoningTrace text={message.reasoning ?? ""} streaming={false} durationMs={message.reasoningMs} />
      <ToolChips busy={false} thinking={message.thinking ?? []} tools={message.tools ?? []} durationMs={message.durationMs} turnKey={thread ? `${prefix.replace(/-$/, "")}` : undefined} />
      {message.inFlight && !suppressInFlightNotice && <InFlightNotice />}
      {message.failure && <TurnFailure failure={message.failure} partial={!emptyContent} payloadNoise={!!message.payloadNoise} emptyContent={emptyContent} omitted={omitted} tools={message.tools ?? []} durationMs={message.durationMs} figuresInAnswer={figuresInAnswer} onRetry={onRetry} onEditQuestion={onEditQuestion} />}
      {degraded && !message.stopped ? <TurnIssue text={message.text} artifacts={message.artifacts} payloadNoise={!!message.payloadNoise} emptyContent={emptyContent} omitted={omitted} tools={message.tools ?? []} durationMs={message.durationMs} figuresInAnswer={figuresInAnswer} onRetry={onRetry} onEditQuestion={onEditQuestion} /> : null}
      <StreamingResponse status={message.failure ? "error" : "complete"} showActions={false} announce={false} contentClassName="agent-response-content">
        <PiAnswer text={message.text} carry={message.carry} prefix={prefix} />
      </StreamingResponse>
      {message.stopped && !message.failure ? <StoppedFrame emptyContent={emptyContent} onRetry={onRetry} onEditQuestion={onEditQuestion} /> : null}
      <div className="w-full min-w-0"><StreamArtifacts artifacts={message.artifacts} excludeKinds={hoistLarge ? HOISTED_KINDS : undefined} anchorPrefix={`aa-${prefix}`} shareContext={message.carry?.runId && thread ? { run_id: message.carry.runId, thread } : undefined} /></div>
      <MessageFooter className="min-h-0 w-full min-w-0 items-baseline justify-between gap-3 text-ui">
        <div className="min-w-0 grow">{emptyContent ? null : <AnswerVerification carry={message.carry} artifacts={message.artifacts} prefix={prefix} />}</div>
        <MessageActions>
          {saveEvidence && message.text && !message.stopped && !message.failure && !message.inFlight && <MessageAction label="Save answer to notebook"
            onClick={() => saveEvidence(answerEvidence(message.text, message.carry, message.artifacts.length === 1 ? message.artifacts[0].title : undefined))}>
            <PushPinIcon size={16} aria-hidden="true" />
          </MessageAction>}
          {message.text ? <CopyAnswerAction text={message.text} /> : null}
        </MessageActions>
      </MessageFooter>
      <MessageFooter className="block min-h-0"><FollowUpPills suggestions={followUps} onFollowUp={onFollowUp} /></MessageFooter>
    </MessageContent>
  </Message>;
}

export function LiveTurn({ live, thread, commitIndex, hoistLarge = false }: { live: { thinking: { label: string }[]; reasoning?: string; reasoningMs?: number; tools: ToolState[]; text: string; carry: VerificationCarry | null; artifacts: DimeArtifact[]; startedAt?: number }; thread: string; commitIndex: number; hoistLarge?: boolean }) {
  return (
    <Message from="assistant" className="assistant-turn" aria-label="Dime response">
      <MessageContent className="gap-0">
        <ReasoningTrace text={live.reasoning ?? ""} streaming={!live.text} durationMs={live.reasoningMs} />
        <ToolChips busy thinking={live.thinking} tools={live.tools} startedAt={live.startedAt} turnKey={`${thread}-${commitIndex}`} />
        <StreamingResponse status="streaming" showActions={false} announce={false} contentClassName="agent-response-content">
          <StreamingText streaming><PiAnswer text={live.text} carry={live.carry} prefix={`${thread}-${commitIndex}-`} animating /></StreamingText>
        </StreamingResponse>
        <div className="w-full min-w-0"><StreamArtifacts artifacts={live.artifacts} excludeKinds={hoistLarge ? HOISTED_KINDS : undefined} anchorPrefix={`aa-${thread}-live-`} shareContext={live.carry?.runId ? { run_id: live.carry.runId, thread } : undefined} /></div>
      </MessageContent>
    </Message>
  );
}

function focusArtifactAnchor(anchorId: string): boolean {
  const target = document.querySelector(`[data-artifact-anchor="${anchorId}"]`);
  if (!(target instanceof HTMLElement)) return false;
  target.focus({ preventScroll: true });
  return document.activeElement === target;
}

function scrollToArtifactAnchor(anchorId: string): boolean {
  const target = document.querySelector(`[data-artifact-anchor="${anchorId}"]`);
  if (!(target instanceof HTMLElement)) return false;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const scroller = target.closest(".conversation");
  if (scroller instanceof HTMLElement) {
    const top = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 8;
    scroller.scrollTo({ top: Math.max(0, top), behavior: reduced ? "auto" : "smooth" });
  } else {
    target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  }
  target.classList.remove("anchor-flash");
  void target.offsetWidth;
  target.classList.add("anchor-flash");
  window.setTimeout(() => target.classList.remove("anchor-flash"), 1600);
  return true;
}

type ReadingTextKey = { tag: string; text: string; occurrence: number };
type ReadingOrigin = { element: HTMLElement | null; viewportOffset: number; childIndex: number; offset: number; artifactKey: string | null; anchorOrdinal: number | null; textKey: ReadingTextKey | null };

const READABLE_SELECTOR = "p, h1, h2, h3, h4, li, td, [data-artifact-anchor]";

function captureReadingPosition(): Omit<ReadingOrigin, "artifactKey"> | null {
  const scroller = document.querySelector(".conversation");
  if (!(scroller instanceof HTMLElement)) return null;
  const scrollerRect = scroller.getBoundingClientRect();
  let element: HTMLElement | null = null;
  let viewportOffset = 0;
  for (const candidate of Array.from(scroller.querySelectorAll(READABLE_SELECTOR))) {
    if (!(candidate instanceof HTMLElement)) continue;
    const rect = candidate.getBoundingClientRect();
    if (rect.height === 0) continue;
    if (rect.bottom > scrollerRect.top + 22 && rect.top < scrollerRect.bottom) {
      element = candidate;
      viewportOffset = rect.top - scrollerRect.top;
      break;
    }
  }
  let anchorOrdinal: number | null = null;
  let textKey: ReadingTextKey | null = null;
  if (element) {
    const anchor = element.hasAttribute("data-artifact-anchor") ? element : element.closest("[data-artifact-anchor]");
    if (anchor) {
      const anchors = Array.from(scroller.querySelectorAll("[data-artifact-anchor]"));
      const ordinal = anchors.indexOf(anchor);
      if (ordinal >= 0) anchorOrdinal = ordinal;
    }
    if (!element.hasAttribute("data-artifact-anchor")) {
      const text = (element.textContent ?? "").trim().slice(0, 160);
      if (text) {
        const same = Array.from(scroller.querySelectorAll(element.tagName.toLowerCase())).filter(node => node instanceof HTMLElement && (node.textContent ?? "").trim().slice(0, 160) === text);
        const occurrence = same.indexOf(element);
        if (occurrence >= 0) textKey = { tag: element.tagName.toLowerCase(), text, occurrence };
      }
    }
  }
  const children = Array.from(scroller.children);
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index];
    if (!(child instanceof HTMLElement)) continue;
    const rect = child.getBoundingClientRect();
    if (rect.bottom > scrollerRect.top + 22 && rect.height > 0) {
      const childTop = rect.top - scrollerRect.top + scroller.scrollTop;
      return { element, viewportOffset, childIndex: index, offset: scroller.scrollTop - childTop, anchorOrdinal, textKey };
    }
  }
  return element ? { element, viewportOffset, childIndex: -1, offset: 0, anchorOrdinal, textKey } : null;
}

function refindReadingElement(origin: ReadingOrigin, scroller: HTMLElement): HTMLElement | null {
  if (origin.element?.isConnected) return origin.element;
  if (origin.textKey) {
    const same = Array.from(scroller.querySelectorAll(origin.textKey.tag)).filter(node => node instanceof HTMLElement && (node.textContent ?? "").trim().slice(0, 160) === origin.textKey?.text);
    const match = same[origin.textKey.occurrence];
    if (match instanceof HTMLElement) return match;
  }
  if (origin.anchorOrdinal !== null) {
    const anchor = scroller.querySelectorAll("[data-artifact-anchor]")[origin.anchorOrdinal];
    if (anchor instanceof HTMLElement) return anchor;
  }
  return null;
}

function restoreReadingPosition(origin: ReadingOrigin): () => void {
  const noop = () => {};
  const scroller = document.querySelector(".conversation");
  if (!(scroller instanceof HTMLElement)) return noop;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let target: number | null = null;
  const element = refindReadingElement(origin, scroller);
  if (element) {
    const currentOffset = element.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    target = scroller.scrollTop + (currentOffset - origin.viewportOffset);
  } else if (origin.childIndex >= 0) {
    const child = scroller.children[origin.childIndex];
    if (child instanceof HTMLElement) {
      const childTop = child.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      target = childTop + origin.offset;
    }
  }
  const timers: number[] = [];
  if (target !== null) {
    scroller.scrollTo({ top: Math.max(0, target), behavior: reduced ? "auto" : "smooth" });
    const correct = () => {
      const settled = refindReadingElement(origin, scroller);
      if (!settled) return;
      const current = settled.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      const delta = current - origin.viewportOffset;
      if (Math.abs(delta) > 1) scroller.scrollTo({ top: Math.max(0, scroller.scrollTop + delta), behavior: "auto" });
    };
    for (const ms of [420, 840, 1260]) timers.push(window.setTimeout(correct, ms));
  }
  return () => timers.forEach(timer => window.clearTimeout(timer));
}

function revealInRail(item: HTMLElement) {
  const rail = item.closest(".artifact-rail");
  if (!(rail instanceof HTMLElement)) return;
  const itemRect = item.getBoundingClientRect();
  const railRect = rail.getBoundingClientRect();
  const margin = 6;
  let delta = 0;
  if (itemRect.top < railRect.top + margin) delta = itemRect.top - railRect.top - margin;
  else if (itemRect.bottom > railRect.bottom - margin) delta = itemRect.bottom - railRect.bottom + margin;
  if (delta === 0) return;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  rail.scrollTo({ top: rail.scrollTop + delta, behavior: reduced ? "auto" : "smooth" });
}

function focusNavigationInitiator(artifactKey: string | null) {
  if (artifactKey) {
    const item = Array.from(document.querySelectorAll(".artifact-rail [data-rail-item]")).find(el => el.getAttribute("data-rail-item") === artifactKey);
    if (item instanceof HTMLElement) {
      revealInRail(item);
      item.focus({ preventScroll: true });
      return;
    }
  }
  const strip = document.querySelector(".rail-strip-open");
  if (strip instanceof HTMLElement) strip.focus({ preventScroll: true });
}

function useArtifactNavigation(overlayOpen: boolean, setOverlayOpen: (next: boolean) => void, entries: RailEntry[]) {
  const pendingNavFocusRef = useRef<string | null>(null);
  const cancelCorrectionsRef = useRef<(() => void) | null>(null);
  const [readingOrigin, setReadingOrigin] = useState<ReadingOrigin | null>(null);
  const navigateToArtifact = (anchorId: string) => {
    cancelCorrectionsRef.current?.();
    cancelCorrectionsRef.current = null;
    const captured = readingOrigin ? null : captureReadingPosition();
    if (!scrollToArtifactAnchor(anchorId)) return;
    if (captured) { const entry = entries.find(item => item.anchorId === anchorId); setReadingOrigin({ ...captured, artifactKey: entry ? artifactDedupeKey(entry.artifact) : null }); }
    if (overlayOpen) {
      pendingNavFocusRef.current = anchorId;
      setOverlayOpen(false);
    } else {
      focusArtifactAnchor(anchorId);
    }
  };
  const onOverlayCloseAutoFocus = (event: Event) => {
    const anchorId = pendingNavFocusRef.current;
    pendingNavFocusRef.current = null;
    if (anchorId && focusArtifactAnchor(anchorId)) event.preventDefault();
  };
  const returnToReading = () => {
    if (!readingOrigin) return;
    cancelCorrectionsRef.current?.();
    cancelCorrectionsRef.current = restoreReadingPosition(readingOrigin);
    focusNavigationInitiator(readingOrigin.artifactKey);
    setReadingOrigin(null);
  };
  const cancelCorrections = () => {
    cancelCorrectionsRef.current?.();
    cancelCorrectionsRef.current = null;
  };
  const clearReadingOrigin = () => {
    cancelCorrections();
    setReadingOrigin(null);
  };
  useEffect(() => {
    const cancelOnInput = (event: Event) => {
      if (event.target instanceof HTMLElement && event.target.closest(".conversation")) cancelCorrections();
    };
    window.addEventListener("wheel", cancelOnInput, { passive: true, capture: true });
    window.addEventListener("touchmove", cancelOnInput, { passive: true, capture: true });
    window.addEventListener("keydown", cancelOnInput, { capture: true });
    return () => {
      window.removeEventListener("wheel", cancelOnInput, { capture: true });
      window.removeEventListener("touchmove", cancelOnInput, { capture: true });
      window.removeEventListener("keydown", cancelOnInput, { capture: true });
      cancelCorrectionsRef.current?.();
      cancelCorrectionsRef.current = null;
    };
  }, []);
  return { navigateToArtifact, onOverlayCloseAutoFocus, readingOrigin, returnToReading, clearReadingOrigin, cancelCorrections };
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
    });
  });
  return entries;
}

function RailStrip({ entries, narrow, onOpen }: { entries: RailEntry[]; narrow: boolean; onOpen: () => void }) {
  const artifactLabel = entries.length === 1 ? "artifact" : "artifacts";
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!narrow) { setSlot(null); return; }
    setSlot(document.querySelector<HTMLElement>(".artifact-header-slot"));
  }, [narrow]);
  const trigger = (
    <DialogTrigger asChild>
      <button type="button" className={`rail-strip-open${narrow ? " rail-strip-header-open" : ""}`} aria-label={`Show artifacts panel (${entries.length} ${artifactLabel})`} title="Show artifacts panel" onClick={onOpen}>
        <SidebarSimpleIcon mirrored width={narrow ? 16 : 14} height={narrow ? 16 : 14} aria-hidden="true" />
        <span className="rail-strip-count tabular-nums">{entries.length}</span>
      </button>
    </DialogTrigger>
  );
  if (narrow) return slot ? createPortal(trigger, slot) : null;
  return <div className="rail-strip" role="navigation" aria-label="Artifacts in this thread">{trigger}</div>;
}

function ReturnControls({ citationReturn, readingOrigin, following, onReturnToReading, onJumpToLatest }: { citationReturn: string | null; readingOrigin: boolean; following: boolean; onReturnToReading: () => void; onJumpToLatest: () => void }) {
  if (citationReturn) return <div className="flex justify-center pb-2"><CitationReturnButton chipId={citationReturn} /></div>;
  if (!readingOrigin && following) return null;
  return <div className="flex flex-wrap justify-center gap-2 pb-2">
    {readingOrigin ? <button type="button" className="jump-latest reading-return" style={{ margin: 0 }} onClick={onReturnToReading}><ArrowUpIcon aria-hidden="true" className="size-3.5" />Back to reading</button> : null}
    {!following ? <button type="button" className="jump-latest" style={{ margin: 0 }} onClick={onJumpToLatest}><ArrowDownIcon aria-hidden="true" className="size-3.5" />Jump to latest</button> : null}
  </div>;
}

function RailOverlay({ entries, liveWorking, onClose, onNavigate, onCloseAutoFocus }: { entries: RailEntry[]; liveWorking: boolean; onClose: () => void; onNavigate: (anchorId: string) => void; onCloseAutoFocus: (event: Event) => void }) {
  return (
    <DialogContent className="rail-drawer" aria-label="Artifacts in this thread" onCloseAutoFocus={onCloseAutoFocus}>
      <DialogTitle className="sr-only">Artifacts in this thread</DialogTitle>
      <DialogDescription className="sr-only">Cards, charts and tables produced in this conversation. Select one to jump to it in the thread.</DialogDescription>
      <ArtifactRail entries={entries} mode="overlay" liveWorking={liveWorking} onClose={onClose} onNavigate={onNavigate} />
    </DialogContent>
  );
}

type ChatViewProps = {
  thread: string;
  replay: string | null;
  skipHistory?: boolean;
  onRunDone: (question: string) => void;
  onRunStart?: (question: string) => void;
  workflowRequest?: { thread: string; text: string } | null;
  onWorkflowConsumed?: () => void;
  projectIndex?: ProjectIndex;
  renderStart?: (composer: ReactNode) => ReactNode;
  besideTool?: { onClose: () => void; onExpand: () => void };
  selection?: import("@/lib/view-context").ViewContext;
};

function useConversation({ thread, replay, skipHistory, onRunDone, onRunStart, workflowRequest, onWorkflowConsumed }: ChatViewProps) {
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
    chat.submit(replayPrompts[replay]);
  }, [replay, chat.historyLoading, chat.submit]);
  return { chat, changeDraft, workflowDraft, setWorkflowDraft };
}

export function ChatView(props: ChatViewProps) {
  const { thread, replay, onWorkflowConsumed, projectIndex, renderStart, besideTool, selection } = props;
  const { chat, changeDraft, workflowDraft, setWorkflowDraft } = useConversation(props);
  const busy = !!chat.live;
  const [attachments, setAttachmentsState] = useState<ComposerAttachment[]>(() => replay ? [] : loadChatContinuity(thread)?.attachments ?? []);
  const setAttachments = (next: ComposerAttachment[]) => {
    setAttachmentsState(next);
    if (!replay) patchChatContinuity(thread, { attachments: next });
  };
  const handoff = useAskHandoff({ thread, replay, workflowDraft, setWorkflowDraft, onWorkflowConsumed, draft: chat.draft, setDraft: chat.setDraft, inputRef: chat.inputRef });
  const [selectionMuted, setSelectionMuted] = useState(() => !replay && loadChatContinuity(thread)?.selectionMuted === true);
  const muteSelection = (muted: boolean) => {
    setSelectionMuted(muted);
    if (!replay) patchChatContinuity(thread, { selectionMuted: muted });
  };
  const suggestion = selectionMuted ? undefined : selection;
  const baseContext = workflowDraft?.context ?? handoff.context ?? (chat.editing ? chat.editing.context : suggestion) ?? undefined;
  const submitWithContext = (text?: string) => {
    const q = (text ?? chat.draft).trim();
    if (!q) return;
    clearReadingOrigin();
    const accepted = chat.submit(text, mergeAttachments(baseContext, attachments), { seed: handoff.captureSeed() });
    if (!accepted) return;
    handoff.clear();
    setAttachments([]);
  };
  const pendingContext = baseContext ?? null;
  const composerProtected = chat.draft.trim().length > 0 || attachments.length > 0 || !!pendingContext;
  const visibleStarters = composerProtected ? [] : menuPrompts;
  const insertDraft = (text: string, caret = text.length) => {
    flushSync(() => changeDraft(text));
    const input = chat.inputRef.current;
    input?.focus();
    input?.setSelectionRange(caret, caret);
  };
  const insertFollowUp = (text: string) => {
    const input = chat.inputRef.current;
    const current = chat.draft;
    const start = input && input.selectionStart <= current.length ? input.selectionStart : current.length;
    const end = input && input.selectionEnd <= current.length ? input.selectionEnd : start;
    const { next, caret } = caretInsertion(current, start, end, text);
    insertDraft(next, caret);
  };
  const cancelQueued = () => {
    const item = chat.cancelPending();
    if (!item) return;
    if (chat.draft.trim() || attachments.length > 0 || pendingContext) return;
    chat.setDraft(item.text);
    const pieces = queuedRestorePieces(item);
    if (pieces.attachments.length) setAttachments(pieces.attachments);
    if (pieces.stagedContext) handoff.restore(pieces.stagedContext, item.seed ?? null, item.text);
  };
  const { startEdit } = useEditPark({ thread, editing: chat.editing, draft: chat.draft, inputRef: chat.inputRef, scrollRef: chat.scrollRef, historyLoading: chat.historyLoading, editEndReason: chat.editEndReason, beginEdit: chat.beginEdit, setDraft: chat.setDraft, attachments, setAttachments, handoff });
  const citationReturn = useCitationReturn();
  const guided = replay === "sample";
  const composer = guided ? (
    <SampleComposer messages={chat.messages} busy={busy} onFollowUp={question => chat.submit(question)} />
  ) : <div className="composer-stack">
    {chat.editing && <div className="composer-edit"><span>Editing question</span><button type="button" onClick={chat.cancelEdit}>Cancel</button></div>}
    {pendingContext && <ComposerContextChip context={pendingContext}
      onRemove={chat.editing || workflowDraft?.context ? undefined : () => {
        if (selection) muteSelection(true);
        if (handoff.context) handoff.dismiss(chat.draft);
        else chat.inputRef.current?.focus({ preventScroll: true });
      }} />}
    {selectionMuted && selection && !pendingContext && !chat.editing &&
      <div className="composer-context">
        <button type="button" className="min-h-8 text-ink-2 hover:text-ink hover:underline any-pointer-coarse:min-h-11"
          onClick={() => { muteSelection(false); chat.inputRef.current?.focus(); }}>
          Attach current selection
        </button>
      </div>}
    <PromptBar compactSetup={!!projectIndex?.current || !!renderStart || !!besideTool} sourcePicker={!replay && projectIndex?.current && !pendingContext && !chat.editing ?
      <SourcePicker index={projectIndex} onPick={context => {
        handoff.restore(context, null, chat.draft);
        chat.inputRef.current?.focus();
      }} /> : null} replay={!!replay} value={chat.draft} onChange={changeDraft} onSend={submitWithContext} onStop={chat.stop} busy={busy || chat.historyLoading} streaming={busy} models={chat.modelOptions} model={chat.model} onModelChange={chat.setModel} modelError={chat.modelsError} onRetry={chat.retryModels} providers={chat.providers} modelsLoading={chat.modelsLoading} starters={visibleStarters} queueFull={!!chat.pending} attachments={attachments} onAttachmentsChange={setAttachments} inputRef={chat.inputRef} />
  </div>;
  const empty = chat.messages.length === 0 && !chat.live && !chat.pendingServerRun && !chat.pending;
  const modelMissing = !chat.modelsLoading && chat.model !== AUTO_MODEL_ID && !chat.modelOptions.some(item => item.available !== false);
  const promptsBlocked = !replay && (chat.modelsError || modelMissing);
  const wide = useWideLayout() && !besideTool;
  const narrow = useNarrowLayout() || !!besideTool;
  const entries = collectRailEntries(chat.messages, chat.live, thread);
  useContinuityScrollRestore(thread, replay, chat);
  useContinuityCaret(thread, replay, chat.historyLoading, chat.live, chat.inputRef, chat.editing);
  const composerDockRef = useComposerGrowthCompensation(chat.scrollRef, chat.followingRef);
  const [railDismissedAt, setRailDismissedAt] = useState(0);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [railNavOpen, setRailNavOpen] = useState(false);
  const railDismissed = railDismissedAt >= entries.length && entries.length > 0;
  const hasArtifacts = entries.length > 0;
  const hasHoistedArtifacts = entries.some(entry => !entry.inlineOnly);
  const panelOpen = wide && hasArtifacts && !railDismissed && (hasHoistedArtifacts || railNavOpen);
  const hoistLarge = panelOpen;
  const liveWorking = !!chat.live && !chat.live.done;
  const stripVisible = hasArtifacts && !panelOpen;
  useEffect(() => {
    if (!wide) { if (railNavOpen) setRailNavOpen(false); return; }
    if (overlayOpen) setOverlayOpen(false);
  }, [wide, overlayOpen, railNavOpen]);
  const stripFocusPendingRef = useRef(false);
  const closeRails = (focusStrip = false) => {
    if (focusStrip) stripFocusPendingRef.current = true;
    setRailDismissedAt(entries.length);
    setRailNavOpen(false);
    setOverlayOpen(false);
  };
  useEffect(() => {
    if (!panelOpen && !overlayOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !(event.target instanceof HTMLElement && ["INPUT", "TEXTAREA"].includes(event.target.tagName))) closeRails(true);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [panelOpen, overlayOpen, entries.length]);
  useEffect(() => {
    if (!stripVisible || !stripFocusPendingRef.current) return;
    stripFocusPendingRef.current = false;
    const strip = document.querySelector<HTMLElement>(".rail-strip-open");
    if (strip instanceof HTMLElement) strip.focus({ preventScroll: true });
  }, [stripVisible]);
  const { navigateToArtifact, onOverlayCloseAutoFocus, readingOrigin, returnToReading, clearReadingOrigin, cancelCorrections } = useArtifactNavigation(overlayOpen, setOverlayOpen, entries);
  const openRail = () => {
    if (wide) {
      setRailDismissedAt(0);
      setRailNavOpen(true);
    } else setOverlayOpen(true);
  };
  const pendingServerVisible = !!chat.pendingServerRun && !chat.live;
  const pendingQuestionMissing = pendingServerVisible && !chat.messages.some(message => message.role === "user" && message.text === chat.pendingServerRun?.question);
  const lastAssistantIndex = lastActiveAssistantIndex(chat.messages);
  const conversationRows: ReactNode[] = [];
  for (let index = 0; index < chat.messages.length; index += 1) {
    const message = chat.messages[index];
    if (message.role === "assistant" && message.superseded) continue;
    if (message.role === "assistant") {
      let userIndex = -1;
      for (let back = index - 1; back >= 0; back -= 1) {
        if (chat.messages[back].role === "user") { userIndex = chat.messages[back].superseded ? -1 : back; break; }
      }
      const canEdit = !guided && userIndex >= 0 && !busy && !chat.historyLoading;
      conversationRows.push(<AssistantTurn key={index} message={message} prefix={`${thread}-${index}-`} thread={thread} onFollowUp={insertFollowUp} onRetry={index === lastAssistantIndex && !busy && !chat.historyLoading ? () => chat.retry(index) : undefined} onEditQuestion={canEdit ? () => startEdit(userIndex) : undefined} hoistLarge={hoistLarge} suppressInFlightNotice={pendingServerVisible} />);
      continue;
    }
    if (!message.superseded) {
      conversationRows.push(<UserTurn key={index} text={message.text} onEdit={guided || busy || chat.historyLoading ? undefined : () => startEdit(index)} />);
      continue;
    }
    const replaced: ReactNode[] = [<UserTurn key={`${index}-user`} text={message.text} />];
    let end = index + 1;
    while (end < chat.messages.length && chat.messages[end].role !== "user") {
      const assistant = chat.messages[end];
      if (assistant.role === "assistant") replaced.push(<AssistantTurn key={end} message={assistant} prefix={`${thread}-${end}-`} thread={thread} onFollowUp={insertFollowUp} hoistLarge={hoistLarge} suppressInFlightNotice={pendingServerVisible} />);
      end += 1;
    }
    conversationRows.push(<EditedTurn key={index} text={message.text}>{replaced}</EditedTurn>);
    index = end - 1;
  }
  const content = <EvidenceDrawerHost><div className="chat-view">
    {replay && <div className="bg-inset px-6 py-2 text-center text-meta text-ink-2">{guided ? "Guided example · fictional players and statistics" : "Development replay · illustrative data, not live analysis"}</div>}
    {pendingServerVisible && <PendingRunNotice checking={chat.pendingRunChecking} onRefresh={chat.refreshPendingRun} />}
    {empty ? besideTool ? <ToolAgentStart composer={composer} context={pendingContext ?? undefined} onSuggest={chat.draft || chat.editing || chat.historyLoading ? undefined : insertDraft} />
      : renderStart ? renderStart(composer) : <ChatEmptyState composer={composer} promptsBlocked={promptsBlocked} historyLoading={chat.historyLoading} historyError={chat.historyError} draftInProgress={composerProtected} onStarter={insertDraft} /> : <>
      <h1 className="sr-only">{splitViewContext(chat.messages.find(m => m.role === "user" && !m.superseded)?.text ?? "").text.slice(0, 80) || "Conversation"}</h1>
      <div className="chat-split">
        <div className="chat-main">
          <div className="conversation-shell">
            <div className="conversation" ref={chat.scrollRef} role="log" aria-live="polite" aria-busy={busy} aria-label="Conversation" onScroll={chat.onConversationScroll} >
              {conversationRows}
              {pendingQuestionMissing && chat.pendingServerRun && <UserTurn text={chat.pendingServerRun.question} />}
              {chat.live && <LiveTurn live={chat.live} thread={thread} commitIndex={chat.messages.length} hoistLarge={hoistLarge} />}
              {chat.pending && <QueuedTurnRow onCancel={cancelQueued} paused={!!chat.pending.paused} onSendNow={chat.sendPendingNow} sendNowDisabled={!chat.canSubmit}><UserTurn text={queuedWireText({ ...chat.pending, text: chat.pending.text.trim() })} /></QueuedTurnRow>}
            </div>
          </div>
          <div className="composer-dock" ref={composerDockRef}>
            <ReturnControls citationReturn={citationReturn} readingOrigin={!!readingOrigin} following={chat.following} onReturnToReading={returnToReading} onJumpToLatest={() => { cancelCorrections(); chat.jumpToLatest(); }} />
            {composer}
          </div>
        </div>
        <Dialog open={overlayOpen} onOpenChange={(next) => { if (!next) setOverlayOpen(false); else if (!wide) setOverlayOpen(true); }}>
          {stripVisible && <RailStrip entries={entries} narrow={narrow} onOpen={openRail} />}
          <RailOverlay entries={entries} liveWorking={liveWorking} onClose={() => setOverlayOpen(false)} onNavigate={navigateToArtifact} onCloseAutoFocus={onOverlayCloseAutoFocus} />
        </Dialog>
        {panelOpen && (
          <aside className="artifact-rail" aria-label="Artifacts in this thread">
            <ArtifactRail entries={entries} mode="panel" liveWorking={liveWorking} onClose={closeRails} onNavigate={navigateToArtifact} />
          </aside>
        )}
      </div>
    </>}
  </div></EvidenceDrawerHost>;
  if (!besideTool) return content;
  const expand = () => {
    if (!replay && !chat.editing && suggestion && pendingContext === suggestion) {
      patchChatContinuity(thread, { stagedContext: { context: suggestion, seed: null } });
    }
    besideTool.onExpand();
  };
  return <ToolAgent onClose={besideTool.onClose} onExpand={expand}>{content}</ToolAgent>;
}
