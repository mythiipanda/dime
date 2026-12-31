"use client";

import { ArrowCounterClockwiseIcon, WarningIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { failureCopy } from "@/lib/stream/labels";
import { figureWarning } from "@/lib/stream/provenance";
import { humanizeSourceName } from "@/lib/provenance";
import {
  gapSentence,
  mergeArtifactProvenance,
  verificationDisclosure,
  type DimeArtifact,
  type ToolState,
  type VerificationCarry,
} from "@/lib/dime-stream";


function humanJoin(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  if (parts.length === 2) return parts.join(" and ");
  return `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1) ?? ""}`;
}

function sentenceCase(text: string): string {
  return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : text;
}

function visualKind(raw: string): string | null {
  const text = raw.toLowerCase();
  if (/compare|comparison/.test(text)) return "comparison chart";
  if (/shot chart|shotchart/.test(text)) return "shot chart";
  if (/chart|graph|plot|visual|artifact|table/.test(text)) return "visual";
  return null;
}

function visualSubject(omitted: string[]): { subject: string | null; unknown: number } {
  const kinds = new Set<string>();
  let unknown = 0;
  for (const raw of omitted) {
    const kind = visualKind(raw);
    if (kind) kinds.add(kind);
    else unknown += 1;
  }
  if (kinds.size === 0) return { subject: null, unknown };
  const kind = [...kinds][0] ?? "visual";
  const subject = kinds.size > 1 ? "multiple visuals" : kind === "visual" ? "a visual" : `the ${kind}`;
  return { subject, unknown };
}

function missingPieces(payloadNoise: boolean, omitted: string[], emptyContent: boolean): string[] {
  const pieces: string[] = [];
  const visual = visualSubject(omitted);
  if (visual.subject) pieces.push(`${visual.subject} couldn't be rendered`);
  if (visual.unknown > 0) pieces.push("part of the answer couldn't be completed");
  if (payloadNoise) {
    let subject = "part of the answer";
    if (emptyContent) subject = omitted.length > 0 ? "the rest of the reply" : "the model's reply";
    pieces.push(`${subject} arrived in a format Dime couldn't display`);
  }
  return pieces;
}

function missingSentence(payloadNoise: boolean, omitted: string[], emptyContent: boolean): string {
  const pieces = missingPieces(payloadNoise, omitted, emptyContent);
  if (emptyContent && pieces.length === 0) return "Dime finished without producing readable prose or a visual.";
  if (pieces.length === 0) pieces.push("part of the answer couldn't be completed");
  return `${sentenceCase(humanJoin(pieces))}.`;
}

function consequenceSentence(emptyContent: boolean, omittedCount: number, figuresInAnswer: boolean): string | null {
  if (emptyContent) return null;
  if (omittedCount > 0 && figuresInAnswer) return "The visible answer may be incomplete, but the same figures are given in the answer.";
  if (omittedCount > 0) return "The visible answer may be incomplete because the missing figures didn't make it into the answer.";
  return "Dime hid what couldn't be displayed rather than show it broken, so the visible answer may be incomplete.";
}

function failureSentence(kind: string, emptyContent: boolean): string {
  const copy = failureCopy(kind);
  if (kind === "no_evidence" || kind === "incomplete_run") return copy.body;
  const body = copy.body.replace(/\.$/, "");
  if (kind === "timeout" && !emptyContent) return "The analysis ran past the time limit, so the answer below is partial and may be incomplete or unverified.";
  if (emptyContent) return `${body}, so no answer came through.`;
  return `${copy.body} The answer below is partial.`;
}

function failureMetaLine(tools: ToolState[], durationMs?: number): string | null {
  const segments: string[] = [];
  if (tools.length > 0) {
    const errors = tools.filter(tool => tool.status === "fail" && !tool.guard).length;
    segments.push(`${tools.length} data ${tools.length === 1 ? "lookup" : "lookups"}`);
    if (errors > 0) segments.push(`${errors} failed`);
  }
  if (durationMs !== undefined && Number.isFinite(durationMs) && durationMs >= 0) {
    const totalSeconds = Math.round(durationMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    if (totalSeconds > 0) segments.push(minutes > 0 ? `${minutes} min ${totalSeconds % 60} s` : `${totalSeconds} s`);
  }
  return segments.length ? segments.join(", ") : null;
}

function issueDiagnostics({ failureMessage, payloadNoise, omitted, tools, durationMs }: { failureMessage?: string; payloadNoise: boolean; omitted: string[]; tools: ToolState[]; durationMs?: number }) {
  const diagnostics: { label: string; detail: string }[] = [];
  if (failureMessage) diagnostics.push({ label: "Failure", detail: failureMessage });
  if (payloadNoise) diagnostics.push({ label: "Hidden output", detail: "Some of the model's output arrived as raw data instead of prose. Dime hides it rather than show it broken." });
  omitted.forEach((raw, index) => diagnostics.push({ label: `Missing item ${index + 1}`, detail: raw }));
  const activity = failureMetaLine(tools, durationMs);
  if (activity) diagnostics.push({ label: "Activity", detail: activity });
  return diagnostics;
}

function RetryActions({ onRetry, onEditQuestion, variant }: {
  onRetry?: () => void;
  onEditQuestion?: () => void;
  variant: "accent" | "secondary";
}) {
  if (!onRetry && !onEditQuestion) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
      {onEditQuestion ? (
        <button type="button" className="min-h-8 text-meta font-semibold text-accent-ink underline-offset-3 transition-colors hover:underline pointer-coarse:min-h-11" onClick={onEditQuestion}>Edit the question</button>
      ) : null}
      {onRetry ? (
        <Button variant={variant} size="sm" onClick={onRetry}><ArrowCounterClockwiseIcon width={14} height={14} aria-hidden="true" />Try again</Button>
      ) : null}
    </div>
  );
}

function IssueFrame({ tone, role, sentence, detail, diagnostics, onRetry, onEditQuestion }: { tone: "error" | "warning"; role: "alert" | "note"; sentence: string; detail?: string | null; diagnostics: { label: string; detail: string }[]; onRetry?: () => void; onEditQuestion?: () => void }) {
  return (
    <div role={role} data-tone={tone} className="turn-issue my-4 w-full rounded-control border px-4 py-3 text-meta">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 grow basis-80">
          <p className="text-ui leading-relaxed text-ink">{sentence}</p>
          {detail ? <p className="mt-1 leading-relaxed text-ink-2">{detail}</p> : null}
        </div>
        <RetryActions onRetry={onRetry} onEditQuestion={onEditQuestion} variant="accent" />
      </div>
      {diagnostics.length > 0 && (
        <QuietDetails label="Technical details">
          <ul className="mt-1 flex flex-col gap-1">
            {diagnostics.map((entry, index) => (
              <li key={index} className="break-words text-meta leading-relaxed text-ink-3">
                <span className="font-bold text-ink-2">{entry.label}: </span>{entry.detail}
              </li>
            ))}
          </ul>
        </QuietDetails>
      )}
    </div>
  );
}

export function TurnFailure({
  failure,
  payloadNoise = false,
  emptyContent = false,
  omitted = [],
  tools = [],
  durationMs,
  figuresInAnswer = false,
  onRetry,
  onEditQuestion,
}: {
  failure: { kind: string; message: string };
  partial: boolean;
  payloadNoise?: boolean;
  emptyContent?: boolean;
  omitted?: string[];
  tools?: ToolState[];
  durationMs?: number;
  figuresInAnswer?: boolean;
  onRetry?: () => void;
  onEditQuestion?: () => void;
}) {
  const degraded = payloadNoise || omitted.length > 0;
  const missing = degraded ? missingSentence(payloadNoise, omitted, emptyContent) : null;
  const consequence = degraded ? consequenceSentence(emptyContent, omitted.length, figuresInAnswer) : null;
  const detail = failure.kind === "no_evidence"
    ? "Choose a source or retry with a model that supports tools."
    : figureWarning(omitted, "", []) ?? ([missing, consequence].filter(Boolean).join(" ") || null);
  return <IssueFrame tone="error" role="alert" sentence={failureSentence(failure.kind, emptyContent)} detail={detail} diagnostics={issueDiagnostics({ failureMessage: failure.message, payloadNoise, omitted, tools, durationMs })} onRetry={onRetry} onEditQuestion={onEditQuestion} />;
}

export function TurnIssue({
  text = "",
  artifacts = [],
  payloadNoise = false,
  emptyContent = false,
  omitted = [],
  tools = [],
  durationMs,
  figuresInAnswer = false,
  onRetry,
  onEditQuestion,
}: {
  text?: string;
  artifacts?: DimeArtifact[];
  payloadNoise?: boolean;
  emptyContent?: boolean;
  omitted?: string[];
  tools?: ToolState[];
  durationMs?: number;
  figuresInAnswer?: boolean;
  onRetry?: () => void;
  onEditQuestion?: () => void;
}) {
  if (!payloadNoise && omitted.length === 0 && !emptyContent) return null;
  const warning = figureWarning(omitted, text, artifacts);
  return (
    <IssueFrame
      tone="warning"
      role={emptyContent ? "alert" : "note"}
      sentence={warning ?? missingSentence(payloadNoise, omitted, emptyContent)}
      detail={warning ? "Check the source rows before using this answer." : consequenceSentence(emptyContent, omitted.length, figuresInAnswer)}
      diagnostics={issueDiagnostics({ payloadNoise, omitted, tools, durationMs })}
      onRetry={onRetry}
      onEditQuestion={onEditQuestion}
    />
  );
}

export function SourceRefDetails({ carry, prefix = "" }: { carry: VerificationCarry; prefix?: string }) {
  const count = carry.sources?.length ?? 0;
  if (!count) return carry.sourceRefs?.length ? <span className="text-meta text-ink-3">Source details unavailable</span> : null;
  const label = count === 1 ? "1 source" : `${count} sources`;
  return (
    <QuietDetails subtle className="mt-0" label={label}>
      {carry.sources?.map((source) => (
        <details key={source.ref} id={`${prefix}source-${source.ref}`} className="mt-2 text-meta">
          <summary>{humanizeSourceName(source.label)}</summary>
          {humanizeSourceName(source.label) !== source.label && (
            <p className="mt-1 text-meta text-ink-3">{source.label}</p>
          )}
          {source.rows.length > 0 && (
            <div className="overflow-auto source-table-wrap">
              <table className="mt-2 w-full text-left">
                <thead>
                  <tr>
                    {Object.keys(source.rows[0]).map((column) => (
                      <th key={column} className="pr-4">
                        {column}
                        {source.units[column] ? ` (${source.units[column]})` : ""}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {source.rows.map((row, index) => (
                    <tr key={index} id={`${prefix}source-${source.ref}-row-${index}`} tabIndex={-1}>
                      {Object.keys(source.rows[0]).map((column) => (
                        <td key={column} className="pr-4" data-col={column}>
                          {row[column] == null
                            ? "—"
                            : typeof row[column] === "object"
                              ? JSON.stringify(row[column])
                              : String(row[column])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <details className="mt-2">
            <summary>Provenance</summary>
            <pre className="overflow-auto whitespace-pre-wrap">
              {JSON.stringify(source.data, null, 2)}
            </pre>
          </details>
        </details>
      ))}
    </QuietDetails>
  );
}

export function AnswerVerification({
  carry,
  artifacts,
  prefix = "",
}: {
  carry: VerificationCarry | null;
  artifacts: DimeArtifact[];
  prefix?: string;
}) {
  const provenance = mergeArtifactProvenance(artifacts);
  if (carry?.sourceRefs) return <SourceRefDetails carry={carry} prefix={prefix} />;
  if (!carry && !provenance) return null;
  const disclosure = verificationDisclosure(carry, provenance);
  const emptyCase = disclosure.headline === "No verified claims" && disclosure.gaps.length === 0 && (!carry || carry.verification === "unknown");
  if (emptyCase) {
    return <p className="mt-3 max-w-[620px] text-meta text-ink-3">{disclosure.headline}, {disclosure.detail.replace(/^0 verified claims?\.\s*/, "")}</p>;
  }
  return (
    <div className="mt-3 max-w-[620px]">
      <div className="text-meta font-bold text-ink">{disclosure.headline}</div>
      <p className="mt-1 text-meta leading-relaxed text-ink-2">{disclosure.detail}</p>
      {carry && (
        <p className="mt-1 text-meta text-ink-3">
          {`Verification status: ${carry.verification === "unknown" ? "not reported" : carry.verification}`}
        </p>
      )}
      {disclosure.gaps.length > 0 && (
        <div className="mt-2 flex gap-2 pt-2">
          <span className=" shrink-0 text-orange">
            <WarningIcon size={16} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="text-meta font-bold text-ink">
              What this answer could not confirm
            </div>
            <ul className="mt-0 flex flex-col gap-0">
              {disclosure.gaps.map((gap, i) => (
                <li
                  key={i}
                  data-gap-kind={gap.kind}
                  className="text-meta leading-relaxed text-ink-2"
                >
                  {gapSentence(gap)}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

export function StoppedFrame({ onRetry, onEditQuestion }: { emptyContent?: boolean; onRetry?: () => void; onEditQuestion?: () => void }) {
  return (
    <div role="note" className="turn-stopped mt-3 flex w-full flex-wrap items-center gap-x-4 gap-y-2 text-meta text-ink-3">
      <p className="min-w-0 grow leading-relaxed">
        Response stopped.
      </p>
      <RetryActions onRetry={onRetry} onEditQuestion={onEditQuestion} variant="secondary" />
    </div>
  );
}

