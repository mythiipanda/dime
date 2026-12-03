"use client";

import { useMemo, useState } from "react";
import type { ShotZone } from "@/lib/dime-data";
import { SegmentedControl } from "../ds/SegmentedControl";

type MappedZone = ShotZone & { cx: number; cy: number; family: ZoneFamily };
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
      <circle cx={250} cy={52.5} r={7.5} />
      <path d="M30,0 L30,142 A237.5 237.5 0 0 0 470,142 L470,0" />
    </g>
  );
}

function zoneFamily(zone: ShotZone): ZoneFamily {
  const value = `${zone.zone ?? ""} ${zone.label ?? ""}`.toLowerCase();
  if (value.includes("restricted") || value.includes("rim")) return "rim";
  if (value.includes("paint")) return "paint";
  if (value.includes("mid")) return "midrange";
  if (value.includes("corner") || value.includes("break") || value.includes("three") || value.includes("3")) return "threes";
  return "other";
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
      cx: Math.max(15, Math.min(485, cx)),
      cy: Math.max(15, Math.min(455, cy)),
      family: zoneFamily(z),
    };
  });
}

function zoneName(zone: ShotZone, index: number) {
  return zone.label || zone.zone || `Zone ${index + 1}`;
}

function deltaText(delta?: number | null) {
  if (typeof delta !== "number") return "league delta unavailable";
  return `${delta > 0 ? "+" : ""}${delta.toFixed(1)} percentage points vs league`;
}

function zoneDescription(zone: MappedZone, index: number) {
  const makes = zone.makes !== undefined ? `${zone.makes}/${zone.att}` : `${zone.att} attempts`;
  return `${zoneName(zone, index)}: ${makes}, ${zone.pct.toFixed(1)} percent, ${deltaText(zone.delta)}`;
}

export default function ArtifactShotChart({
  zones,
  footnote,
}: {
  zones: ShotZone[];
  footnote?: string;
}) {
  const [family, setFamily] = useState<ZoneFamily | "all">("all");
  const [hovered, setHovered] = useState<number | null>(null);
  const mapped = useMemo(() => mapCoordinates(zones || []), [zones]);
  const available = useMemo(() => new Set(mapped.map((z) => z.family)), [mapped]);
  const activeFamily = family !== "all" && !available.has(family) ? "all" : family;
  const visible = activeFamily === "all" ? mapped : mapped.filter((z) => z.family === activeFamily);
  if (!zones || zones.length === 0) return null;
  const maxAtt = Math.max(...mapped.map((z) => z.att), 1);
  const hasDelta = mapped.some((z) => z.delta !== undefined);
  const filterOptions = FILTERS.filter((filter) => filter.id === "all" || available.has(filter.id)).map((filter) => filter.id);

  return (
    <div className="px-4 py-3">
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
      <svg viewBox="0 0 500 470" className="mx-auto w-full max-w-[420px]" role="img" aria-label={`Shot chart. ${visible.map(zoneDescription).join(" ")}`}>
        <rect x={0} y={0} width={500} height={470} fill="var(--surface)" />
        <Court />
        {visible.map((z, i) => {
          const originalIndex = mapped.indexOf(z);
          const r = 6 + Math.sqrt(z.att / maxAtt) * 11;
          const delta = typeof z.delta === "number" ? z.delta : undefined;
          const fill = delta === undefined ? "var(--ink)" : delta >= 2 ? "var(--green)" : delta <= -2 ? "var(--orange)" : "var(--ink)";
          const dimmed = hovered !== null && hovered !== i;
          const baseOpacity = delta === undefined ? 0.58 : 0.76;
          const short = zoneName(z, originalIndex).split(/[\s(]/)[0].slice(0, 8);
          return (
            <g
              key={`${zoneName(z, originalIndex)}-${i}`}
              onPointerEnter={() => setHovered(i)}
              onPointerLeave={() => setHovered(null)}
              style={{ cursor: "default", transition: "opacity 150ms var(--ease-out-strong, ease-out)" }}
              opacity={dimmed ? 0.4 : 1}
            >
              <title>{zoneDescription(z, originalIndex)}</title>
              <circle
                cx={z.cx}
                cy={z.cy}
                r={r}
                fill={fill}
                opacity={baseOpacity}
                stroke="var(--page)"
                strokeWidth={2}
              />
              {r >= 11 && (
                <text
                  x={z.cx}
                  y={z.cy + 3}
                  textAnchor="middle"
                  fontSize={10}
                  fontWeight={700}
                  fill="var(--page)"
                  style={{ pointerEvents: "none", userSelect: "none" }}
                >
                  {Math.round(z.pct)}
                </text>
              )}
              <text
                x={z.cx}
                y={z.cy + r + 11}
                textAnchor="middle"
                fontSize={10}
                fill="var(--ink-2)"
                style={{ pointerEvents: "none", userSelect: "none" }}
              >
                {short}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-meta text-ink-3">
        <span className="flex items-center gap-2">
          <span className="flex items-end gap-1.5" aria-hidden>
            <span className="rounded-md bg-ink" style={{ width: 7, height: 7 }} />
            <span className="rounded-md bg-ink" style={{ width: 11, height: 11 }} />
            <span className="rounded-md bg-ink" style={{ width: 15, height: 15 }} />
          </span>
          attempt volume
        </span>
        {hasDelta && (
          <span className="flex items-center gap-2">
            <span className="flex items-center gap-1.5" aria-hidden>
              <span className="rounded-md" style={{ width: 10, height: 10, background: "var(--orange)", opacity: 0.76 }} />
              <span className="rounded-md bg-ink" style={{ width: 10, height: 10, opacity: 0.58 }} />
              <span className="rounded-md" style={{ width: 10, height: 10, background: "var(--green)", opacity: 0.76 }} />
            </span>
            below / near / above league FG% (±2 pp)
          </span>
        )}
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[520px] text-meta">
          <caption className="sr-only">Shot zone accuracy and league comparison</caption>
          <thead>
            <tr className="text-left text-ink-3">
              <th className="py-1.5 pr-3 font-bold">Zone</th>
              <th className="py-1.5 pr-3 text-right font-bold">Shots</th>
              <th className="py-1.5 pr-3 text-right font-bold">FG%</th>
              {visible.some(z => typeof z.league_pct === "number") && <th className="py-1.5 pr-3 text-right font-bold">League</th>}
              {visible.some(z => typeof z.league_pct === "number") && <th className="py-1.5 text-right font-bold">Delta</th>}
            </tr>
          </thead>
          <tbody>
            {visible.map((z, i) => {
              const originalIndex = mapped.indexOf(z);
              return (
                <tr key={`${zoneName(z, originalIndex)}-row-${i}`}>
                  <td className="py-1.5 pr-3 text-ink">{zoneName(z, originalIndex)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums text-ink-2">{z.makes !== undefined ? `${z.makes}/${z.att}` : z.att}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums text-ink-2">{z.pct.toFixed(1)}%</td>
                  {visible.some(zone => typeof zone.league_pct === "number") && <td className="py-1.5 pr-3 text-right tabular-nums text-ink-2">{typeof z.league_pct === "number" ? `${z.league_pct.toFixed(1)}%` : "—"}</td>}
                  {visible.some(zone => typeof zone.league_pct === "number") && <td className={`py-1.5 text-right tabular-nums ${typeof z.delta === "number" && z.delta >= 2 ? "text-green" : typeof z.delta === "number" && z.delta <= -2 ? "text-orange" : "text-ink-2"}`}>
                    {typeof z.delta === "number" ? `${z.delta > 0 ? "+" : ""}${z.delta.toFixed(1)} pp` : "—"}
                  </td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {footnote && <div className="mt-2 text-meta text-ink-3">{footnote}</div>}
    </div>
  );
}
