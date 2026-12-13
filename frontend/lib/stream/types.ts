import type { AnswerSubmission, PiSource } from "../evidence";
import type { DimeArtifact } from "./artifact-types.generated";

export type {
  DimeProvenance,
  ProvenanceEvidence,
  ProvenanceOrigin,
} from "./provenance-types";

export type {
  ChartAnnotation,
  ChartArtifactPayload,
  ChartMark,
  ChartSeriesPayload,
  ChartTone,
  CompareArtifactPayload,
  HistogramArtifactPayload,
  HistogramBinPayload,
  CapSummaryArtifactPayload,
  DimeArtifact,
  MemoAnchor,
  MemoArtifactPayload,
  MemoSectionPayload,
  NotebookLinkArtifactPayload,
  PlayerCardArtifactPayload,
  PlayerCardSectionPayload,
  ReportLinkArtifactPayload,
  ScatterArtifactPayload,
  ShotChartArtifactPayload,
  TableArtifactPayload,
  TeamCardArtifactPayload,
  TimelineArtifactPayload,
  TimelineEventPayload,
  TradeVerdictArtifactPayload,
  TradeVerdictCapLinesPayload,
  TradeVerdictDecisiveMarginPayload,
  TradeVerdictHardCapLinePayload,
  TradeVerdictPlayerSalaryPayload,
  TradeVerdictTeamPayload,
} from "./artifact-types.generated";

export interface TextDeltaEvent {
  type: "text_delta";
  text: string;
}

export interface ThinkingEvent {
  type: "thinking";
  label: string;
  detail?: string;
}

export interface ReasoningDeltaEvent {
  type: "reasoning_delta";
  text: string;
}

export type ToolActivityStatus = "running" | "ok" | "fail";

export interface ToolActivityEvent {
  type: "tool_activity";
  id: string | null;
  name: string;
  label: string;
  status: ToolActivityStatus;
  rows?: number;
  ms?: number;
  args?: string[];
  error?: string;
  guard?: string;
}

export type VerificationStatus = "pass" | "partial" | "unknown";

export interface EvidenceGapNote {
  kind: string;
  blocks: string[];
}

export interface VerificationCarry {
  sourceRefs?: string[];
  sources?: PiSource[];
  verification: VerificationStatus;
  verifiedClaims: number | null;
  runId?: string;
  gaps: EvidenceGapNote[];
  gapsReadable: boolean;
  submission?: AnswerSubmission;
}

export type VerificationState = "verified" | "partial" | "unverified" | "unknown";

export interface VerificationDisclosure {
  state: VerificationState;
  headline: string;
  detail: string;
  gaps: EvidenceGapNote[];
}

export interface ArtifactEvent {
  type: "artifact";
  artifact: DimeArtifact;
}

export interface FinalEvent {
  type: "final";
  text: string;
  carry: VerificationCarry | null;
  artifacts?: DimeArtifact[];
}

export interface FailureEvent {
  type: "failure";
  kind: string;
  message: string;
}

export type DimeStreamEvent =
  | TextDeltaEvent
  | ThinkingEvent
  | ReasoningDeltaEvent
  | ToolActivityEvent
  | ArtifactEvent
  | FinalEvent
  | FailureEvent;

export interface ThinkingRow {
  label: string;
  detail?: string;
}

export interface ToolState {
  key: string;
  name: string;
  label: string;
  status: ToolActivityStatus;
  rows?: number;
  ms?: number;
  args?: string[];
  error?: string;
  guard?: string;
}

export interface StreamFailure {
  kind: string;
  message: string;
}

export interface StreamSnapshot {
  text: string;
  thinking: ThinkingRow[];
  reasoning: string;
  reasoningMs?: number;
  tools: ToolState[];
  artifacts: DimeArtifact[];
  suggestions: string[];
  carry: VerificationCarry | null;
  failed: StreamFailure | null;
  done: boolean;
  halted?: boolean;
  durationMs?: number;
}

export interface DimeStreamCallbacks {
  onUpdate: (snap: StreamSnapshot) => void;
  onDone: (snap: StreamSnapshot) => void;
  onError: (snap: StreamSnapshot, message: string) => void;
}

export function asRecord(data: unknown): Record<string, unknown> {
  return typeof data === "object" && data !== null && !Array.isArray(data)
    ? (data as Record<string, unknown>)
    : {};
}

export function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function trimmedString(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed ? trimmed : undefined;
}
