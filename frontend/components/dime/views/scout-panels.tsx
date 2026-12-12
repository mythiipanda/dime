import { Fragment, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { DataBar, DataBarScale, type DataBarDomain } from "@/components/ds/DataBar";
import { Button } from "@/components/ds/Button";
import { DataState } from "@/components/ds/DataState";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NBA_TEAM_ABBRS } from "@/lib/teams";
import { cn } from "@/lib/utils";
import { formatFactorValue } from "@/lib/four-factors";
import { formatSignedNumber } from "@/lib/numeric-semantics";
import { teamColor } from "@/lib/team-colors";
import type { Dossier, FormGame, LineupRow, PackTeam, RotationPlayer, ScoutModel, Section, ShotZone } from "./scout-data";

const tableHeadCell = "border-b border-line-strong py-2 pr-3 text-left align-bottom text-meta font-bold text-ink-3 last:pr-0";
const tableHeadNumeric = cn(tableHeadCell, "text-right tabular-nums");
const tableCell = "border-b border-line py-2 pr-3 text-left align-middle text-ui text-ink-2 last:pr-0";
const tableNumeric = cn(tableCell, "text-right tabular-nums text-ink");
const matchupSelectClass = "h-full w-full cursor-pointer appearance-none rounded-full bg-transparent pl-8 pr-7 text-ui font-bold text-ink outline-none transition-colors duration-150 hover:bg-field focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink";
const MACHINE_NOISE_PATTERN = /[{}\[\]<>]|\b(?:warehouse|duckdb|sql|payload|traceback)\b|\b[a-z]+_[a-z0-9_]+\b/i;

function compactDate(value?: string) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function truncateAtWord(text: string, limit: number) {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const lastSpace = cut.lastIndexOf(" ");
  const end = lastSpace > limit * 0.6 ? lastSpace : limit;
  return `${cut.slice(0, end).trimEnd()}…`;
}

function compactMatchup(matchup: string, team: string) {
  const prefix = `${team} `;
  return matchup.startsWith(prefix) ? matchup.slice(prefix.length) : matchup;
}

function pct1(value: number) {
  return `${(value * 100).toFixed(1)}%`;
}

function formatSigned(value: number) {
  return formatSignedNumber(value, 1);
}

const STALE_SECTION_MS = 14 * 24 * 60 * 60 * 1000;

function sectionTime(asOf?: string): number | null {
  if (!asOf) return null;
  const time = Date.parse(asOf);
  return Number.isNaN(time) ? null : time;
}

function dossierFreshness(sections: Record<string, Section> | undefined) {
  const entries = Object.entries(sections ?? {});
  const times = entries.map(([, section]) => sectionTime(section?.as_of)).filter((time): time is number => time != null);
  const canonicalTime = times.length > 0 ? Math.max(...times) : null;
  const canonicalEntry = entries.find(([, section]) => sectionTime(section?.as_of) === canonicalTime);
  const staleKeys = new Set(
    canonicalTime == null
      ? []
      : entries
          .filter(([, section]) => {
            const time = sectionTime(section?.as_of);
            return time != null && canonicalTime - time > STALE_SECTION_MS;
          })
          .map(([key]) => key),
  );
  return { canonicalAsOf: canonicalEntry?.[1]?.as_of ?? null, staleKeys };
}

function FreshnessNote({ asOf, stale }: { asOf?: string; stale?: boolean }) {
  const date = asOf ? compactDate(asOf) : null;
  if (!date) return null;
  return (
    <span className={cn("inline-flex max-w-full items-center gap-1.5 whitespace-nowrap text-meta font-normal leading-5 tabular-nums", stale ? "text-orange" : "text-ink-3")}>
      {stale ? <span className="size-1.5 shrink-0 rounded-full bg-orange" aria-hidden="true" /> : null}
      {stale ? `Older data · ${date}` : `Data as of ${date}`}
    </span>
  );
}

function SectionShell({ title, asOf, stale, error, children, className }: { title: string; asOf?: string; stale?: boolean; error?: string | null; children: ReactNode; className?: string }) {
  return (
    <section className={cn("min-w-0", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line pb-2.5">
        <div className="min-w-0">
          <h2 className="font-head text-lg font-semibold tracking-tight text-ink" style={{ wordSpacing: "0.12em" }}>{title}</h2>
        </div>
        <FreshnessNote asOf={asOf} stale={stale} />
      </div>
      {error ? (
        <DataState tone="error" label={error} className="mt-5" />
      ) : (
        <div className="mt-5">{children}</div>
      )}
    </section>
  );
}

function DataTable({ label, children, className, widthClassName = "w-full" }: { label: string; children: ReactNode; className?: string; widthClassName?: string }) {
  return (
    <div className="min-w-0 overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent-ink" role="region" aria-label={label} tabIndex={0}>
      <table className={cn(widthClassName, "border-collapse", className)}>{children}</table>
    </div>
  );
}

function userFacingSectionMessage(message: string | null | undefined) {
  const trimmed = message?.trim();
  if (!trimmed || MACHINE_NOISE_PATTERN.test(trimmed)) return null;
  return truncateAtWord(trimmed, 160);
}

function sectionError(section: Section | undefined, missing: boolean): string | null {
  if (!missing) return null;
  return userFacingSectionMessage(section?.error) ?? userFacingSectionMessage(section?.note) ?? "not available";
}

const FACTOR_LABELS = {
  efg_pct: "eFG%",
  tov_pct: "TOV%",
  oreb_pct: "OREB%",
  ftr: "FTr",
} as const;
type FactorKey = keyof typeof FACTOR_LABELS;
type FactorDirection = "high" | "low";
const FACTOR_KEYS = Object.keys(FACTOR_LABELS) as FactorKey[];

const FACTOR_OFFENSE_DIRECTIONS: Record<FactorKey, FactorDirection> = {
  efg_pct: "high",
  tov_pct: "low",
  oreb_pct: "high",
  ftr: "high",
};

function GamesTable({ games, team, label }: { games: FormGame[]; team: string; label: string }) {
  return (
    <DataTable label={label}>
      <thead>
        <tr>
          <th scope="col" className={tableHeadCell}>Date</th>
          <th scope="col" className={tableHeadCell}>Game</th>
          <th scope="col" className={tableHeadNumeric}>Result</th>
        </tr>
      </thead>
      <tbody>
        {games.map((game, index) => (
          <tr key={`${game.date}-${game.matchup}-${index}`}>
            <td className={cn(tableCell, "w-12 whitespace-nowrap text-meta tabular-nums text-ink-3")}>{compactDate(game.date) ?? "-"}</td>
            <td className={cn(tableCell, "min-w-0 text-ink")}>{compactMatchup(game.matchup, team)}</td>
            <td className={cn(tableNumeric, "whitespace-nowrap")}>
              <span className={game.wl === "W" ? "font-bold text-ink" : "text-ink-3"}>{game.wl}</span> {game.pts ?? "-"}-{game.opp_pts ?? "-"}
            </td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}

function finiteFactor(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function directionalFactorDelta(key: FactorKey, offense: number | null, defense: number | null) {
  if (offense == null || defense == null) return null;
  const delta = FACTOR_OFFENSE_DIRECTIONS[key] === "high" ? offense - defense : defense - offense;
  return delta * 100;
}

function factorGapLabel(delta: number | null) {
  if (delta == null) return "-";
  const rounded = Math.round(delta * 10) / 10;
  if (rounded === 0) return "Even";
  return formatSigned(rounded);
}

function factorSummary(label: string, offense: number | null, defense: number | null, delta: number | null) {
  const base = `${label}: offense ${formatFactorValue(offense)}, defense ${formatFactorValue(defense)}`;
  if (delta == null) return `${base}; difference unavailable`;
  const rounded = Math.round(delta * 10) / 10;
  if (rounded === 0) return `${base}; offense and defense are even`;
  return `${base}; ${rounded > 0 ? "offense" : "defense"} stronger by ${Math.abs(rounded).toFixed(1)} percentage points`;
}

const FACTOR_GRID = "grid-cols-[3rem_3.25rem_minmax(2.5rem,1fr)_3.25rem_2.75rem] sm:grid-cols-[3.5rem_3.75rem_minmax(4rem,1fr)_3.75rem_3rem]";

function FactorsComparison({ factors, team }: { factors: NonNullable<ScoutModel["factors"]>; team?: string }) {
  const { offense, defense } = factors;
  const rows = FACTOR_KEYS.map((key) => {
    const off = finiteFactor(offense[key]);
    const def = finiteFactor(defense[key]);
    return { key, label: FACTOR_LABELS[key], offense: off, defense: def, delta: directionalFactorDelta(key, off, def) };
  });
  const largestDelta = rows.reduce((largest, row) => Math.max(largest, Math.abs(row.delta ?? 0)), 0);
  const limit = Math.max(5, Math.ceil(largestDelta * 1.25));
  const domain: DataBarDomain = [-limit, limit];
  return (
    <div role="group" aria-label={`Four factors${team ? ` for ${team}` : ""} on defense and offense, with the gap between the two`}>
      <div className="grid gap-y-2.5">
        <div className={cn("grid items-end gap-x-2 sm:gap-x-3", FACTOR_GRID)}>
          <span className="text-meta font-bold leading-none text-ink-3">Factor</span>
          <span className="text-right text-meta font-bold leading-none text-ink-3">Defense</span>
          <span className="min-w-0">
            <DataBarScale domain={domain} signed showMidpoint={false} format={(value) => formatSignedNumber(value, 0)} unit="pp" className="w-full" />
          </span>
          <span className="text-right text-meta font-bold leading-none text-ink-3">Offense</span>
          <span className="text-right text-meta font-bold leading-none text-ink-3">Gap</span>
        </div>
        {rows.map((row) => (
          <div key={row.key} className={cn("grid items-center gap-x-2 sm:gap-x-3", FACTOR_GRID)}>
            <span className="text-ui text-ink">{row.label}</span>
            <span className="text-right text-ui tabular-nums text-ink-2">{formatFactorValue(row.defense)}</span>
            <span className="min-w-0 py-1">
              <DataBar
                value={row.delta}
                domain={domain}
                signed
                tone="ink"
                size="dense"
                trackClassName="h-1.5 bg-line"
                baselineClassName="w-[2px] -translate-x-1/2"
                labelPosition="hidden"
                className="w-full"
                ariaLabel={factorSummary(row.label, row.offense, row.defense, row.delta)}
              />
            </span>
            <span className="text-right text-ui tabular-nums text-ink-2">{formatFactorValue(row.offense)}</span>
            <span className="text-right text-ui tabular-nums text-ink">{factorGapLabel(row.delta)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function rotationNumber(value: unknown) {
  return typeof value === "number" ? value : null;
}

export function TeamColorDot({ abbrev, className }: { abbrev?: string; className?: string }) {
  const color = teamColor(abbrev);
  if (!color) return null;
  return <span className={cn("pointer-events-none inline-block size-2.5 shrink-0 rounded-full", className)} style={{ backgroundColor: color }} aria-hidden="true" />;
}

function RatingHeadCell({ label, className }: { label: string; className?: string }) {
  return (
    <th scope="col" className={cn("whitespace-nowrap px-2 pb-2 text-right align-bottom text-meta font-bold text-ink-2 last:pr-0", className)}>
      {label}
    </th>
  );
}

function edgeLeader(a: PackTeam, b: PackTeam) {
  if (typeof a.net_rating !== "number" || typeof b.net_rating !== "number") return null;
  const signedDelta = Math.round((a.net_rating - b.net_rating) * 10) / 10;
  if (signedDelta === 0) return { tied: true, delta: 0, leader: null };
  const leader = signedDelta > 0 ? a : b;
  return { tied: false, delta: Math.abs(signedDelta), leader };
}

function netRating(side: PackTeam) {
  return typeof side.net_rating === "number" ? side.net_rating : null;
}

function edgeAxisLead(a: PackTeam, b: PackTeam) {
  const edge = edgeLeader(a, b);
  if (!edge) return null;
  if (edge.tied || !edge.leader) return { tied: true, text: "Even", abbrev: null as string | null };
  return { tied: false, text: `${edge.leader.abbrev} ${formatSigned(edge.delta)}`, abbrev: edge.leader.abbrev };
}

function EdgeAxis({ a, b }: { a: PackTeam; b: PackTeam }) {
  const values = [netRating(a), netRating(b)];
  if (values.some((value) => value == null)) return null;
  const maxAbs = Math.max(...values.map((value) => Math.abs(value ?? 0)));
  const limit = Math.max(4, Math.ceil(maxAbs + 1));
  const domain: DataBarDomain = [-limit, limit];
  const lead = edgeAxisLead(a, b);
  const sides = [a, b];
  const ariaSummary = sides
    .map((side) => `${side.abbrev} net rating ${formatSigned(netRating(side) ?? 0)} per 100 possessions`)
    .join(", ");
  return (
    <div className="flex w-full min-w-0 flex-col justify-center" role="group" aria-label={`Net rating comparison on a league scale. ${ariaSummary}`}>
      {lead ? (
        <div className="flex items-center gap-2">
          {lead.abbrev ? <TeamColorDot abbrev={lead.abbrev} className="size-2.5" /> : null}
          <span className="text-ui font-bold tabular-nums text-ink">{lead.text}</span>
          <span className="text-meta text-ink-3">per 100 possessions</span>
        </div>
      ) : null}
      <div className="relative mt-2 h-[4.5rem]" aria-hidden="true">
        <span className="absolute inset-x-0 top-1/2 h-px bg-line-strong" />
        <span className="absolute left-0 top-1/2 h-2 w-px -translate-y-1/2 bg-line-strong" />
        <span className="absolute right-0 top-1/2 h-2 w-px -translate-y-1/2 bg-line-strong" />
        <span className="absolute left-1/2 top-1/2 h-2.5 w-[2px] -translate-x-1/2 -translate-y-1/2 bg-ink-3" />
        {sides.map((side, index) => {
          const value = netRating(side) ?? 0;
          const position = domainPosition(value, domain);
          const anchor = position > 82 ? "-translate-x-full" : position < 12 ? "" : "-translate-x-1/2";
          const color = teamColor(side.abbrev);
          return (
            <Fragment key={side.abbrev}>
              <span
                className={cn("absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface", !color && "bg-ink")}
                style={{ left: `${position}%`, backgroundColor: color ?? undefined }}
              />
              <span
                className={cn(
                  "absolute whitespace-nowrap text-meta leading-none tabular-nums",
                  anchor,
                  index === 0 ? "bottom-[calc(50%+0.75rem)]" : "top-[calc(50%+0.75rem)]",
                )}
                style={{ left: `${position}%` }}
              >
                <span className="font-bold text-ink">{side.abbrev} {formatSigned(value)}</span>
                {side.net_rank != null ? <span className="ml-1 text-ink-3">#{side.net_rank}</span> : null}
              </span>
            </Fragment>
          );
        })}
      </div>
      <div className="relative h-4 text-meta leading-none tabular-nums text-ink-3" aria-hidden="true">
        <span className="absolute left-0">{formatSignedNumber(-limit, 0)}</span>
        <span className="absolute left-1/2 -translate-x-1/2">0</span>
        <span className="absolute right-0">{formatSignedNumber(limit, 0)}</span>
      </div>
    </div>
  );
}

function EdgeComparisonTable({ a, b }: { a: PackTeam; b: PackTeam }) {
  return (
    <DataTable label="Team comparison" className="tabular-nums" widthClassName="w-full max-w-[24rem] table-fixed">
      <colgroup>
        <col className="w-16" />
        <col />
        <col />
        <col />
      </colgroup>
      <thead>
        <tr>
          <th scope="col" rowSpan={2} className="pb-2 pr-2 text-left align-bottom"><span className="sr-only">Team</span></th>
          <th colSpan={3} className="pb-1 pl-2 text-center text-meta font-normal leading-none text-ink-3">per 100</th>
        </tr>
        <tr>
          <RatingHeadCell label="Net" className="text-ink" />
          <RatingHeadCell label="Offense" />
          <RatingHeadCell label="Defense" />
        </tr>
      </thead>
      <tbody>
        {[a, b].map((side) => (
          <tr key={side.abbrev} className="border-t border-line">
            <th scope="row" className="py-2.5 pr-2 text-left align-top">
              <span className="flex items-center gap-1.5 whitespace-nowrap text-ui font-bold text-ink">
                <TeamColorDot abbrev={side.abbrev} />
                {side.abbrev}
              </span>
            </th>
            <td className="whitespace-nowrap px-2 py-2.5 text-right align-top tabular-nums last:pr-0">
              <span className="text-body font-bold text-ink">{typeof side.net_rating === "number" ? formatSigned(side.net_rating) : "-"}</span>
              {side.net_rank != null ? <span className="ml-1 align-baseline text-meta text-ink-3">#{side.net_rank}</span> : null}
            </td>
            <td className="whitespace-nowrap px-2 py-2.5 text-right align-top text-ui tabular-nums text-ink-2 last:pr-0">{typeof side.off_rating === "number" ? side.off_rating.toFixed(1) : "-"}</td>
            <td className="whitespace-nowrap px-2 py-2.5 text-right align-top text-ui tabular-nums text-ink-2 last:pr-0">{typeof side.def_rating === "number" ? side.def_rating.toFixed(1) : "-"}</td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}

function topUnitSummary(side: PackTeam) {
  const topLineup = side.top_lineups?.[0];
  const plusMinus = typeof topLineup?.PLUS_MINUS === "number" ? topLineup.PLUS_MINUS : null;
  const minutes = typeof topLineup?.MIN === "number" && topLineup.MIN > 0 ? Math.round(topLineup.MIN) : null;
  if (plusMinus == null || minutes == null) return null;
  const per48 = (plusMinus / minutes) * 48;
  const sample = topLineup?.SAMPLE_TIER === "medium" ? " (limited sample)" : topLineup?.SAMPLE_TIER === "small" ? " (very small sample)" : "";
  return `${side.abbrev} ${formatSigned(per48)} per 48 in ${minutes} min${sample}`;
}

function EdgeMetadata({ a, b }: { a: PackTeam; b: PackTeam }) {
  const hasRecord = [a, b].some((side) => side.record);
  const topUnits = [a, b].map(topUnitSummary).filter((summary): summary is string => Boolean(summary));
  if (!hasRecord && topUnits.length === 0) return null;
  return (
    <dl className="mt-4 max-w-[24rem] space-y-1.5 border-t border-line pt-3 text-meta leading-5 tabular-nums">
      {hasRecord ? (
        <div className="flex gap-3">
          <dt className="w-14 shrink-0 text-ink-3">Record</dt>
          <dd className="min-w-0 text-ink-2">{[a, b].map((side) => `${side.abbrev} ${side.record ?? "-"}`).join(" · ")}</dd>
        </div>
      ) : null}
      {topUnits.length > 0 ? (
        <div className="flex gap-3">
          <dt className="w-14 shrink-0 text-ink-3">Top unit</dt>
          <dd className="min-w-0 text-ink-2">{topUnits.join(" · ")}</dd>
        </div>
      ) : null}
    </dl>
  );
}

const ROTATION_CORE_ROWS = 9;

function domainPosition(value: number, domain: DataBarDomain) {
  const [min, max] = domain;
  if (!Number.isFinite(value) || !(max > min)) return 0;
  return Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));
}

function minutesDomain(players: RotationPlayer[]): DataBarDomain {
  const values = players.map((player) => rotationNumber(player.MPG)).filter((value): value is number => value != null);
  if (values.length === 0) return [0, 40];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const padding = Math.max(1, (max - min) * 0.15);
  let low = Math.max(0, Math.floor(min - padding));
  let high = Math.min(48, Math.ceil(max + padding));
  if (high - low < 8) {
    const center = (min + max) / 2;
    low = Math.max(0, Math.floor(center - 4));
    high = Math.min(48, Math.ceil(center + 4));
  }
  return high > low ? [low, high] : [0, 40];
}

function MinuteMark({ value, domain, label }: { value: number | null; domain: DataBarDomain; label: string }) {
  const position = value == null ? null : domainPosition(value, domain);
  return (
    <span
      className="relative block h-4 min-w-8 flex-1"
      role={value == null ? undefined : "meter"}
      aria-label={value == null ? undefined : label}
      aria-valuemin={value == null ? undefined : domain[0]}
      aria-valuemax={value == null ? undefined : domain[1]}
      aria-valuenow={value ?? undefined}
      aria-hidden={value == null ? true : undefined}
    >
      <span className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-line" aria-hidden="true" />
      {position != null ? (
        <span className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink ring-2 ring-surface" style={{ left: `${position}%` }} aria-hidden="true" />
      ) : null}
    </span>
  );
}

function RotationRow({ player, mpgDomain }: { player: RotationPlayer; mpgDomain: DataBarDomain }) {
  const name = String(player.PLAYER ?? "?");
  const mpg = rotationNumber(player.MPG);
  const pts = rotationNumber(player.PPG);
  const diff = rotationNumber(player.DIFF);
  return (
    <tr>
      <th scope="row" className={cn(tableCell, "overflow-hidden text-ellipsis whitespace-nowrap font-normal text-ink")} title={name}>{name}</th>
      <td className={tableNumeric}>
        <span className="grid grid-cols-[minmax(2.5rem,1fr)_4.5ch] items-center gap-2 sm:grid-cols-[minmax(4rem,1fr)_4.5ch] sm:gap-3">
          <MinuteMark value={mpg} domain={mpgDomain} label={`${name} minutes per game`} />
          <span className="text-right text-ink-2">{mpg == null ? "-" : mpg.toFixed(1)}</span>
        </span>
      </td>
      <td className={cn(tableCell, "text-right tabular-nums text-ink-2")}>{pts == null ? "-" : pts.toFixed(1)}</td>
      <td className={tableNumeric}>{diff == null ? "-" : formatSigned(diff)}</td>
    </tr>
  );
}

function TierLabelRow({ label }: { label: string }) {
  return (
    <tr>
      <td colSpan={4} className="border-b border-line pb-1 pt-4 text-meta font-bold text-ink-3">
        {label}
      </td>
    </tr>
  );
}

function RotationTable({ tiers }: { tiers: ScoutModel["rotationTiers"] }) {
  const [expanded, setExpanded] = useState(false);
  const core = tiers.core;
  const bench = tiers.bench;
  const fringe = tiers.fringe;
  const all = [...core, ...bench, ...fringe];
  const tiered = core.length > 0 && bench.length + fringe.length > 0;

  let visible: RotationPlayer[];
  let grouped: { label: string; players: RotationPlayer[] }[] = [];
  if (tiered) {
    visible = expanded ? all : core;
    if (expanded) {
      if (bench.length > 0) grouped.push({ label: "Bench", players: bench });
      if (fringe.length > 0) grouped.push({ label: "Fringe", players: fringe });
    }
  } else {
    const collapsible = all.length > ROTATION_CORE_ROWS + 1;
    visible = collapsible && !expanded ? all.slice(0, ROTATION_CORE_ROWS) : all;
  }
  const hiddenCount = all.length - visible.length;
  const collapsible = hiddenCount > 0 || expanded;
  const mpgDomain = minutesDomain(visible);
  const rowKey = (player: RotationPlayer, index: number) => `${String(player.PLAYER ?? "?")}-${index}`;

  return (
    <div className="min-w-0">
      <DataTable label={`${all.length} player rotation rows`} className="min-w-[19rem] table-fixed">
        <colgroup>
          <col className="w-28 sm:w-36" />
          <col />
          <col className="w-14" />
          <col className="w-16" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className={tableHeadCell}>Player</th>
            <th scope="col" className={tableHeadNumeric}>
              <span className="grid grid-cols-[minmax(2.5rem,1fr)_4.5ch] items-end gap-2 sm:gap-3">
                <DataBarScale domain={mpgDomain} format={(value) => (Number.isInteger(value) ? String(value) : value.toFixed(1))} className="w-full" />
                <span className="text-right leading-none">MPG</span>
              </span>
            </th>
            <th scope="col" className={tableHeadNumeric}>PPG</th>
            <th scope="col" className={tableHeadNumeric}>
              <span className="block whitespace-nowrap">On/off</span>
              <span className="block whitespace-nowrap font-normal">per 100</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {(tiered ? core : visible).map((player, index) => (
            <RotationRow key={rowKey(player, index)} player={player} mpgDomain={mpgDomain} />
          ))}
          {grouped.map((group) => (
            <Fragment key={group.label}>
              <TierLabelRow label={group.label} />
              {group.players.map((player, index) => (
                <RotationRow key={`${group.label}-${rowKey(player, index)}`} player={player} mpgDomain={mpgDomain} />
              ))}
            </Fragment>
          ))}
        </tbody>
      </DataTable>
      {collapsible ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
          className="mt-2 flex items-center gap-1.5 rounded-control py-1.5 pr-3 text-meta font-bold text-ink-3 transition-colors duration-150 hover:bg-field hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink"
        >
          <ChevronDown className={cn("size-3.5 transition-transform duration-150", expanded && "rotate-180")} aria-hidden="true" />
          {expanded ? "Show fewer" : tiered ? `Show bench and fringe (${hiddenCount})` : `${hiddenCount} more`}
        </button>
      ) : null}
    </div>
  );
}

function LineupGroup({ group }: { group: string }) {
  const names = group.split(/\s+-\s+/).filter(Boolean);
  if (names.length <= 1) return <>{group}</>;
  return (
    <>
      {names.map((name, index) => (
        <span key={`${name}-${index}`}>
          {index > 0 ? " " : null}
          <span className="whitespace-nowrap">
            {name}
            {index < names.length - 1 ? " –" : ""}
          </span>
        </span>
      ))}
    </>
  );
}

function LineupTable({ lineups }: { lineups: LineupRow[] }) {
  const showSample = lineups.some((lineup) => lineup.sample != null);
  return (
    <DataTable label="Top lineup combinations">
      <thead>
        <tr>
          <th scope="col" className={tableHeadCell}>Lineup</th>
          <th scope="col" className={tableHeadNumeric}>Min</th>
          <th scope="col" className={cn(tableHeadNumeric, "whitespace-nowrap")}>Plus-minus</th>
          <th scope="col" className={cn(tableHeadNumeric, "hidden sm:table-cell")}>W-L</th>
          {showSample && <th scope="col" className={cn(tableHeadCell, "hidden text-right md:table-cell")}>Sample</th>}
        </tr>
      </thead>
      <tbody>
        {lineups.map((lineup, index) => (
          <tr key={`${lineup.group}-${index}`}>
            <th scope="row" className={cn(tableCell, "font-normal leading-5 text-ink")}><LineupGroup group={lineup.group} /></th>
            <td className={cn(tableNumeric, "whitespace-nowrap")}>{Math.round(lineup.min)}</td>
            <td className={cn(tableNumeric, "whitespace-nowrap")}>{formatSigned(lineup.plus_minus)}</td>
            <td className={cn(tableNumeric, "hidden whitespace-nowrap sm:table-cell")}>{lineup.w}-{lineup.l}</td>
            {showSample && <td className={cn(tableCell, "hidden whitespace-nowrap text-right text-meta text-ink-3 md:table-cell")}>{lineup.sample ?? "-"}</td>}
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}

const COMPACT_ZONE_LABELS: Record<string, string> = {
  "In The Paint (Non-RA)": "Paint (non-RA)",
  "In the Paint (Non-RA)": "Paint (non-RA)",
};

function zoneLabel(zone: string) {
  return COMPACT_ZONE_LABELS[zone] ?? zone;
}

function shareDomainFor(zones: ShotZone[]): DataBarDomain {
  const maxShare = Math.max(...zones.map((zone) => (Number.isFinite(zone.share) ? zone.share : 0)), 0);
  return [0, Math.max(0.1, Math.ceil(maxShare * 20) / 20)];
}

function ShotProfile({ zones }: { zones: ShotZone[] }) {
  const shareScale = (value: number) => `${Math.round(value * 100)}%`;
  const shareDomain = shareDomainFor(zones);
  return (
    <DataTable label="Shot zones by frequency and accuracy" className="min-w-[22rem] table-fixed">
      <colgroup>
        <col className="w-32 sm:w-36" />
        <col />
        <col className="w-16 sm:w-20" />
      </colgroup>
      <thead>
        <tr>
          <th scope="col" className={tableHeadCell}>Zone</th>
          <th scope="col" className={tableHeadNumeric}>
            <span className="grid grid-cols-[minmax(2.5rem,1fr)_5.5ch] items-end gap-2 sm:gap-3">
              <DataBarScale domain={shareDomain} format={shareScale} showMidpoint={false} className="w-full" />
              <span className="text-right leading-none">Share</span>
            </span>
          </th>
          <th scope="col" className={tableHeadNumeric}>FG%</th>
        </tr>
      </thead>
      <tbody>
        {zones.map((zone) => (
          <tr key={zone.zone}>
            <th scope="row" className={cn(tableCell, "font-normal leading-5 text-ink")} title={zoneLabel(zone.zone) === zone.zone ? undefined : zone.zone}>{zoneLabel(zone.zone)}</th>
            <td className={tableNumeric}>
              <span className="grid grid-cols-[minmax(2.5rem,1fr)_5.5ch] items-center gap-2 sm:gap-3">
                <DataBar
                  value={Number.isFinite(zone.share) ? zone.share : null}
                  domain={shareDomain}
                  tone="ink"
                  trackClassName="h-0.5 bg-line"
                  labelPosition="hidden"
                  className="w-full"
                  ariaLabel={`${zone.zone} share of attempts`}
                />
                <span className="text-right text-ink-2">{pct1(zone.share)}</span>
              </span>
            </td>
            <td className={tableNumeric}>
              <span className="block leading-5">{pct1(zone.fg_pct)}</span>
              <span className="block text-meta font-normal leading-4 text-ink-3">{zone.fga.toLocaleString()} FGA</span>
            </td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}

function normalizeInjuryStatus(status: string) {
  const lowered = status.trim().toLowerCase();
  if (!lowered) return "";
  return lowered.charAt(0).toUpperCase() + lowered.slice(1);
}

function capitalizeLabel(label: string) {
  const trimmed = label.trim();
  if (!trimmed) return "";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

const INJURY_DETAIL_LIMIT = 120;

function InjuryDetail({ detail }: { detail: string }) {
  const [expanded, setExpanded] = useState(false);
  const cleaned = capitalizeLabel(detail);
  const collapsible = cleaned.length > INJURY_DETAIL_LIMIT;
  return (
    <p className="mt-1 break-words text-meta leading-5 text-ink-3">
      {collapsible && !expanded ? truncateAtWord(cleaned, INJURY_DETAIL_LIMIT) : cleaned}
      {collapsible ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
          className="ml-1.5 font-bold text-ink-2 transition-colors duration-150 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink"
        >
          {expanded ? "Show less" : "Read more"}
        </button>
      ) : null}
    </p>
  );
}

function stripInjuryParenthetical(detail: string, label: string | null) {
  if (!label) return detail;
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return detail
    .replace(new RegExp(`\\s*\\(\\s*${escaped}\\s*\\)`, "i"), "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.])/g, "$1")
    .trim();
}

function InjuryEntry({ injury }: { injury: Record<string, unknown> }) {
  const player = String(injury.player ?? "Unknown player");
  const label = typeof injury.injury === "string" && injury.injury.trim() ? capitalizeLabel(injury.injury) : null;
  const status = typeof injury.status === "string" && injury.status.trim() ? normalizeInjuryStatus(injury.status) : null;
  const date = injury.date ? compactDate(String(injury.date)) : null;
  const rawDetail = typeof injury.detail === "string" && injury.detail.trim() ? injury.detail : null;
  const detail = rawDetail ? stripInjuryParenthetical(rawDetail, label) : null;
  return (
    <div className="py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-ui font-bold text-ink">
          {player}
          {label ? <span className="font-normal text-ink-3"> · {label}</span> : null}
        </span>
        <span className="text-meta tabular-nums text-ink-2">{[status, date].filter(Boolean).join(" · ")}</span>
      </div>
      {detail ? <InjuryDetail detail={detail} /> : null}
    </div>
  );
}

const EPHEMERAL_INJURY_STATUSES = new Set(["day-to-day", "day to day", "questionable", "probable", "doubtful"]);
const INJURY_STALE_MS = 14 * 24 * 60 * 60 * 1000;

function injuryTimestamp(injury: Record<string, unknown>): number | null {
  if (!injury.date) return null;
  const time = Date.parse(String(injury.date));
  return Number.isNaN(time) ? null : time;
}

function injurySeverityRank(status: string | null): number {
  const normalized = (status ?? "").trim().toLowerCase();
  if (normalized.startsWith("out")) return 0;
  if (normalized === "doubtful") return 1;
  if (normalized === "questionable") return 2;
  if (normalized.startsWith("day")) return 3;
  if (normalized === "probable") return 4;
  return 5;
}

function isEphemeralStatus(injury: Record<string, unknown>): boolean {
  if (typeof injury.status !== "string") return false;
  const normalized = injury.status.trim().toLowerCase().replace(/[-\s]+/g, " ");
  return EPHEMERAL_INJURY_STATUSES.has(normalized) || normalized.startsWith("day");
}

function prepareInjuries(injuries: ScoutModel["injuries"]) {
  const byPlayer = new Map<string, Record<string, unknown>>();
  for (const injury of injuries) {
    const key = String(injury.player ?? "").trim().toLowerCase() || `row-${byPlayer.size}`;
    const existing = byPlayer.get(key);
    if (!existing || (injuryTimestamp(injury) ?? 0) >= (injuryTimestamp(existing) ?? 0)) {
      byPlayer.set(key, injury);
    }
  }
  const deduped = [...byPlayer.values()];
  const newest = Math.max(Date.now(), ...deduped.map((injury) => injuryTimestamp(injury) ?? 0));
  const active: Record<string, unknown>[] = [];
  const stale: Record<string, unknown>[] = [];
  for (const injury of deduped) {
    const time = injuryTimestamp(injury);
    if (time != null && isEphemeralStatus(injury) && newest - time > INJURY_STALE_MS) {
      stale.push(injury);
    } else {
      active.push(injury);
    }
  }
  const bySeverityThenRecency = (left: Record<string, unknown>, right: Record<string, unknown>) => {
    const leftStatus = typeof left.status === "string" ? left.status : null;
    const rightStatus = typeof right.status === "string" ? right.status : null;
    const rank = injurySeverityRank(leftStatus) - injurySeverityRank(rightStatus);
    if (rank !== 0) return rank;
    return (injuryTimestamp(right) ?? 0) - (injuryTimestamp(left) ?? 0);
  };
  active.sort(bySeverityThenRecency);
  stale.sort((left, right) => (injuryTimestamp(right) ?? 0) - (injuryTimestamp(left) ?? 0));
  return { active, stale };
}

function InjuryList({ injuries }: { injuries: ScoutModel["injuries"] }) {
  if (injuries.length === 0) {
    return <p className="text-ui leading-6 text-ink-3">No injuries are listed in the available data.</p>;
  }
  const { active, stale } = prepareInjuries(injuries);
  return (
    <div>
      {active.length === 0 ? (
        <p className="text-ui leading-6 text-ink-3">No current injuries are listed in the latest report.</p>
      ) : (
        <div className="divide-y divide-line">
          {active.slice(0, 6).map((injury, index) => (
            <InjuryEntry key={`${String(injury.player ?? index)}-${index}`} injury={injury} />
          ))}
        </div>
      )}
      {stale.length > 0 ? (
        <QuietDetails label={`${stale.length} earlier short-term ${stale.length === 1 ? "entry" : "entries"}`}>
          <div className="divide-y divide-line">
            {stale.map((injury, index) => (
              <InjuryEntry key={`stale-${String(injury.player ?? index)}-${index}`} injury={injury} />
            ))}
          </div>
        </QuietDetails>
      ) : null}
    </div>
  );
}

function CompactInjuryStatus({ injuries, asOf, stale }: { injuries: ScoutModel["injuries"]; asOf?: string; stale?: boolean }) {
  const { stale: earlier } = prepareInjuries(injuries);
  return (
    <section aria-label="Injury report" className="py-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-ui font-bold text-ink">Injury report</h2>
          <p className="text-ui text-ink-3">No current injuries listed</p>
        </div>
        <FreshnessNote asOf={asOf} stale={stale} />
      </div>
      {earlier.length > 0 ? (
        <QuietDetails className="mt-1.5" label={`${earlier.length} earlier short-term ${earlier.length === 1 ? "entry" : "entries"}`}>
          <div className="divide-y divide-line">
            {earlier.map((injury, index) => (
              <InjuryEntry key={`compact-stale-${String(injury.player ?? index)}-${index}`} injury={injury} />
            ))}
          </div>
        </QuietDetails>
      ) : null}
    </section>
  );
}

const SCOUT_SOURCE_LABELS: Record<string, string> = {
  rotation: "Rotation",
  top_lineups: "Top lineups",
  injuries: "Injury report",
  shot_profile: "Shot profile",
  four_factors: "Four factors",
  recent_form: "Recent form",
  head_to_head: "Season series",
};

function sourceLabel(section: string | undefined, index: number) {
  if (!section?.trim()) return `Source ${index + 1}`;
  const key = section.trim().toLowerCase();
  return SCOUT_SOURCE_LABELS[key] ?? `Source ${index + 1}`;
}

function cleanSourceNote(note: string | undefined) {
  const trimmed = note?.trim();
  if (!trimmed) return null;
  if (MACHINE_NOISE_PATTERN.test(trimmed)) return null;
  return truncateAtWord(trimmed, 140);
}

function ExactSourcesPopover({ provenance }: { provenance: Dossier["provenance"] }) {
  if (!provenance) return null;
  const sources = provenance.sources ?? [];
  const technical = sources.some((source) => source.table || source.note) || Boolean(provenance.warehouse_id);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="xs" variant="quiet" className="whitespace-nowrap px-0 text-ink-2">Sources</Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Sources for opponent prep" className="w-96 max-w-[92vw] bg-surface text-ink">
        <h3 className="text-ui font-bold text-ink">Sources</h3>
        {sources.length > 0 ? (
          <dl className="mt-2 grid grid-cols-[minmax(5.5rem,auto)_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-meta leading-5">
            {sources.map((source, index) => {
              const date = source.as_of ? compactDate(source.as_of) : null;
              const note = cleanSourceNote(source.note);
              return <div key={`${source.section}-${source.table}-${index}`} className="contents">
                <dt className="text-ink-3">{sourceLabel(source.section, index)}</dt>
                <dd className="break-words text-ink-2">{[date ? `Data as of ${date}` : "Date not recorded", note].filter(Boolean).join(" · ")}</dd>
              </div>;
            })}
          </dl>
        ) : (
          <p className="mt-2 text-meta leading-5 text-ink-3">No sources are recorded.</p>
        )}
        {technical ? (
          <QuietDetails className="mt-2" label="Technical details">
            <dl className="grid grid-cols-[minmax(5.5rem,auto)_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-meta leading-5">
              {provenance.warehouse_id ? <><dt className="text-ink-3">Warehouse</dt><dd className="break-words text-ink-2">{provenance.warehouse_id}</dd></> : null}
              {sources.map((source, index) => source.table || source.note ? <div key={`technical-${source.section}-${source.table}-${index}`} className="contents">
                <dt className="text-ink-3">{sourceLabel(source.section, index)}</dt>
                <dd className="break-words text-ink-2">{[source.table, source.note].filter(Boolean).join(" · ") || "Not recorded"}</dd>
              </div> : null)}
            </dl>
          </QuietDetails>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

function EdgeAnalysis({ a, b, provenance, canonicalAsOf }: { a: PackTeam; b: PackTeam; provenance: Dossier["provenance"]; canonicalAsOf?: string | null }) {
  return (
    <div className="w-full min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-ui font-bold text-ink">Net edge</h2>
        <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
          <FreshnessNote asOf={canonicalAsOf ?? undefined} />
          {provenance ? <ExactSourcesPopover provenance={provenance} /> : null}
        </div>
      </div>
      <div className="mt-3 grid items-center gap-x-10 gap-y-5 md:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
        <div className="min-w-0 self-start">
          <EdgeComparisonTable a={a} b={b} />
          <EdgeMetadata a={a} b={b} />
        </div>
        <EdgeAxis a={a} b={b} />
      </div>
    </div>
  );
}

export function EdgeSection({ data }: { data: Dossier }) {
  const a = data.pack?.team;
  const b = data.pack?.opponent;
  const quantitative = a?.abbrev && b?.abbrev && a.net_rating != null && b.net_rating != null;
  if (!quantitative && !data.edge) return null;
  const { canonicalAsOf } = dossierFreshness(data.sections);
  return (
    <section className="mt-5 w-full border-y border-line py-4">
      {quantitative ? (
        <EdgeAnalysis a={a} b={b} provenance={data.provenance} canonicalAsOf={canonicalAsOf} />
      ) : (
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="font-head text-body font-bold text-ink">Edge</h2>
            <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
              <FreshnessNote asOf={canonicalAsOf ?? undefined} />
              {data.provenance ? <ExactSourcesPopover provenance={data.provenance} /> : null}
            </div>
          </div>
          <p className="mt-2 max-w-4xl font-head text-xl leading-7 font-bold tracking-tight text-ink">{data.edge}</p>
        </div>
      )}
    </section>
  );
}

export function TeamSelect({ id, label, value, onChange }: { id: string; label?: string; value: string; onChange: (team: string) => void }) {
  return (
    <span className="relative w-[5.75rem]">
      <TeamColorDot abbrev={value} className="absolute left-3.5 top-1/2 -translate-y-1/2" />
      <select id={id} aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} className={matchupSelectClass}>
        {NBA_TEAM_ABBRS.map((team) => <option key={team} value={team}>{team}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden="true" />
    </span>
  );
}

export function DossierSections({ model, shownTeam, shownOpponent }: { model: ScoutModel; shownTeam: string; shownOpponent: string }) {
  const { sections } = model;
  const { staleKeys } = dossierFreshness(sections);
  const freshness = (key: string) => ({ asOf: sections[key]?.as_of, stale: staleKeys.has(key) });
  const injuryFreshness = freshness("injuries");
  const injuryError = sectionError(sections.injuries, sections.injuries?.rows == null);
  const injuriesActive = prepareInjuries(model.injuries).active.length > 0;
  const injuryExpanded = injuryError != null || injuriesActive;
  return (
    <div className="mt-6 grid items-start gap-x-8 gap-y-12 xl:grid-cols-12">
      <div className="grid items-start gap-y-12 xl:col-span-6 xl:border-r xl:border-line xl:pr-8">
        <SectionShell title="Rotation shape" {...freshness("rotation")} error={sectionError(sections.rotation, model.rotationPlayers.length === 0)}>
          <RotationTable key={shownOpponent} tiers={model.rotationTiers} />
        </SectionShell>

        <SectionShell title="Top lineups" {...freshness("top_lineups")} error={sectionError(sections.top_lineups, model.lineups.length === 0)}>
          <LineupTable lineups={model.lineups} />
        </SectionShell>
      </div>

      <div className="grid items-start gap-y-12 xl:col-span-6">
        {injuryExpanded ? (
          <SectionShell title="Injury report" {...injuryFreshness} error={injuryError}>
            <InjuryList injuries={model.injuries} />
          </SectionShell>
        ) : null}

        <SectionShell title="Shot profile" {...freshness("shot_profile")} error={sectionError(sections.shot_profile, model.zones.length === 0)}>
          <ShotProfile zones={model.zones} />
        </SectionShell>

        <SectionShell title="Four factors" {...freshness("four_factors")} error={sectionError(sections.four_factors, !model.factors)}>
          {model.factors ? <FactorsComparison factors={model.factors} team={shownOpponent} /> : null}
        </SectionShell>

        {!injuryExpanded ? <CompactInjuryStatus injuries={model.injuries} {...injuryFreshness} /> : null}
      </div>

      <SectionShell className="xl:col-span-6" title="Recent form" {...freshness("recent_form")} error={sectionError(sections.recent_form, !model.form)}>
        {model.form && (
          <>
            <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-body font-bold text-ink">Last 10: {model.form.last10_record ?? "-"}</span>
              {model.form.avg_pts != null && <span className="text-ui tabular-nums text-ink-3">{model.form.avg_pts} for / {model.form.avg_opp_pts} against</span>}
            </div>
            <GamesTable games={model.form.games ?? []} team={shownOpponent} label={`${shownOpponent} recent games`} />
          </>
        )}
      </SectionShell>

      <SectionShell className="xl:col-span-6" title="Season series" {...freshness("head_to_head")} error={sectionError(sections.head_to_head, !model.h2h)}>
        {model.h2h && (
          <>
            <div className="mb-3 text-body font-bold text-ink">{shownOpponent} {model.h2h.record ?? "-"} against {shownTeam}</div>
            <GamesTable games={model.h2h.games ?? []} team={shownOpponent} label={`${shownOpponent} season series against ${shownTeam}`} />
          </>
        )}
      </SectionShell>
    </div>
  );
}
