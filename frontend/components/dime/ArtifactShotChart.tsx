"use client";

import { useMemo, useState } from "react";
import type { ShotZone } from "@/lib/dime-data";
import { SegmentedControl } from "../ds/SegmentedControl";
import { EvidenceFootnote } from "../ds/EvidenceFootnote";
import { formatSignedNumber } from "@/lib/numeric-semantics";

type MappedZone = ShotZone & { cx: number; cy: number; family: ZoneFamily; side: "L" | "R" | "C" };
type ZoneFamily = "rim" | "paint" | "midrange" | "threes" | "other";

const LINE = "color-mix(in oklch, var(--ink-3) 85%, var(--ink))";
const FILTERS: { id: ZoneFamily | "all"; label: string }[] = [
  { id: "all", label: "All zones" },
  { id: "rim", label: "Rim" },
  { id: "paint", label: "Paint" },
  { id: "midrange", label: "Mid-range" },
  { id: "threes", label: "Threes" },
];
const FILTER_LABELS = Object.fromEntries(FILTERS.map((filter) => [filter.id, filter.label])) as Record<ZoneFamily | "all", string>;

function Court() {
  return (
    <g fill="none" stroke={LINE} strokeWidth={1.5} strokeLinecap="round">
      <rect x={1} y={1} width={498} height={468} />
      <rect x={170} y={0} width={160} height={190} />
      <line x1={178} y1={42} x2={322} y2={42} strokeWidth={2} />
      <circle cx={250} cy={52.5} r={7.5} />
      <path d="M210,52.5 A40,40 0 0 0 290,52.5" />
      <path d="M190,190 A60,60 0 0 0 310,190" strokeDasharray="3 5" />
      <path d="M30,0 L30,142 A237.5 237.5 0 0 0 470,142 L470,0" />
    </g>
  );
}

function zoneFamily(zone: ShotZone): ZoneFamily {
  const raw = `${zone.zone ?? ""}`.toLowerCase();
  if (raw === "rim") return "rim";
  if (raw === "short_mid") return "paint";
  if (raw === "long_mid") return "midrange";
  if (raw === "corner_3" || raw === "atb_3") return "threes";
  const value = `${zone.zone ?? ""} ${zone.label ?? ""}`.toLowerCase();
  if (value.includes("restricted") || value.includes("rim")) return "rim";
  if (value.includes("paint")) return "paint";
  if (value.includes("mid")) return "midrange";
  if (value.includes("corner") || value.includes("break") || value.includes("three") || value.includes("3")) return "threes";
  return "other";
}

function zoneSide(zone: ShotZone): "L" | "R" | "C" {
  const value = `${zone.label ?? ""} ${zone.zone ?? ""}`.toLowerCase();
  if (/(?:^|[\s_-])l(?:$|[\s_-])/.test(value) || value.includes("left")) return "L";
  if (/(?:^|[\s_-])r(?:$|[\s_-])/.test(value) || value.includes("right")) return "R";
  return "C";
}

function isFeet(zones: ShotZone[]) {
  return zones.every((z) => Math.abs(z.x) <= 30 && z.y >= -5 && z.y <= 55);
}

function isNormalized(zones: ShotZone[]) {
  return zones.every((z) => z.x >= 0 && z.x <= 100 && z.y >= 0 && z.y <= 100);
}

function mapCoordinates(zones: ShotZone[]): MappedZone[] {
  const feet = isFeet(zones);
  const normalized = !feet && isNormalized(zones);
  return zones.map((z) => {
    const cx = feet ? 250 + z.x * 10 : normalized ? z.x * 5 : 250 + z.x;
    const cy = feet || !normalized ? 52.5 + z.y * (feet ? 10 : 1) : z.y * 4.7;
    return {
      ...z,
      cx: Math.max(18, Math.min(482, cx)),
      cy: Math.max(18, Math.min(452, cy)),
      family: zoneFamily(z),
      side: zoneSide(z),
    };
  });
}

function zoneName(zone: MappedZone, index: number) {
  const side = zone.side === "L" ? "Left" : zone.side === "R" ? "Right" : "";
  if (zone.family === "rim") return "Rim";
  if (zone.family === "paint") return side ? `${side} paint` : "Paint";
  if (zone.family === "midrange") return side ? `${side} midrange` : "Midrange";
  const raw = `${zone.zone ?? ""} ${zone.label ?? ""}`.toLowerCase();
  if (raw.includes("corner")) return side ? `${side} corner three` : "Corner three";
  if (raw.includes("break") || raw.includes("atb") || raw.includes("three") || raw.includes("3")) {
    if (!side) return "Above-break three";
    return zone.side === "C" ? "Top three" : `${side} wing three`;
  }
  return zone.label || zone.zone || `Zone ${index + 1}`;
}

function zoneCode(zone: MappedZone) {
  const side = zone.side === "C" ? "" : zone.side;
  if (zone.family === "rim") return "RIM";
  if (zone.family === "paint") return `PNT${side}`;
  if (zone.family === "midrange") return `MID${side}`;
  const raw = `${zone.zone ?? ""} ${zone.label ?? ""}`.toLowerCase();
  if (raw.includes("corner")) return `C3${side}`;
  return zone.side === "C" ? "TOP3" : `W3${side}`;
}

function formatPct(value: number) {
  return value.toFixed(1).replace(/\.0$/, "");
}

function signedDelta(delta: number) {
  return formatSignedNumber(delta, 1);
}

function deltaText(delta?: number | null) {
  if (typeof delta !== "number") return "league delta unavailable";
  return `${signedDelta(delta)} percentage points vs league`;
}

function zoneDescription(zone: MappedZone, index: number) {
  const makes = zone.makes !== undefined ? `${zone.makes}/${zone.att}` : `${zone.att} attempts`;
  return `${zoneName(zone, index)}: ${makes}, ${zone.pct.toFixed(1)} percent, ${deltaText(zone.delta)}`;
}

function hexPoints(cx: number, cy: number, r: number) {
  return Array.from({ length: 6 }, (_, index) => {
    const angle = (-90 + index * 60) * Math.PI / 180;
    return `${(cx + Math.cos(angle) * r).toFixed(2)},${(cy + Math.sin(angle) * r).toFixed(2)}`;
  }).join(" ");
}

type LabelBox = { x0: number; y0: number; x1: number; y1: number };

function boxesOverlap(a: LabelBox, b: LabelBox, pad: number) {
  return a.x0 - pad < b.x1 && a.x1 + pad > b.x0 && a.y0 - pad < b.y1 && a.y1 + pad > b.y0;
}

function measureLabel(text: string, fontSize: number) {
  return text.length * fontSize * 0.62;
}

function centeredBox(cx: number, cy: number, width: number, fontSize: number): LabelBox {
  return { x0: cx - width / 2, y0: cy - fontSize * 0.75, x1: cx + width / 2, y1: cy + fontSize * 0.25 };
}

type ZoneLabelPlan = {
  pct?: { x: number; y: number; anchor: "middle" | "start" | "end" };
  code?: { x: number; y: number };
  delta?: { x: number; y: number };
};

function planZoneLabels(zones: (MappedZone & { r: number })[]): Map<number, ZoneLabelPlan> {
  const plans = new Map<number, ZoneLabelPlan>();
  const placed: LabelBox[] = [];
  const fontSize = 12;
  const claim = (box: LabelBox) => {
    if (placed.some(other => boxesOverlap(box, other, 7))) return false;
    placed.push(box);
    return true;
  };
  const order = zones.map((z, index) => ({ z, index })).sort((a, b) => b.z.r - a.z.r);
  for (const { z, index } of order) {
    const plan: ZoneLabelPlan = {};
    const pctText = formatPct(z.pct);
    const pctWidth = measureLabel(pctText, fontSize);
    const interiorWidth = 1.6 * z.r - 6;
    const inside = interiorWidth >= pctWidth && z.r >= 15;
    if (inside) {
      const box = centeredBox(z.cx, z.cy + 4, pctWidth, fontSize);
      if (claim(box)) plan.pct = { x: z.cx, y: z.cy + 4, anchor: "middle" };
    }
    if (inside && z.r >= 22) {
      const code = zoneCode(z);
      const codeWidth = measureLabel(code, fontSize);
      if (interiorWidth >= codeWidth) {
        const y = z.cy - z.r * 0.42;
        const box = centeredBox(z.cx, y, codeWidth, fontSize);
        if (claim(box)) plan.code = { x: z.cx, y };
      }
    }
    if (typeof z.delta === "number") {
      const deltaTextValue = signedDelta(z.delta);
      const deltaWidth = measureLabel(deltaTextValue, fontSize);
      const y = z.cy + z.r + 13;
      if (y + fontSize * 0.25 <= 466) {
        const box = centeredBox(z.cx, y, deltaWidth, fontSize);
        if (claim(box)) plan.delta = { x: z.cx, y };
      }
    }
    plans.set(index, plan);
  }
  return plans;
}

function efficiencyFill(delta: number | null | undefined) {
  if (typeof delta !== "number") return "var(--ink-3)";
  const intensity = Math.round(Math.min(1, Math.abs(delta) / 8) * 100);
  if (intensity < 12) return "var(--ink-3)";
  const hue = delta >= 0 ? "var(--accent)" : "var(--orange)";
  return `color-mix(in oklch, ${hue} ${intensity}%, var(--ink-3))`;
}

function HexSwatch({ size, fill }: { size: number; fill: string }) {
  return <svg width={size + 4} height={size + 4} viewBox="0 0 20 20" aria-hidden="true" className="shrink-0">
    <polygon points={hexPoints(10, 10, size / 2)} fill={fill} opacity={0.82} />
  </svg>;
}

export function shotZoneName(zone: ShotZone, index = 0) {
  const mappedZone = { ...zone, cx: 0, cy: 0, family: zoneFamily(zone), side: zoneSide(zone) };
  return zoneName(mappedZone, index);
}

export function ShotChartLegend() {
  return (
    <div className="space-y-2 text-meta text-ink-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>FG% vs league average</span>
        <span className="flex items-center gap-1.5">
          <HexSwatch size={11} fill="color-mix(in oklch, var(--accent) 80%, var(--ink-3))" />
          above
        </span>
        <span className="flex items-center gap-1.5">
          <HexSwatch size={11} fill="color-mix(in oklch, var(--orange) 80%, var(--ink-3))" />
          below
        </span>
        <span>gray is even; saturation is distance from average</span>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="flex items-center gap-2">
          <span className="flex items-end gap-1" aria-hidden>
            <HexSwatch size={7} fill="var(--ink-3)" />
            <HexSwatch size={11} fill="var(--ink-3)" />
            <HexSwatch size={15} fill="var(--ink-3)" />
          </span>
          Hex area is attempt volume
        </span>
        <span>Hexes are region aggregates at mean shot locations</span>
      </div>
    </div>
  );
}

export default function ArtifactShotChart({
  zones,
  footnote,
  hideLegend,
  hideTable,
}: {
  zones: ShotZone[];
  footnote?: string;
  hideLegend?: boolean;
  hideTable?: boolean;
}) {
  const [family, setFamily] = useState<ZoneFamily | "all">("all");
  const [hovered, setHovered] = useState<number | null>(null);
  const mapped = useMemo(() => mapCoordinates(zones || []), [zones]);
  const available = useMemo(() => new Set(mapped.map((z) => z.family)), [mapped]);
  const activeFamily = family !== "all" && !available.has(family) ? "all" : family;
  const visible = activeFamily === "all" ? mapped : mapped.filter((z) => z.family === activeFamily);
  if (!zones || zones.length === 0) return null;
  const maxAtt = Math.max(...mapped.map((z) => z.att), 1);
  const totalAtt = Math.max(1, mapped.reduce((sum, z) => sum + z.att, 0));
  const filterOptions = FILTERS.filter((filter) => filter.id === "all" || available.has(filter.id)).map((filter) => filter.id);
  const reliable = visible.filter((z) => typeof z.delta === "number" && z.att >= 10);
  const smallSampleExcluded = visible.some((z) => typeof z.delta === "number" && z.att < 10);
  const best = reliable.length ? reliable.reduce((winner, z) => (z.delta ?? -Infinity) > (winner.delta ?? -Infinity) ? z : winner, reliable[0]) : null;
  const worst = reliable.length ? reliable.reduce((winner, z) => (z.delta ?? Infinity) < (winner.delta ?? Infinity) ? z : winner, reliable[0]) : null;
  const zoneRadii = new Map(visible.map(z => [z, 13 + Math.sqrt(z.att / maxAtt) * 16]));
  const labelPlans = planZoneLabels(visible.map(z => ({ ...z, r: zoneRadii.get(z) ?? 13 })));

  return (
    <div className="px-3 py-2">
      {available.size > 1 && (
        <SegmentedControl
          className="mb-3"
          options={filterOptions}
          value={activeFamily}
          onChange={setFamily}
          label="Shot zone filter"
          labels={FILTER_LABELS}
        />
      )}
      <svg viewBox="0 0 500 470" className="mx-auto w-full max-w-[540px]" role="img" aria-label={`Shot chart. ${visible.map(zoneDescription).join(" ")}`}>
        <rect x={0} y={0} width={500} height={470} fill="var(--surface)" />
        <Court />
        {visible.map((z, i) => {
          const originalIndex = mapped.indexOf(z);
          const r = zoneRadii.get(z) ?? 13;
          const plan = labelPlans.get(i);
          const fill = efficiencyFill(z.delta);
          const dimmed = hovered !== null && hovered !== i;
          const smallSample = z.att < 10;
          const opacity = smallSample ? 0.38 : 0.78;
          return (
            <g
              key={`${zoneName(z, originalIndex)}-${i}`}
              onPointerEnter={() => setHovered(i)}
              onPointerLeave={() => setHovered(null)}
              style={{ cursor: "default", transition: "opacity 150ms var(--ease-out-strong, ease-out)" }}
              opacity={dimmed ? 0.32 : 1}
            >
              <title>{zoneDescription(z, originalIndex)}</title>
              <polygon
                points={hexPoints(z.cx, z.cy, r)}
                fill={fill}
                opacity={opacity}
                stroke={fill}
                strokeWidth={smallSample ? 1.25 : 2}
                strokeDasharray={smallSample ? "3 3" : undefined}
                strokeLinejoin="round"
              />
              {plan?.code && (
                <text x={plan.code.x} y={plan.code.y} textAnchor="middle" fontSize={12} fontWeight={700} fill="var(--ink)" stroke="var(--surface)" strokeWidth={3} paintOrder="stroke" style={{ pointerEvents: "none", userSelect: "none" }}>
                  {zoneCode(z)}
                </text>
              )}
              {plan?.pct && (
                <text x={plan.pct.x} y={plan.pct.y} textAnchor={plan.pct.anchor} fontSize={12} fontWeight={700} fill="var(--ink)" stroke="var(--surface)" strokeWidth={3.5} paintOrder="stroke" style={{ pointerEvents: "none", userSelect: "none" }}>
                  {formatPct(z.pct)}
                </text>
              )}
              {plan?.delta && typeof z.delta === "number" && (
                <text x={plan.delta.x} y={plan.delta.y} textAnchor="middle" fontSize={12} fontWeight={Math.abs(z.delta) >= 2 ? 700 : 400} fill={Math.abs(z.delta) >= 2 ? "var(--ink)" : "var(--ink-2)"} stroke="var(--surface)" strokeWidth={3.5} paintOrder="stroke" style={{ pointerEvents: "none", userSelect: "none" }}>
                  {signedDelta(z.delta)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {best && worst && best !== worst && (
        <p className="mt-2 break-words text-meta leading-relaxed text-ink-2">
          Highest league delta{smallSampleExcluded ? " (10+ attempts)" : ""}: {zoneName(best, mapped.indexOf(best))} {signedDelta(best.delta ?? 0)} pp. Lowest: {zoneName(worst, mapped.indexOf(worst))} {signedDelta(worst.delta ?? 0)} pp.
        </p>
      )}
      {!hideLegend && <div className="mt-3"><ShotChartLegend /></div>}
      {!hideTable && <div className="mt-3 overflow-x-auto" role="region" aria-label="Shot zone data" tabIndex={0}>
        <table className="w-full min-w-[540px] whitespace-nowrap text-meta">
          <caption className="sr-only">Shot zone accuracy, volume share and league comparison</caption>
          <thead>
            <tr className="text-left text-ink-3">
              <th className="py-1.5 pr-3 font-bold">Zone</th>
              <th className="py-1.5 pr-3 text-right font-bold">Shots</th>
              <th className="py-1.5 pr-3 text-right font-bold">Share</th>
              <th className="py-1.5 pr-3 text-right font-bold">FG%</th>
              {visible.some(z => typeof z.league_pct === "number") && <th className="py-1.5 pr-3 text-right font-bold">League</th>}
              {visible.some(z => typeof z.delta === "number") && <th className="py-1.5 text-right font-bold">Delta</th>}
            </tr>
          </thead>
          <tbody>
            {visible.map((z, i) => {
              const originalIndex = mapped.indexOf(z);
              return (
                <tr key={`${zoneName(z, originalIndex)}-row-${i}`}>
                  <td className="py-1.5 pr-3 text-ink">{zoneName(z, originalIndex)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums text-ink-2">{z.makes !== undefined ? `${z.makes}/${z.att}` : z.att}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums text-ink-2">{(100 * z.att / totalAtt).toFixed(1)}%</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums text-ink-2">{z.pct.toFixed(1)}%</td>
                  {visible.some(zone => typeof zone.league_pct === "number") && <td className="py-1.5 pr-3 text-right tabular-nums text-ink-2">{typeof z.league_pct === "number" ? `${z.league_pct.toFixed(1)}%` : "—"}</td>}
                  {visible.some(zone => typeof zone.delta === "number") && <td className={`py-1.5 text-right tabular-nums ${typeof z.delta === "number" && Math.abs(z.delta) >= 2 ? "font-medium text-ink" : "text-ink-2"}`}>
                    {typeof z.delta === "number" ? `${signedDelta(z.delta)} pp` : "—"}
                  </td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>}
      {footnote && <EvidenceFootnote text={footnote} />}
    </div>
  );
}
