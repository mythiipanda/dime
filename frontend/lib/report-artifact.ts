import { asResolvedArtifacts } from "./stream/artifacts";
import type { SharedArtifactEvidence } from "./shared";
import { sharedTradeVerdict, tradeIssues } from "./trade-terms";

export function reportArtifact(payload: Record<string, unknown>) {
  const artifact = asResolvedArtifacts([payload.artifact])[0];
  const evidence: SharedArtifactEvidence[] = [];
  for (const item of Array.isArray(payload.evidence) ? payload.evidence : []) {
    if (!item || typeof item.ref !== "string") continue;
    evidence.push({
      ref: item.ref,
      tool: typeof item.tool === "string" ? item.tool : undefined,
      meta: item.meta && typeof item.meta === "object" ? item.meta : undefined,
      rows: Array.isArray(item.rows) ? item.rows.filter((row: unknown) => row && typeof row === "object" && !Array.isArray(row)) : [],
      missing: item.missing === true,
    });
  }
  return { artifact, evidence };
}

export function reportSourceLine(evidence: SharedArtifactEvidence) {
  const meta = evidence.meta ?? {};
  const parts = [evidence.tool, evidence.ref, meta.source, meta.season, meta.as_of, meta.fetched_at];
  if (evidence.missing) parts.push("source rows unavailable");
  return parts.filter((part): part is string => typeof part === "string" && Boolean(part)).join(" · ");
}

export function reportTradeResult(payload: Record<string, unknown>) {
  const lines: string[] = [];
  if ("verdict" in payload) {
    lines.push(sharedTradeVerdict({ legal: typeof payload.verdict === "boolean" ? payload.verdict : null }), ...tradeIssues(payload));
  }
  const provenance = payload.provenance as { capability?: unknown; season?: unknown; asOf?: unknown } | undefined;
  const source = [provenance?.capability, provenance?.season, provenance?.asOf].filter((part): part is string => typeof part === "string" && Boolean(part));
  if (source.length) lines.push(`Source: ${source.join(" · ")}`);
  return lines;
}
