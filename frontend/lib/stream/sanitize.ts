import { asResolvedArtifacts } from "./artifacts";
import { visibleStreamText } from "./events";
import type { DimeArtifact, VerificationCarry } from "./types";

export interface CleansedAnswer {
  text: string;
  artifacts: DimeArtifact[];
  noiseSuppressed: boolean;
}

function countEscapedNewlines(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length - 1; i += 1) {
    if (text[i] === "\\" && text[i + 1] === "n") count += 1;
  }
  return count;
}

function transportEscaped(text: string): boolean {
  const escaped = countEscapedNewlines(text);
  if (escaped >= 2) return true;
  return escaped >= 1 && !text.includes("\n");
}

export function unescapeTransportOnce(text: string): string {
  if (!transportEscaped(text)) return text;
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === "\\" && next === "n") { out += "\n"; i += 1; continue; }
    if (ch === "\\" && next === "t") { out += "\t"; i += 1; continue; }
    if (ch === "\\" && next === "r") { i += 1; continue; }
    if (ch === "\\" && next === '"') { out += '"'; i += 1; continue; }
    if (ch === "\\" && next === "\\") { out += "\\"; i += 1; continue; }
    out += ch;
  }
  return out;
}

function balancedEnd(text: string, start: number): number {
  const open = text[start];
  const close = open === "{" ? "}" : open === "[" ? "]" : "";
  if (!close) return -1;
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") { i += 1; continue; }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === open) depth += 1;
    if (ch === close) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    if (ch === "{" && open === "[") depth += 1;
    if (ch === "}" && open === "[") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    if (ch === "[" && open === "{") depth += 1;
    if (ch === "]" && open === "{") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

function tryParseJson(span: string): unknown {
  try {
    return JSON.parse(span);
  } catch {
    return undefined;
  }
}

function textsFromBlocksPayload(parsed: unknown): string[] {
  const texts: string[] = [];
  const collect = (entry: unknown) => {
    if (typeof entry === "string") { if (entry.trim()) texts.push(entry); return; }
    if (Array.isArray(entry)) { entry.forEach(collect); return; }
    if (typeof entry === "object" && entry !== null) {
      const record = entry as Record<string, unknown>;
      if (typeof record.text === "string" && record.text.trim()) texts.push(record.text);
      else if (Array.isArray(record.blocks)) collect(record.blocks);
    }
  };
  collect(parsed);
  return texts;
}

const ENVELOPE_KEY_RE = /"(kind|blocks|text)"\s*:/;
const FENCE_RE = /```[^\n]*\n?/g;

interface SpanScan {
  start: number;
  end: number;
  parsed: unknown;
}

function findEnvelopeSpans(text: string): SpanScan[] {
  const spans: SpanScan[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const rest = text.slice(cursor);
    const keyMatch = ENVELOPE_KEY_RE.exec(rest);
    if (!keyMatch) break;
    const keyIndex = cursor + keyMatch.index;
    let openIndex = -1;
    for (let i = keyIndex; i >= Math.max(0, keyIndex - 200); i -= 1) {
      if (text[i] === "}" || text[i] === "]") break;
      if (text[i] === "{" || text[i] === "[") { openIndex = i; }
    }
    if (openIndex === -1) { cursor = keyIndex + keyMatch[0].length; continue; }
    if (spans.some(span => openIndex >= span.start && openIndex < span.end)) { cursor = keyIndex + keyMatch[0].length; continue; }
    const end = balancedEnd(text, openIndex);
    if (end === -1) { cursor = keyIndex + keyMatch[0].length; continue; }
    const parsed = tryParseJson(text.slice(openIndex, end));
    if (parsed === undefined) { cursor = keyIndex + keyMatch[0].length; continue; }
    spans.push({ start: openIndex, end, parsed });
    cursor = end;
  }
  return spans;
}

function expandToFence(text: string, start: number): number {
  const prefix = text.slice(Math.max(0, start - 200), start);
  const fence = /```[^\n]*\n?$/.exec(prefix);
  if (!fence) return start;
  return Math.max(0, start - 200) + fence.index;
}

function expandToFenceClose(text: string, end: number): number {
  const closing = /^\s*?```/.exec(text.slice(end));
  if (!closing) return end;
  return end + closing[0].length;
}

function extractEnvelopes(text: string): { text: string; artifacts: DimeArtifact[]; recoveredProse: string[]; noiseSuppressed: boolean } {
  const spans = findEnvelopeSpans(text);
  if (!spans.length) return { text, artifacts: [], recoveredProse: [], noiseSuppressed: false };
  const artifacts: DimeArtifact[] = [];
  const recoveredProse: string[] = [];
  let noiseSuppressed = false;
  let result = "";
  let cursor = 0;
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  for (const span of sorted) {
    if (span.start < cursor) continue;
    const start = expandToFence(text, span.start);
    const end = expandToFenceClose(text, span.end);
    result += text.slice(cursor, Math.min(start, span.start));
    const resolved = asResolvedArtifacts([span.parsed]);
    if (resolved.length) {
      artifacts.push(...resolved);
      noiseSuppressed = true;
    } else {
      const texts = textsFromBlocksPayload(span.parsed);
      if (texts.length) {
        recoveredProse.push(...texts);
        noiseSuppressed = true;
      } else if (typeof span.parsed === "object" && span.parsed !== null) {
        noiseSuppressed = true;
      }
    }
    cursor = end;
  }
  result += text.slice(cursor);
  return { text: result, artifacts, recoveredProse, noiseSuppressed };
}

const QUOTED_KEY_RE = /"[A-Za-z_][A-Za-z0-9_]*"\s*:/;

function lineStartIndex(text: string, index: number): boolean {
  for (let i = index - 1; i >= 0; i -= 1) {
    const ch = text[i];
    if (ch === "\n") return true;
    if (ch !== " " && ch !== "\t" && ch !== "\r") return false;
  }
  return true;
}

function findBarePayloadSpans(text: string): SpanScan[] {
  const spans: SpanScan[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch !== "{" && ch !== "[") continue;
    if (!lineStartIndex(text, i)) continue;
    if (text.slice(Math.max(0, i - 1), i) === "`") continue;
    if (!QUOTED_KEY_RE.test(text.slice(i, i + 400))) continue;
    const end = balancedEnd(text, i);
    if (end === -1 || end - i < 24) continue;
    const parsed = tryParseJson(text.slice(i, end));
    if (parsed === undefined || typeof parsed !== "object" || parsed === null) continue;
    spans.push({ start: i, end, parsed });
    i = end - 1;
  }
  return spans;
}

function quarantineBarePayloads(text: string): { text: string; artifacts: DimeArtifact[]; recoveredProse: string[]; noiseSuppressed: boolean } {
  const spans = findBarePayloadSpans(text);
  if (!spans.length) return { text, artifacts: [], recoveredProse: [], noiseSuppressed: false };
  const artifacts: DimeArtifact[] = [];
  const recoveredProse: string[] = [];
  let result = "";
  let cursor = 0;
  for (const span of spans) {
    if (span.start < cursor) continue;
    const start = expandToFence(text, span.start);
    const end = expandToFenceClose(text, span.end);
    result += text.slice(cursor, Math.min(start, span.start));
    const resolved = asResolvedArtifacts([span.parsed]);
    if (resolved.length) artifacts.push(...resolved);
    else recoveredProse.push(...textsFromBlocksPayload(span.parsed));
    cursor = end;
  }
  result += text.slice(cursor);
  return { text: result, artifacts, recoveredProse, noiseSuppressed: true };
}

const RESIDUAL_NOISE_RE = /\\n|\{\\?"|\\"\s*:/;

function residualNoiseStart(text: string): number {
  const match = /\\n/.exec(text);
  if (match && countEscapedNewlines(text) >= 2) return match.index;
  const json = /\{["']?\s*\\?["'](?:kind|blocks|text)["']?\s*:/.exec(text);
  if (json) return json.index;
  return -1;
}

export function cleanseAnswerText(raw: string): CleansedAnswer {
  if (!raw) return { text: raw, artifacts: [], noiseSuppressed: false };
  const unescaped = unescapeTransportOnce(raw);
  const extracted = extractEnvelopes(unescaped);
  const bare = quarantineBarePayloads(extracted.text);
  const artifacts = [...extracted.artifacts, ...bare.artifacts];
  let text = visibleStreamText(bare.text);
  let noiseSuppressed = extracted.noiseSuppressed || bare.noiseSuppressed || text.length < bare.text.length;
  const recovered = [...extracted.recoveredProse, ...bare.recoveredProse].join("\n\n").trim();
  if (recovered) text = text.trimEnd() ? `${text.trimEnd()}\n\n${recovered}` : recovered;
  const residual = residualNoiseStart(text);
  if (residual !== -1) {
    text = text.slice(0, residual);
    noiseSuppressed = true;
  }
  if (!noiseSuppressed && !artifacts.length && RESIDUAL_NOISE_RE.test(unescaped) && unescaped === raw) {
    noiseSuppressed = text !== raw;
  }
  return { text: text.trim(), artifacts, noiseSuppressed };
}

export function answerContentEmpty(text: string, carry: VerificationCarry | null | undefined, artifacts: DimeArtifact[]): boolean {
  const blockText = (carry?.submission?.blocks ?? []).map(block => block.text).join(" ").trim();
  return !text.trim() && !blockText && artifacts.length === 0;
}

export function normalizeAnswerText(text: string): string {
  if (!text) return text;
  return cleanseAnswerText(text).text.replace(
    /```[\s\S]*?(?:```|$)|`[^`\n]*`|(?<=\s)\(`?src_[a-f0-9]{32}_v(\d+)`?\)/g,
    (raw, version) => version ? `(version ${version})` : raw,
  );
}
