import { parseFollowUps } from "../evidence";
import { postChatStream, type ChatRequest } from "../api";
import { failureKindFromMessage } from "./labels";
import { asResolvedArtifacts, deriveArtifacts } from "./artifacts";
import {
  failureCopy,
  publishableArgumentLines,
  thinkingLabelFor,
  toolLabelFor,
} from "./labels";
import { parseCarry } from "./provenance";
import {
  asNumber,
  asRecord,
  asString,
  type DimeStreamCallbacks,
  type DimeStreamEvent,
  type FailureEvent,
  type StreamSnapshot,
  type ToolActivityEvent,
  type ToolActivityStatus,
} from "./types";

function emptySnapshot(): StreamSnapshot {
  return {
    text: "",
    thinking: [],
    reasoning: "",
    tools: [],
    artifacts: [],
    suggestions: [],
    carry: null,
    failed: null,
    done: false,
  };
}

const MAX_THINKING_ROWS = 12;
const MAX_TOOLS = 24;
const MAX_REASONING_CHARS = 60000;

type EventReducer = (d: Record<string, unknown>) => DimeStreamEvent[];

const EVENT_REDUCERS: Record<string, EventReducer> = {
  token: (d) => {
    const text = asString(d.text);
    return text ? [{ type: "text_delta", text }] : [];
  },
  reasoning: (d) => {
    const text = asString(d.text);
    return text ? [{ type: "reasoning_delta", text }] : [];
  },
  status: (d) => {
    const label = asString(d.text);
    return label ? [{ type: "thinking", label }] : [];
  },
  thought_stream: (d) => [{ type: "thinking", label: thinkingLabelFor(d.node) }],
  node_update: (d) =>
    d.status === "running" ? [{ type: "thinking", label: thinkingLabelFor(d.node) }] : [],
  tool_call: (d) => {
    if (d.internal === true) return [];
    const name = asString(d.name) || "tool";
    return [
      {
        type: "tool_activity",
        id: asString(d.event_id) || null,
        name,
        label: toolLabelFor(name, "running"),
        status: "running",
        args: publishableArgumentLines(d.data),
      },
    ];
  },
  tool_result: (d) => {
    if (d.internal === true) return [];
    const name = asString(d.name) || "tool";
    const status: ToolActivityStatus = d.status === "fail" ? "fail" : "ok";
    return [
      {
        type: "tool_activity",
        id: asString(d.event_id) || null,
        name,
        label: toolLabelFor(name, status),
        status,
        rows: asNumber(d.rows),
        ms: asNumber(d.ms),
        error: status === "fail" ? asString(d.error) || "Tool failed" : undefined,
        guard: asString(d.guard) || undefined,
      },
    ];
  },
  custom_data: (d) => {
    const raw = Array.isArray(d.artifacts) ? d.artifacts : [];
    for (const entry of raw) {
      if (typeof entry !== "object" || entry === null) continue;
      const grant = entry as Record<string, unknown>;
      if (grant.kind === "object_grant" && typeof grant.object_id === "string" && typeof grant.owner_token === "string") {
        try {
          window.localStorage.setItem(`dime_object_token:${grant.object_id}`, grant.owner_token);
        } catch {}
      }
    }
    const visible = raw.filter((entry) => !(typeof entry === "object" && entry !== null && (entry as Record<string, unknown>).kind === "object_grant"));
    const derived = deriveArtifacts(d.tables);
    const resolved = asResolvedArtifacts(visible);
    return [...derived, ...resolved].map((artifact) => ({
      type: "artifact",
      artifact,
    }));
  },
  final_answer: (d) => {
    const submission = asRecord(asRecord(d.carry).submission);
    return [{ type: "final", text: asString(d.text), carry: parseCarry(d.carry),
      ...(Array.isArray(submission.artifacts) ? { artifacts: asResolvedArtifacts(submission.artifacts) } : {}),
    }];
  },
  failure: (d) => {
    const kind = asString(d.kind) || "execution_failure";
    return [
      {
        type: "failure",
        kind,
        message: asString(d.message) || failureCopy(kind).body,
      },
    ];
  },
  error: (d) => {
    const message = asString(d.message);
    const kind = /rate limit/i.test(message) ? "rate_limited" : "execution_failure";
    return [{ type: "failure", kind, message: message || failureCopy(kind).body }];
  },
};

export function reduceBackendEvent(type: string, data: unknown): DimeStreamEvent[] {
  const reducer = EVENT_REDUCERS[type];
  return reducer ? reducer(asRecord(data)) : [];
}

type FailureAuthority = "typed" | "fallback";

function failureAuthorityFor(type: string): FailureAuthority | null {
  if (type === "failure") return "typed";
  if (type === "error") return "fallback";
  return null;
}

const BLOCKS_MARKER = /\{\s*\\?["']blocks\\?["']\s*\\?:/;
const TEXT_BLOCK_MARKER = /\[\s*\[?\s*\\?["']?\s*\{\s*\\?["']text\\?["']\s*\\?:/;
const ARRAY_STRING_MARKER = /\[\s*\\?["']/;
const ARTIFACT_KIND_MARKER = /\{\s*\\?["']kind\\?["']\s*\\?:/i;
const SUBMISSION_NOISE_PATTERNS = [
  /\b(?:tools\.)?submit_answer\b/i,
  /\b(?:submission|answer|artifact|chart)\s+payload\b/i,
  /\bsubmitted\s+answer\b/i,
  /\bsubmit\s+(?:the\s+)?answer\b/i,
  /\banswer\s*\([^)]*submission[^)]*\)/i,
  /\bready\s+for\s+submission\b/i,
  /`[\w-]+`\s+artifact(?:\s*\(json\))?/i,
  /\bartifact\s*:\s*[\w-]+\b/i,
];
const MARKER_SKELETONS = ['[[{"text":', '[{"text":', '["{"text":', '{"blocks":', '{"kind":', '["'];
const MARKER_SCAN_WINDOW = 24;

function compactFragment(raw: string): string {
  return raw.replace(/\\(["'])/g, "$1").replace(/\\$/, "").replace(/'/g, '"').replace(/\s+/g, "").toLowerCase();
}

function markerPrefixStart(raw: string): number {
  const windowStart = Math.max(0, raw.length - MARKER_SCAN_WINDOW);
  for (let i = windowStart; i < raw.length; i++) {
    if (raw[i] !== "[" && raw[i] !== "{") continue;
    const candidate = compactFragment(raw.slice(i));
    if (candidate.length > 0 && MARKER_SKELETONS.some(skeleton => skeleton.startsWith(candidate))) {
      return raw[i] === "{" && i > 0 && (raw[i - 1] === "\"" || raw[i - 1] === "'") ? i - 1 : i;
    }
  }
  return -1;
}

function submissionNoiseStart(raw: string): number {
  const indexes = SUBMISSION_NOISE_PATTERNS
    .map(pattern => pattern.exec(raw)?.index ?? -1)
    .filter(index => index !== -1);
  if (!indexes.length) return -1;
  return raw.slice(0, Math.min(...indexes)).lastIndexOf("\n") + 1;
}

function payloadStartWithWrapper(raw: string, index: number): number {
  const prefixStart = Math.max(0, index - 160);
  const fence = /```[^\n]*\s*$/.exec(raw.slice(prefixStart, index));
  if (fence) return prefixStart + fence.index;
  return index > 0 && (raw[index - 1] === "\"" || raw[index - 1] === "'") ? index - 1 : index;
}

function streamPayloadStart(raw: string): number {
  const noise = submissionNoiseStart(raw);
  const structural = [
    BLOCKS_MARKER.exec(raw)?.index ?? -1,
    TEXT_BLOCK_MARKER.exec(raw)?.index ?? -1,
    ARTIFACT_KIND_MARKER.exec(raw)?.index ?? -1,
    ARRAY_STRING_MARKER.exec(raw)?.index ?? -1,
  ]
    .filter(index => index !== -1)
    .map(index => payloadStartWithWrapper(raw, index));
  const starts = [noise, ...structural].filter(index => index !== -1);
  return starts.length ? Math.min(...starts) : -1;
}

export function visibleStreamText(raw: string): string {
  const marker = streamPayloadStart(raw);
  if (marker !== -1) return raw.slice(0, marker);
  const holdback = markerPrefixStart(raw);
  return holdback === -1 ? raw : raw.slice(0, holdback);
}

const REASONING_FLUSH_CHARS = 32;

export function coalesceReasoningStream(raw: string): string {
  let boundary = -1;
  for (let i = raw.length - 1; i >= 0; i -= 1) {
    const ch = raw[i];
    if (ch === " " || ch === "\t" || ch === "\n") {
      boundary = i;
      break;
    }
  }
  if (boundary !== -1) {
    const tail = raw.length - boundary - 1;
    if (tail < REASONING_FLUSH_CHARS) return raw.slice(0, boundary + 1);
  }
  return raw;
}

export class DimeStream {
  private snap = emptySnapshot();
  private seq = 0;
  private hasTypedFailure = false;
  private rawText = "";
  private rawReasoning = "";
  private sawFinal = false;
  private reasoningFirstAt: number | null = null;
  private reasoningLastAt: number | null = null;

  snapshot(): StreamSnapshot {
    return {
      ...this.snap,
      thinking: [...this.snap.thinking],
      tools: this.snap.tools.map((t) => ({ ...t })),
      artifacts: [...this.snap.artifacts],
      suggestions: [...this.snap.suggestions],
      carry: this.snap.carry ? { ...this.snap.carry } : null,
      failed: this.snap.failed ? { ...this.snap.failed } : null,
    };
  }

  handle(type: string, data: unknown): void {
    const authority = failureAuthorityFor(type);
    for (const event of reduceBackendEvent(type, data)) {
      this.apply(event, authority);
    }
    if (type === "suggestions") {
      this.snap.suggestions = parseFollowUps(asRecord(data).items);
    }
  }

  finish(): void {
    if (!this.sawFinal) this.snap.text = visibleStreamText(this.rawText);
    this.snap.reasoning = this.rawReasoning;
    this.snap.done = true;
  }

  fail(kind: string, message: string): void {
    this.recordFailure({ type: "failure", kind, message }, "fallback");
  }

  private recordFailure(
    event: FailureEvent,
    authority: FailureAuthority | null,
  ): void {
    if (authority === "typed") {
      this.hasTypedFailure = true;
    } else if (this.hasTypedFailure) {
      return;
    }
    if (event.kind === "cancelled") {
      this.snap.halted = true;
      this.snap.failed = null;
      return;
    }
    this.snap.failed = { kind: event.kind, message: event.message };
  }

  private applyToolActivity(event: ToolActivityEvent): void {
    const tools = this.snap.tools;
    let idx = event.id !== null ? tools.findIndex((t) => t.key === event.id) : -1;
    if (idx < 0 && event.id === null && event.status !== "running") {
      for (let i = tools.length - 1; i >= 0; i -= 1) {
        if (tools[i].status === "running" && tools[i].name === event.name) {
          idx = i;
          break;
        }
      }
    }
    if (idx >= 0) {
      const next = [...tools];
      next[idx] = {
        ...next[idx],
        label: event.label,
        status: event.status,
        rows: event.rows ?? next[idx].rows,
        ms: event.ms ?? next[idx].ms,
        args: event.args ?? next[idx].args,
        error: event.error ?? next[idx].error,
        guard: event.guard ?? next[idx].guard,
      };
      this.snap.tools = next;
      return;
    }
    this.seq += 1;
    this.snap.tools = [
      ...tools,
      {
        key: event.id ?? `local:${this.seq}`,
        name: event.name,
        label: event.label,
        status: event.status,
        rows: event.rows,
        ms: event.ms,
        args: event.args,
        error: event.error,
        guard: event.guard,
      },
    ].slice(-MAX_TOOLS);
  }

  private apply(
    event: DimeStreamEvent,
    authority: FailureAuthority | null,
  ): void {
    switch (event.type) {
      case "text_delta":
        this.rawText += event.text;
        if (!this.sawFinal) this.snap.text = visibleStreamText(this.rawText);
        break;
      case "reasoning_delta": {
        const now = Date.now();
        if (this.reasoningFirstAt === null) this.reasoningFirstAt = now;
        this.reasoningLastAt = now;
        if (this.rawReasoning.length < MAX_REASONING_CHARS) {
          this.rawReasoning = (this.rawReasoning + event.text).slice(0, MAX_REASONING_CHARS);
        }
        this.snap.reasoning = coalesceReasoningStream(this.rawReasoning);
        this.snap.reasoningMs = Math.max(0, this.reasoningLastAt - this.reasoningFirstAt);
        break;
      }
      case "thinking": {
        const last = this.snap.thinking[this.snap.thinking.length - 1];
        if (!last || last.label !== event.label) {
          this.snap.thinking = [
            ...this.snap.thinking,
            { label: event.label, detail: event.detail },
          ].slice(-MAX_THINKING_ROWS);
        }
        break;
      }
      case "tool_activity":
        this.applyToolActivity(event);
        break;
      case "artifact":
        this.snap.artifacts = [...this.snap.artifacts, event.artifact];
        break;
      case "final":
        this.sawFinal = true;
        this.snap.text = event.text;
        this.snap.carry = event.carry;
        if (event.artifacts) this.snap.artifacts = event.artifacts;
        break;
      case "failure":
        this.recordFailure(event, authority);
        break;
    }
  }
}

export function streamDimeChat(
  q: string,
  callbacks: DimeStreamCallbacks,
  opts?: { request?: ChatRequest; signal?: AbortSignal; model?: string | null; thread?: string; replay?: string | null; context?: unknown; turn?: number },
): void {
  const stream = new DimeStream();
  let settled = false;
  let emitScheduled = false;
  const emit = () => {
    if (emitScheduled) return;
    emitScheduled = true;
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (cb: () => void) => setTimeout(cb, 16);
    raf(() => {
      emitScheduled = false;
      if (!settled) callbacks.onUpdate(stream.snapshot());
    });
  };
  const handlers: Parameters<typeof postChatStream>[2] =
    {
      onEvent: (type, data) => {
        if (settled) return;
        stream.handle(type, data);
        emit();
      },
      onDone: () => {
        if (settled) return;
        settled = true;
        stream.finish();
        callbacks.onDone(stream.snapshot());
      },
      onError: (message) => {
        if (settled) return;
        settled = true;
        stream.fail(failureKindFromMessage(message), message);
        stream.finish();
        callbacks.onError(stream.snapshot(), message);
      },
    };
  if (process.env.NODE_ENV === "development" && opts?.replay) {
    void import("../replay").then(({ replayStream }) => replayStream(opts.replay!, handlers, opts.request?.signal ?? opts.signal, opts.turn ?? 0));
    return;
  }
  void postChatStream(
    q,
    opts?.model ?? null,
    handlers,
    opts?.request ?? opts?.signal,
    opts?.thread ?? null,
    opts?.context ? { context: opts.context } : undefined,
  );
}
