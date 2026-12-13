import { extendTailwindMerge } from "tailwind-merge";
import { formatSignedNumber } from "@/lib/numeric-semantics";
import { surfaceTeamColor } from "@/lib/team-colors";
import type { PackTeam } from "./scout-data";

const cx = extendTailwindMerge({ extend: { classGroups: { "font-size": [{ text: ["meta", "ui", "body", "title"] }] } } });

export function formatSigned(value: number) {
  return formatSignedNumber(value, 1);
}

export function TeamColorDot({ abbrev, className }: { abbrev?: string; className?: string }) {
  return <span aria-hidden="true" className={cx("inline-block size-2 rounded-full", className)} style={{ backgroundColor: surfaceTeamColor(abbrev) ?? "var(--ink-3)" }} />;
}

export function edgeLeader(a: PackTeam, b: PackTeam) {
  if (typeof a.net_rating !== "number" || typeof b.net_rating !== "number") return null;
  const signedDelta = Math.round((a.net_rating - b.net_rating) * 10) / 10;
  if (signedDelta === 0) return { tied: true, delta: 0, leader: null };
  const leader = signedDelta > 0 ? a : b;
  return { tied: false, delta: Math.abs(signedDelta), leader };
}

function netRating(side: PackTeam): number | null {
  return typeof side.net_rating === "number" && Number.isFinite(side.net_rating) ? side.net_rating : null;
}

const EDGE_DOMAIN = [-10, 10] as const;
const HALF_TICK = 5;

function edgePosition(value: number, domain: readonly [number, number]) {
  const [min, max] = domain;
  return ((Math.min(max, Math.max(min, value)) - min) / (max - min)) * 100;
}

function scaleAnchorClass(position: number) {
  if (position < 12) return "translate-x-0";
  if (position > 88) return "-translate-x-full";
  return "-translate-x-1/2";
}

type EdgeScalePoint = {
  side: PackTeam;
  value: number;
  position: number;
  placement: "above" | "below";
};

function EdgeScaleLabel({ point }: { point: EdgeScalePoint }) {
  return (
    <span
      className={cx("absolute whitespace-nowrap leading-5", point.placement === "above" ? "top-0" : "top-[3.5rem]", scaleAnchorClass(point.position))}
      style={{ left: `${point.position}%` }}
    >
      <span className="inline-flex items-center gap-1.5 text-ui font-bold text-ink">
        <TeamColorDot abbrev={point.side.abbrev} />
        {point.side.abbrev}
        <span className="tabular-nums">{formatSigned(point.value)}</span>
        {point.side.net_rank != null ? <span className="text-meta font-normal leading-4 text-ink-3">#{point.side.net_rank}</span> : null}
      </span>
    </span>
  );
}

function EdgeMarker({ point }: { point: EdgeScalePoint }) {
  return (
    <span
      aria-hidden="true"
      className="absolute top-8 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface"
      style={{ left: `${point.position}%`, backgroundColor: surfaceTeamColor(point.side.abbrev) ?? "var(--ink)" }}
    />
  );
}

export function EdgeScale({ a, b }: { a: PackTeam; b: PackTeam }) {
  const aValue = netRating(a);
  const bValue = netRating(b);
  if (aValue == null || bValue == null) return null;
  const domain = EDGE_DOMAIN;
  const zeroPosition = edgePosition(0, domain);
  const aPosition = edgePosition(aValue, domain);
  const bPosition = edgePosition(bValue, domain);
  const points: EdgeScalePoint[] = [
    { side: a, value: aValue, position: aPosition, placement: "above" },
    { side: b, value: bValue, position: bPosition, placement: "below" },
  ];
  const low = Math.min(aPosition, bPosition);
  const width = Math.abs(aPosition - bPosition);
  const halfTicks = [-HALF_TICK, HALF_TICK].map((tick) => edgePosition(tick, domain));
  const edge = edgeLeader(a, b);
  const leader = edge?.tied ? null : edge?.leader;
  const outcome = !edge || edge.tied ? "The ratings are even." : `${leader?.abbrev ?? "The leader"} leads by ${edge.delta.toFixed(1)} points per 100 possessions.`;
  const ariaLabel = `Net rating comparison on a league-wide scale from ${formatSignedNumber(domain[0], 0)} to ${formatSignedNumber(domain[1], 0)} points per 100 possessions. Zero is league average. ${a.abbrev} ${formatSigned(aValue)}, ${b.abbrev} ${formatSigned(bValue)}. ${outcome}`;
  return (
    <div className="relative mt-4 h-20 max-w-xl" role="img" aria-label={ariaLabel}>
      {points.map((point) => <EdgeScaleLabel key={point.side.abbrev ?? point.placement} point={point} />)}
      <span aria-hidden="true" className="absolute inset-x-0 top-8 h-px bg-line-strong" />
      <span aria-hidden="true" className="absolute left-0 top-7 h-2 w-px bg-line-strong" />
      <span aria-hidden="true" className="absolute right-0 top-7 h-2 w-px bg-line-strong" />
      {halfTicks.map((position) => (
        <span key={position} aria-hidden="true" className="absolute top-7 h-2 w-px -translate-x-1/2 bg-line-strong" style={{ left: `${position}%` }} />
      ))}
      {width > 0 ? <span aria-hidden="true" className="absolute top-8 h-[3px] -translate-y-1/2 rounded-full bg-ink-2" style={{ left: `${low}%`, width: `${width}%` }} /> : null}
      <span aria-hidden="true" className="absolute top-6 h-3.5 w-[2px] -translate-x-1/2 bg-ink-2" style={{ left: `${zeroPosition}%` }} />
      {points.map((point) => <EdgeMarker key={`marker-${point.side.abbrev ?? point.placement}`} point={point} />)}
      <span aria-hidden="true" className="absolute left-0 top-10 text-meta tabular-nums leading-4 text-ink-3">{formatSignedNumber(domain[0], 0)}</span>
      <span aria-hidden="true" className={cx("absolute top-10 text-meta tabular-nums leading-4 text-ink-3", scaleAnchorClass(zeroPosition))} style={{ left: `${zeroPosition}%` }}>0</span>
      <span aria-hidden="true" className="absolute right-0 top-10 text-meta tabular-nums leading-4 text-ink-3">{formatSignedNumber(domain[1], 0)}</span>
    </div>
  );
}
