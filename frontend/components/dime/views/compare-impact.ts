import type { ComparePlayer } from "./compare-types";

type Impact = ComparePlayer["impact"];

export function impactMetric(impact: Impact) {
  if (!impact.ok) return null;
  if (typeof impact.rapm === "number") return { label: "RAPM", value: impact.rapm, detail: null as string | null };
  if (typeof impact.raptor_total === "number") return { label: "RAPTOR", value: impact.raptor_total, detail: typeof impact.war_total === "number" ? `WAR ${impact.war_total.toFixed(1)}` : null };
  return null;
}

export function impactLine(impact: Impact) {
  const metric = impactMetric(impact);
  if (!metric) return null;
  const rank = typeof impact.rank === "number" && typeof impact.of === "number" ? ` · #${impact.rank} of ${impact.of}` : "";
  return `${metric.label} ${metric.value.toFixed(1)}${rank}${metric.detail ? ` · ${metric.detail}` : ""}`;
}
