"use client";

import type { ReactNode } from "react";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { failureCopy } from "@/lib/stream/labels";
import {
  gapSentence,
  mergeArtifactProvenance,
  verificationDisclosure,
  type DimeArtifact,
  type ToolState,
  type VerificationCarry,
} from "@/lib/dime-stream";


export function Ico({ d, size = 15 }: { d: ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {d}
    </svg>
  );
}

function omissionPhrase(raw: string, figuresInAnswer: boolean): string | null {
  const text = raw.toLowerCase();
  const fallback = figuresInAnswer
    ? "The same figures are given in the answer."
    : "The figures it would have shown didn't make it into the answer.";
  if (/compare|comparison/.test(text)) return `The comparison couldn't be rendered as a chart. ${fallback}`;
  if (/shot chart|shotchart/.test(text)) return `The shot chart couldn't be rendered. ${fallback}`;
  if (/chart|graph|plot|visual|artifact|table/.test(text)) return `A visual couldn't be rendered. ${fallback}`;
  return null;
}

export function omissionPhrases(omitted: string[], figuresInAnswer: boolean): string[] {
  const phrases = new Set<string>();
  let untranslated = 0;
  for (const raw of omitted) {
    const phrase = omissionPhrase(raw, figuresInAnswer);
    if (phrase) phrases.add(phrase);
    else untranslated += 1;
  }
  if (untranslated > 0 || phrases.size === 0) phrases.add("Part of this answer couldn't be completed.");
  return [...phrases];
}

export function OmittedNote({ omitted, figuresInAnswer = true }: { omitted: string[]; figuresInAnswer?: boolean }) {
  return (
    <div className="mt-2 max-w-[620px]">
      <p className="text-meta text-orange">Partial answer. {omissionPhrases(omitted, figuresInAnswer).join(" ")}</p>
      <QuietDetails label="Technical details">
        <ul className="mt-1 flex flex-col gap-0.5">
          {omitted.map((raw, i) => (
            <li key={i} className="break-words text-meta leading-relaxed text-ink-3">{raw}</li>
          ))}
        </ul>
      </QuietDetails>
    </div>
  );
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
    segments.push(minutes > 0 ? `${minutes} min ${totalSeconds % 60} s` : `${totalSeconds} s`);
  }
  return segments.length ? segments.join(" · ") : null;
}

export function TurnFailure({
  failure,
  partial,
  payloadNoise = false,
  emptyContent = false,
  omitted = [],
  tools = [],
  durationMs,
  figuresInAnswer = false,
  onRetry,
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
}) {
  const copy = failureCopy(failure.kind);
  const body = partial && failure.kind === "timeout"
    ? "The analysis ran past the time limit. The answer below is partial — it may be incomplete or unverified."
    : copy.body;
  const noiseSentence = !payloadNoise ? null : emptyContent
    ? "What arrived couldn't be displayed, so it was hidden rather than shown broken."
    : "Part of the answer arrived in a format that couldn't be displayed, so it was hidden.";
  const meta = failureMetaLine(tools, durationMs);
  const phrases = omissionPhrases(omitted, figuresInAnswer);
  const diagnostics: { label: string; detail: string }[] = [];
  if (failure.message) diagnostics.push({ label: "Failure", detail: failure.message });
  if (payloadNoise) diagnostics.push({ label: "Hidden output", detail: "Some of the model's output arrived as raw data instead of prose. Dime hides it rather than show it broken." });
  omitted.forEach((raw, index) => diagnostics.push({ label: `Omission ${index + 1}`, detail: raw }));
  return (
    <div role="alert" className="turn-failure my-4 max-w-[620px] rounded-lg border border-red/25 bg-red-tint px-4 py-3 text-meta">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="font-bold text-ink">{copy.title}</div>
          <p className="mt-0.5 leading-relaxed text-ink-2">{body}{noiseSentence ? ` ${noiseSentence}` : ""}</p>
        </div>
        {onRetry && <button type="button" className="failure-retry" onClick={onRetry}>Try again</button>}
      </div>
      {omitted.length > 0 && (
        <p className="mt-1.5 leading-relaxed text-ink-2">{phrases.join(" ")}</p>
      )}
      {meta && <p className="turn-failure-meta mt-1.5 text-ink-3">{meta}</p>}
      {diagnostics.length > 0 && (
        <QuietDetails label="Details" className="turn-failure-details">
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

export function SourceRefDetails({ carry, prefix = "" }: { carry: VerificationCarry; prefix?: string }) {
  const count = carry.sources?.length ?? 0;
  const label = count === 1 ? "1 source" : `${count} sources`;
  return (
    <QuietDetails label={<>{label}</>}>
      {carry.sources?.map((source) => (
        <details key={source.ref} id={`${prefix}source-${source.ref}`} className="mt-2 text-meta">
          <summary>{source.label}</summary>
          {source.rows.length > 0 && (
            <div className="overflow-auto">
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
                          {typeof row[column] === "object"
                            ? JSON.stringify(row[column])
                            : String(row[column] ?? "")}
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
    return <p className="mt-3 max-w-[620px] text-meta text-ink-3">{disclosure.headline} · {disclosure.detail.replace(/^0 verified claims?\.\s*/, "")}</p>;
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
          <span className="mt-px shrink-0 text-orange">
            <Ico
              size={13}
              d={
                <>
                  <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
                  <line x1="12" y1="9" x2="12" y2="13" />
                  <line x1="12" y1="17" x2="12.01" y2="17" />
                </>
              }
            />
          </span>
          <div className="min-w-0">
            <div className="text-meta font-bold text-ink">
              What this answer could not confirm
            </div>
            <ul className="mt-0.5 flex flex-col gap-0.5">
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

export function StoppedNote() {
  return (
    <p className="mt-2 max-w-[620px] text-meta text-ink-3">
      Stopped. Partial answer shown.
    </p>
  );
}

