export function signedDataTone(value: number | null | undefined) {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) < 0.05) return "text-ink";
  return value > 0 ? "text-accent-ink" : "text-orange";
}

export function signedDataBar(value: number | null | undefined) {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) < 0.05) return undefined;
  return value > 0 ? "bg-accent" : "bg-orange";
}
