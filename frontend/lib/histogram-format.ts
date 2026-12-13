import type { HistogramBinPayload } from "./dime-stream";

function renderedDecimalPlaces(value: number): number {
  const rendered = Math.abs(Object.is(value, -0) ? 0 : value).toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 20 });
  const fraction = rendered.split(".")[1] ?? "";
  return fraction.replace(/0+$/, "").length;
}

function histogramWidthPlaces(bins: HistogramBinPayload[]): number {
  const width = Math.min(...bins.map(bin => bin.end - bin.start).filter(value => Number.isFinite(value) && value > 0));
  return Number.isFinite(width) && width > 0 ? Math.ceil(-Math.log10(width)) + 1 : 2;
}

export function histogramEstimateDecimalPlaces(bins: HistogramBinPayload[]): number {
  return Math.min(20, Math.max(2, histogramWidthPlaces(bins)));
}

export function histogramEdgeDecimalPlaces(bins: HistogramBinPayload[]): number {
  const widthPlaces = histogramWidthPlaces(bins);
  const edgePlaces = Math.max(0, ...bins.flatMap(bin => [renderedDecimalPlaces(bin.start), renderedDecimalPlaces(bin.end)]));
  const base = Math.min(20, Math.max(2, widthPlaces, edgePlaces));
  const edges = [...new Set(bins.flatMap(bin => [bin.start, bin.end]))];
  for (let places = base; places <= 20; places += 1) {
    if (new Set(edges.map(edge => formatHistogramAdaptive(edge, places))).size === edges.length) return places;
  }
  return 20;
}

export function formatHistogramAdaptive(value: number, places: number): string {
  const clean = Object.is(value, -0) ? 0 : value;
  return clean.toLocaleString("en-US", { maximumFractionDigits: places });
}
