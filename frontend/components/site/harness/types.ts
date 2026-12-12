import type { DimeArtifact, StreamSnapshot, ThinkingRow, ToolState, VerificationCarry } from "@/lib/dime-stream";
import { failureKindFromMessage } from "@/lib/stream/labels";
import { cleanseAnswerText } from "@/lib/stream/sanitize";

export type Tab = { id: string; label: string };

export const REFERENCE_TAB = "t1";


export type ViewKey =
  | "matchups"
  | "trades"
  | "awards"
  | "warehouse";

type AssistantFailure = { kind: string; message: string };

export type ChatMsg =
  | { role: "user"; text: string; superseded?: boolean }
  | {
      role: "assistant";
      text: string;
      artifacts: DimeArtifact[];
      suggestions: string[];
      carry: VerificationCarry | null;
      failure: AssistantFailure | null;
      inFlight?: boolean;
      payloadNoise?: boolean;
      stopped?: boolean;
      superseded?: boolean;
      thinking?: ThinkingRow[];
      reasoning?: string;
      reasoningMs?: number;
      tools?: ToolState[];
      durationMs?: number;
    };

export type LiveRun = StreamSnapshot & { id: number; startedAt: number };

const PROCESS_NARRATION_RE = /^(?:(?:now|next|then|let me|i'll|i will|i am going to|i)\s+)*(?:run|query|call|use|invoke|fetch|pull|check|verify|compose|compile|submit|retry|proceed|continue|load|loading|gather|gathering|analyze|analyzing|evaluate|evaluating|inspect|inspecting|search|searching)\b/i;
const META_NARRATION_RE = /^(?:this|that)\s+is\s+(?:a|an)\s+[\w\s-]+\b(?:question|request|task)\s*[.!?]?\s*$/i;

export function processOnlyNarration(text: string): boolean {
  const sentences = text.split(/(?<=[.!?])\s+|\n+/).map(sentence => sentence.trim()).filter(Boolean);
  return sentences.length > 0 && sentences.every(sentence => PROCESS_NARRATION_RE.test(sentence) || META_NARRATION_RE.test(sentence));
}

export function assistantMessageFromSnapshot(
  snap: StreamSnapshot,
  message: string,
  stopped = snap.halted === true,
): Extract<ChatMsg, { role: "assistant" }> {
  const failure = snap.failed ?? (message ? { kind: failureKindFromMessage(message), message } : null);
  const cleansed = cleanseAnswerText(snap.text);
  const known = new Set(snap.artifacts.map(artifact => `${artifact.kind}:${artifact.title}`));
  const recovered = cleansed.artifacts.filter(artifact => !known.has(`${artifact.kind}:${artifact.title}`));
  return {
    role: "assistant",
    text: failure && processOnlyNarration(cleansed.text) ? "" : cleansed.text,
    artifacts: recovered.length ? [...snap.artifacts, ...recovered] : snap.artifacts,
    ...(cleansed.noiseSuppressed ? { payloadNoise: true } : {}),
    suggestions: snap.suggestions,
    carry: snap.carry,
    failure,
    thinking: snap.thinking ?? [],
    ...(snap.reasoning ? { reasoning: snap.reasoning } : {}),
    ...(snap.reasoningMs !== undefined ? { reasoningMs: snap.reasoningMs } : {}),
    tools: snap.tools ?? [],
    ...(stopped ? { stopped } : {}),
    ...(snap.durationMs !== undefined ? { durationMs: snap.durationMs } : {}),
  };
}
