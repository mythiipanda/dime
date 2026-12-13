import { provenanceSource } from "./provenance";
import type { DimeProvenance, HistogramArtifactPayload, HistogramBinPayload } from "./types";
import { finiteNumber } from "./values";

function parseHistogramBins(raw: unknown): HistogramBinPayload[] | null {
  const bins: HistogramBinPayload[] = [];
  for (const line of Array.isArray(raw) ? raw : []) {
    if (typeof line !== "object" || line === null) return null;
    const bin = line as Record<string, unknown>;
    const start = finiteNumber(bin.start);
    const end = finiteNumber(bin.end);
    const count = bin.count === null ? null : finiteNumber(bin.count);
    if (start === undefined || end === undefined || end <= start || count === undefined || count !== null && (!Number.isInteger(count) || count < 0)) return null;
    bins.push({ start, end, count });
  }
  if (bins.length < 2 || !bins.some(bin => typeof bin.count === "number" && bin.count > 0)) return null;
  bins.sort((a, b) => a.start - b.start || a.end - b.end);
  const width = bins[0].end - bins[0].start;
  const scale = Math.max(1, Math.abs(bins[0].start), Math.abs(bins[bins.length - 1].end));
  const tolerance = Math.max(scale * Number.EPSILON * 16, width * 1e-9);
  for (let index = 0; index < bins.length; index += 1) {
    if (Math.abs((bins[index].end - bins[index].start) - width) > tolerance) return null;
    if (index > 0 && Math.abs(bins[index - 1].end - bins[index].start) > tolerance) return null;
  }
  return bins;
}

export function resolveHistogram(
  entry: Record<string, unknown>,
  title: string,
  provenance: DimeProvenance | undefined,
): HistogramArtifactPayload | null {
  const bins = parseHistogramBins(entry.bins);
  if (!bins) return null;
  const textField = (key: string) =>
    typeof entry[key] === "string" && entry[key] ? (entry[key] as string) : undefined;
  return {
    kind: "histogram",
    title,
    bins,
    source: provenanceSource(provenance),
    provenance,
    ...(textField("subtitle") ? { subtitle: textField("subtitle") } : {}),
    ...(textField("unit") ? { unit: textField("unit") } : {}),
    ...(textField("xLabel") ? { xLabel: textField("xLabel") } : {}),
    ...(textField("yLabel") ? { yLabel: textField("yLabel") } : {}),
    ...(textField("footnote") ? { footnote: textField("footnote") } : {}),
  };
}
