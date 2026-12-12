import { Fragment, useState, type ReactNode } from "react";
import { ChevronDown, Clock } from "lucide-react";
import { DataBar, DataBarScale, type DataBarDomain } from "@/components/ds/DataBar";
import { Button } from "@/components/ds/Button";
import { DataState } from "@/components/ds/DataState";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NBA_TEAM_ABBRS } from "@/lib/teams";
import { extendTailwindMerge } from "tailwind-merge";
import { formatFactorValue } from "@/lib/four-factors";
import { formatSignedNumber } from "@/lib/numeric-semantics";
import { surfaceTeamColor, teamColor } from "@/lib/team-colors";
import type { Dossier, FormGame, LineupRow, PackTeam, RotationPlayer, ScoutModel, Section, ShotZone } from "./scout-data";
import { FactorsComparison } from "./scout-factors";

const cx = extendTailwindMerge({ extend: { classGroups: { "font-size": [{ text: ["meta", "ui", "body", "title"] }] } } });

const tableHeadCell = "border-b border-line-strong py-2 pr-3 text-left align-bottom text-meta font-bold text-ink-3 last:pr-0";
const tableHeadNumeric = cx(tableHeadCell, "text-right tabular-nums");
const tableCell = "border-b border-line py-2 pr-3 text-left align-middle text-ui text-ink-2 last:pr-0";
const tableNumeric = cx(tableCell, "text-right tabular-nums text-ink");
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
  return Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : "-";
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

export function dossierFreshness(sections: Record<string, Section> | undefined) {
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

export function FreshnessNote({ asOf, stale }: { asOf?: string; stale?: boolean }) {
  const date = asOf ? compactDate(asOf) : null;
  if (!date) return null;
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 whitespace-nowrap text-meta font-normal leading-5 tabular-nums text-ink-3">
      {stale ? <Clock className="size-3 shrink-0" aria-hidden="true" /> : null}
      {stale ? `Older data · ${date}` : `Data as of ${date}`}
    </span>
  );
}

function SectionShell({ title, asOf, stale, failure, children, className }: { title: string; asOf?: string; stale?: boolean; failure?: SectionFailure | null; children: ReactNode; className?: string }) {
  return (
    <section className={cx("min-w-0", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line pb-2.5">
        <h2 className="min-w-0 font-head text-lg font-semibold tracking-tight text-ink" style={{ wordSpacing: "0.12em" }}>{title}</h2>
        <FreshnessNote asOf={asOf} stale={stale} />
      </div>
      {failure ? (
        <DataState tone={failure.tone} label={failure.message} className="mt-5" />
      ) : (
        <div className="mt-5">{children}</div>
      )}
    </section>
  );
}

function DataTable({ label, children, className, widthClassName = "w-full" }: { label: string; children: ReactNode; className?: string; widthClassName?: string }) {
  return (
    <div className="min-w-0 overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent-ink" role="region" aria-label={label} tabIndex={0}>
      <table className={cx(widthClassName, "border-collapse", className)}>{children}</table>
    </div>
  );
}

function userFacingSectionMessage(message: string | null | undefined) {
  const trimmed = message?.trim();
  if (!trimmed || MACHINE_NOISE_PATTERN.test(trimmed)) return null;
  return truncateAtWord(trimmed, 160);
}

type SectionFailure = { message: string; tone: "error" | "absent" };

function sectionFailure(section: Section | undefined, missing: boolean): SectionFailure | null {
  if (!missing) return null;
  const errorMessage = userFacingSectionMessage(section?.error);
  if (section?.error?.trim()) return { message: errorMessage ?? "Not available", tone: "error" };
  return { message: userFacingSectionMessage(section?.note) ?? "Not available", tone: "absent" };
}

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
            <td className={cx(tableCell, "w-12 whitespace-nowrap text-meta tabular-nums text-ink-3")}>{compactDate(game.date) ?? "-"}</td>
            <td className={cx(tableCell, "min-w-0 text-ink")}>{compactMatchup(game.matchup, team)}</td>
            <td className={cx(tableNumeric, "whitespace-nowrap")}>
              <span className={game.wl === "W" ? "font-bold text-ink" : "text-ink-3"}>{game.wl}</span> {game.pts ?? "-"}-{game.opp_pts ?? "-"}
            </td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}

function formGameTime(game: FormGame) {
  const time = Date.parse(game.date);
  return Number.isNaN(time) ? 0 : time;
}

function FormStrip({ games, team }: { games: FormGame[]; team: string }) {
  const decided = games.filter((game) => game.wl === "W" || game.wl === "L");
  if (decided.length < 3) return null;
  const ordered = [...decided].sort((left, right) => formGameTime(left) - formGameTime(right));
  const sequence = ordered.map((game) => game.wl).join(" ");
  return (
    <span
      role="img"
      aria-label={`${team} game results, oldest to latest: ${sequence}`}
      title={`Oldest to latest: ${sequence}`}
      className="inline-flex shrink-0 items-center gap-1"
    >
      {ordered.map((game, index) => (
        <span
          key={`${game.date}-${index}`}
          aria-hidden="true"
          className={cx("inline-block size-2 rounded-full", game.wl === "W" ? "bg-ink" : "border border-line-strong bg-transparent")}
        />
      ))}
    </span>
  );
}

function rotationNumber(value: unknown) {
  return typeof value === "number" ? value : null;
}

export function TeamColorDot({ abbrev, className }: { abbrev?: string; className?: string }) {
  const color = teamColor(abbrev);
  if (!color) return null;
  return <span className={cx("pointer-events-none inline-block size-2.5 shrink-0 rounded-full", className)} style={{ backgroundColor: color }} aria-hidden="true" />;
}

function edgeLeader(a: PackTeam, b: PackTeam) {
  if (typeof a.net_rating !== "number" || typeof b.net_rating !== "number") return null;
  const signedDelta = Math.round((a.net_rating - b.net_rating) * 10) / 10;
  if (signedDelta === 0) return { tied: true, delta: 0, leader: null };
  const leader = signedDelta > 0 ? a : b;
  return { tied: false, delta: Math.abs(signedDelta), leader };
}

function EdgeLegend({ side, align }: { side: PackTeam; align: "left" | "right" }) {
  return (
    <div className={cx("min-w-0", align === "right" && "text-right")}>
      <span className={cx("flex items-center gap-1.5 text-ui font-bold text-ink", align === "right" && "flex-row-reverse")}>
        <TeamColorDot abbrev={side.abbrev} />
        {side.abbrev}
      </span>
      <div className="mt-1 whitespace-nowrap font-head text-xl font-bold leading-none tracking-tight tabular-nums text-ink">
        {typeof side.net_rating === "number" ? formatSigned(side.net_rating) : "-"}
        {side.net_rank != null ? <span className="ml-1.5 align-baseline text-meta font-normal tracking-normal text-ink-3">#{side.net_rank}</span> : null}
      </div>
    </div>
  );
}

function EdgeDeltaFigure({ a, b }: { a: PackTeam; b: PackTeam }) {
  const edge = edgeLeader(a, b);
  if (!edge) return null;
  const leader = edge.tied ? null : edge.leader;
  const label = leader?.abbrev ? `${leader.abbrev} ${formatSigned(edge.delta)}` : leader ? formatSigned(edge.delta) : "Even";
  return (
    <div className="min-w-0 shrink-0 px-2 text-center">
      <div className="flex items-center justify-center gap-2">
        {leader?.abbrev ? <TeamColorDot abbrev={leader.abbrev} className="size-3" /> : null}
        <span className="whitespace-nowrap font-head text-2xl font-bold leading-none tracking-tight tabular-nums text-ink">{label}</span>
      </div>
      <p className="mx-auto mt-1.5 text-meta leading-4 text-ink-3">
        <span className="block whitespace-nowrap">net-rating edge</span>
        <span className="block whitespace-nowrap">per 100 possessions</span>
      </p>
    </div>
  );
}

function edgeScaleDomain(a: PackTeam, b: PackTeam): DataBarDomain {
  const low = Math.min(0, a.net_rating ?? 0, b.net_rating ?? 0);
  const high = Math.max(0, a.net_rating ?? 0, b.net_rating ?? 0);
  const pad = Math.max(0.5, (high - low) * 0.08);
  return [low - pad, high + pad];
}

function EdgeComparisonScale({ a, b }: { a: PackTeam; b: PackTeam }) {
  if (typeof a.net_rating !== "number" || typeof b.net_rating !== "number") return null;
  const domain = edgeScaleDomain(a, b);
  const span = domain[1] - domain[0];
  const position = (value: number) => ((value - domain[0]) / span) * 100;
  const posA = position(a.net_rating);
  const posB = position(b.net_rating);
  const zero = position(0);
  const left = Math.min(posA, posB);
  const width = Math.abs(posA - posB);
  const colorA = teamColor(a.abbrev);
  const colorB = teamColor(b.abbrev);
  const label = `Net rating comparison: ${a.abbrev} ${formatSigned(a.net_rating)} and ${b.abbrev} ${formatSigned(b.net_rating)} per 100 possessions on one shared scale anchored at zero`;
  return (
    <div className="mt-4">
      <div role="img" aria-label={label} className="relative h-3.5">
        <span aria-hidden="true" className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-line-strong" />
        <span aria-hidden="true" className="absolute top-0 h-full w-px -translate-x-1/2 bg-line-strong" style={{ left: `${zero}%` }} />
        {width > 0 ? (
          <span
            aria-hidden="true"
            className="absolute top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-ink-3"
            style={{ left: `${left}%`, width: `${width}%` }}
          />
        ) : null}
        {[{ pos: posA, color: colorA, key: "a" }, { pos: posB, color: colorB, key: "b" }].map((dot) => (
          <span
            key={dot.key}
            aria-hidden="true"
            className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface"
            style={{ left: `${dot.pos}%`, backgroundColor: dot.color ?? "var(--ink)" }}
          />
        ))}
      </div>
      <div aria-hidden="true" className="relative mt-0.5 h-3 text-meta leading-3 text-ink-3">
        <span className="absolute -translate-x-1/2 tabular-nums" style={{ left: `${zero}%` }}>0</span>
      </div>
    </div>
  );
}

type TopUnitStats = { abbrev: string; per48: number; minutes: number };

function topUnitStats(side: PackTeam): TopUnitStats | null {
  const topLineup = side.top_lineups?.[0];
  const plusMinus = typeof topLineup?.PLUS_MINUS === "number" ? topLineup.PLUS_MINUS : null;
  const minutes = typeof topLineup?.MIN === "number" && topLineup.MIN > 0 ? Math.round(topLineup.MIN) : null;
  if (!side.abbrev || plusMinus == null || minutes == null) return null;
  return { abbrev: side.abbrev, per48: (plusMinus / minutes) * 48, minutes };
}

function EdgeSupportingMeta({ side, align }: { side: PackTeam; align: "left" | "right" }) {
  const context = [
    side.record ?? null,
    typeof side.off_rating === "number" ? `${side.off_rating.toFixed(1)} off` : null,
    typeof side.def_rating === "number" ? `${side.def_rating.toFixed(1)} def` : null,
  ].filter((part): part is string => Boolean(part));
  const unit = topUnitStats(side);
  if (context.length === 0 && !unit) return null;
  return (
    <div className={cx("min-w-0 text-meta tabular-nums leading-4 text-ink-3", align === "right" && "sm:text-right")}>
      {context.length > 0 ? <span className="block">{context.join(" · ")}</span> : null}
      {unit ? <span className="mt-0.5 block">top unit {formatSigned(unit.per48)} per 48 ({unit.minutes} min)</span> : null}
    </div>
  );
}

const ROTATION_CORE_ROWS = 9;

function RotationRow({ player, mpgDomain, diffDomain }: { player: RotationPlayer; mpgDomain: DataBarDomain; diffDomain: DataBarDomain }) {
  const name = String(player.PLAYER ?? "?");
  const mpg = rotationNumber(player.MPG);
  const pts = rotationNumber(player.PPG);
  const diff = rotationNumber(player.DIFF);
  return (
    <tr>
      <th scope="row" className={cx(tableCell, "min-w-0 break-words font-normal leading-5 text-ink")}>{name}</th>
      <td className={tableNumeric}>
        <span className="grid grid-cols-[minmax(1rem,1fr)_4.5ch] items-center gap-2">
          {mpg == null ? <span aria-hidden="true" /> : (
            <DataBar
              value={mpg}
              domain={mpgDomain}
              tone="ink"
              trackClassName="h-1.5 bg-line"
              labelPosition="hidden"
              className="w-full"
              ariaLabel={`Minutes per game, ${mpg.toFixed(1)}`}
            />
          )}
          <span className="text-right">{mpg == null ? "-" : mpg.toFixed(1)}</span>
        </span>
      </td>
      <td className={cx(tableCell, "text-right tabular-nums text-ink-2")}>{pts == null ? "-" : pts.toFixed(1)}</td>
      <td className={tableNumeric}>
        <span className="grid grid-cols-[minmax(1rem,1fr)_5ch] items-center gap-2">
          {diff == null ? <span aria-hidden="true" /> : (
            <DataBar
              value={diff}
              domain={diffDomain}
              signed
              tone="ink"
              trackClassName="h-1.5 bg-line"
              baselineClassName="w-[2px] -translate-x-1/2"
              labelPosition="hidden"
              className="w-full"
              ariaLabel={`On/off per 100 possessions, ${formatSigned(diff)}`}
            />
          )}
          <span className="text-right">{diff == null ? "-" : formatSigned(diff)}</span>
        </span>
      </td>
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
  const rowKey = (player: RotationPlayer, index: number) => `${String(player.PLAYER ?? "?")}-${index}`;
  const mpgValues = all.map((player) => rotationNumber(player.MPG)).filter((value): value is number => value != null);
  const mpgCeiling = Math.max(10, Math.ceil((Math.max(...mpgValues, 0) * 1.05) / 5) * 5);
  const mpgDomain: DataBarDomain = [0, mpgCeiling];
  const diffMaxAbs = all.reduce((largest, player) => {
    const diff = rotationNumber(player.DIFF);
    return diff == null ? largest : Math.max(largest, Math.abs(diff));
  }, 0);
  const diffLimit = Math.max(5, Math.ceil((diffMaxAbs * 1.1) / 5) * 5);
  const diffDomain: DataBarDomain = [-diffLimit, diffLimit];

  return (
    <div className="min-w-0">
      <DataTable label={`${all.length} player rotation rows`} className="min-w-80 table-fixed">
        <colgroup>
          <col />
          <col className="w-[4.75rem] sm:w-28" />
          <col className="w-10 sm:w-12" />
          <col className="w-[4.75rem] sm:w-28" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className={tableHeadCell}>Player</th>
            <th scope="col" className={tableHeadNumeric}>MPG</th>
            <th scope="col" className={tableHeadNumeric}>PPG</th>
            <th scope="col" className={tableHeadNumeric}>
              <span className="block whitespace-nowrap">On/off</span>
              <span className="block whitespace-nowrap font-normal">per 100</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {(tiered ? core : visible).map((player, index) => (
            <RotationRow key={rowKey(player, index)} player={player} mpgDomain={mpgDomain} diffDomain={diffDomain} />
          ))}
          {grouped.map((group) => (
            <Fragment key={group.label}>
              <TierLabelRow label={group.label} />
              {group.players.map((player, index) => (
                <RotationRow key={`${group.label}-${rowKey(player, index)}`} player={player} mpgDomain={mpgDomain} diffDomain={diffDomain} />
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
          <ChevronDown className={cx("size-3.5 transition-transform duration-150", expanded && "rotate-180")} aria-hidden="true" />
          {expanded ? "Show fewer" : tiered ? `Show bench and fringe (${hiddenCount})` : `${hiddenCount} more`}
        </button>
      ) : null}
    </div>
  );
}

function rotationImpactPlayers(tiers: ScoutModel["rotationTiers"]): RotationPlayer[] {
  return [...tiers.core, ...tiers.bench, ...tiers.fringe]
    .filter((player) => rotationNumber(player.floorprint) != null)
    .sort((a, b) => (rotationNumber(b.floorprint) ?? 0) - (rotationNumber(a.floorprint) ?? 0))
    .slice(0, 5);
}

function reliabilityText(value: unknown): string {
  const reliability = rotationNumber(value);
  if (reliability == null) return "Reliability —";
  const percent = Math.round(reliability * 100);
  return reliability < 0.4 ? `Low reliability ${percent}%` : `Reliability ${percent}%`;
}

function RotationImpactPanel({ tiers }: { tiers: ScoutModel["rotationTiers"] }) {
  const players = rotationImpactPlayers(tiers);
  if (players.length === 0) return null;
  const proxyLineup = players.some((player) => player.lineup_component_source === "onoff_proxy");
  return (
    <div className="mt-5 border-t border-line pt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-ui font-bold text-ink">Floorprint</h3>
        <p className="text-meta text-ink-3">points per 100 possessions vs average · positive defense is good</p>
      </div>
      <div className="mt-3 divide-y divide-line">
        {players.map((player, index) => {
          const name = String(player.PLAYER ?? "?");
          const impact = rotationNumber(player.floorprint);
          const offense = rotationNumber(player.floorprint_offense);
          const defense = rotationNumber(player.floorprint_defense);
          const box = rotationNumber(player.floorprint_box);
          const lineup = rotationNumber(player.floorprint_lineup);
          const reliability = rotationNumber(player.lineup_reliability);
          return (
            <div key={`${name}-${index}`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <span className="block truncate text-ui font-bold text-ink">{name}</span>
                <span className={cx("mt-0.5 block text-meta", reliability != null && reliability < 0.4 ? "text-orange" : "text-ink-3")}>{reliabilityText(player.lineup_reliability)}</span>
              </div>
              <div className="text-right tabular-nums">
                <span className="block text-ui font-bold leading-5 text-ink">{impact == null ? "-" : formatSigned(impact)}</span>
                <span className="block text-meta leading-4 text-ink-3">
                  Off {offense == null ? "-" : formatSigned(offense)} · Def {defense == null ? "-" : formatSigned(defense)}
                </span>
              </div>
              <p className="col-span-full text-meta leading-4 text-ink-3">
                Box component {box == null ? "-" : formatSigned(box)} · lineup component {lineup == null ? "-" : formatSigned(lineup)}
              </p>
            </div>
          );
        })}
      </div>
      {proxyLineup ? <p className="mt-2 text-meta leading-4 text-ink-3">Current-season lineup input: on/off proxy, noisier than possession RAPM.</p> : null}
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
          <span className="whitespace-nowrap">{index > 0 ? `– ${name}` : name}</span>
        </span>
      ))}
    </>
  );
}

function lineupPlusMinusDomain(lineups: LineupRow[]): DataBarDomain {
  const maxAbs = lineups.reduce((largest, lineup) => Math.max(largest, Math.abs(lineup.plus_minus)), 0);
  const limit = Math.max(10, Math.ceil((maxAbs * 1.1) / 10) * 10);
  return [-limit, limit];
}

function LineupTable({ lineups }: { lineups: LineupRow[] }) {
  const showSample = lineups.some((lineup) => lineup.sample != null);
  const domain = lineupPlusMinusDomain(lineups);
  return (
    <DataTable label="Top lineup combinations" className="min-w-[24rem] table-fixed">
      <colgroup>
        <col />
        <col className="w-12" />
        <col className="w-36 sm:w-44" />
        <col className="hidden w-12 sm:table-column" />
        {showSample && <col className="hidden w-16 md:table-column" />}
      </colgroup>
      <thead>
        <tr>
          <th scope="col" className={tableHeadCell}>Lineup</th>
          <th scope="col" className={tableHeadNumeric}>Min</th>
          <th scope="col" className={cx(tableHeadNumeric, "whitespace-nowrap")}>Plus-minus</th>
          <th scope="col" className={cx(tableHeadNumeric, "hidden sm:table-cell")}>W-L</th>
          {showSample && <th scope="col" className={cx(tableHeadCell, "hidden text-right md:table-cell")}>Sample</th>}
        </tr>
      </thead>
      <tbody>
        {lineups.map((lineup, index) => (
          <tr key={`${lineup.group}-${index}`}>
            <th scope="row" className={cx(tableCell, "font-normal leading-5 text-ink")}><LineupGroup group={lineup.group} /></th>
            <td className={cx(tableNumeric, "whitespace-nowrap")}>{Math.round(lineup.min)}</td>
            <td className={tableNumeric}>
              <span className="grid grid-cols-[minmax(2.5rem,1fr)_5ch] items-center gap-2 sm:gap-3">
                <DataBar
                  value={Number.isFinite(lineup.plus_minus) ? lineup.plus_minus : null}
                  domain={domain}
                  signed
                  tone="ink"
                  trackClassName="h-1.5 bg-line"
                  baselineClassName="w-[2px] -translate-x-1/2"
                  labelPosition="hidden"
                  className="w-full"
                  ariaLabel={`Lineup plus-minus, ${formatSigned(lineup.plus_minus)} over ${Math.round(lineup.min)} minutes`}
                />
                <span className="text-right">{formatSigned(lineup.plus_minus)}</span>
              </span>
            </td>
            <td className={cx(tableNumeric, "hidden whitespace-nowrap sm:table-cell")}>{lineup.w}-{lineup.l}</td>
            {showSample && <td className={cx(tableCell, "hidden whitespace-nowrap text-right text-meta text-ink-3 md:table-cell")}>{lineup.sample ?? "-"}</td>}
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

function zoneShotValue(zone: string) {
  const lower = zone.toLowerCase();
  return lower.includes("3") || lower.includes("corner") || lower.includes("break") || lower.includes("backcourt") ? 3 : 2;
}

function zonePointsPerShot(zone: ShotZone) {
  if (!Number.isFinite(zone.fg_pct)) return null;
  return zone.fg_pct * zoneShotValue(zone.zone);
}

function ShotProfile({ zones, team }: { zones: ShotZone[]; team?: string }) {
  const shareScale = (value: number) => `${Math.round(value * 100)}%`;
  const shareDomain = shareDomainFor(zones);
  return (
    <DataTable label="Shot zones by frequency and accuracy" className="min-w-[24rem] table-fixed">
      <colgroup>
        <col className="w-32 sm:w-36" />
        <col />
        <col className="w-16 sm:w-20" />
        <col className="w-16 sm:w-[4.5rem]" />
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
          <th scope="col" className={tableHeadNumeric}>
            <span className="block whitespace-nowrap">Pts/shot</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {zones.map((zone) => {
          const pointsPerShot = zonePointsPerShot(zone);
          return (
            <tr key={zone.zone}>
              <th scope="row" className={cx(tableCell, "font-normal leading-5 text-ink")} title={zoneLabel(zone.zone) === zone.zone ? undefined : zone.zone}>{zoneLabel(zone.zone)}</th>
              <td className={tableNumeric}>
                <span className="grid grid-cols-[minmax(2.5rem,1fr)_5.5ch] items-center gap-2 sm:gap-3">
                  <DataBar
                    value={Number.isFinite(zone.share) ? zone.share : null}
                    domain={shareDomain}
                    tone="team"
                    team={team}
                    color={surfaceTeamColor(team)}
                    trackless
                    trackClassName="h-2"
                    labelPosition="hidden"
                    className="w-full"
                    ariaLabel={`${zone.zone} share of attempts`}
                  />
                  <span className="text-right text-ink-2">{pct1(zone.share)}</span>
                </span>
              </td>
              <td className={cx(tableCell, "text-right tabular-nums text-ink-2")}>
                <span className="block font-bold leading-5 text-ink">{pct1(zone.fg_pct)}</span>
                <span className="block text-meta font-normal leading-4 text-ink-3">{Number.isFinite(zone.fga) ? `${zone.fga.toLocaleString()} FGA` : "-"}</span>
              </td>
              <td className={cx(tableNumeric, "align-top")}>
                <span className="block leading-5 text-ink">{pointsPerShot == null ? "-" : pointsPerShot.toFixed(2)}</span>
              </td>
            </tr>
          );
        })}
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
      <PopoverContent align="start" aria-label="Sources for opponent prep" className="w-96 max-w-[92vw] bg-surface text-ink">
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

function EdgeAnalysis({ a, b, provenance }: { a: PackTeam; b: PackTeam; provenance: Dossier["provenance"] }) {
  return (
    <div className="w-full min-w-0">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-ui font-bold text-ink">Net edge</h2>
        {provenance ? <ExactSourcesPopover provenance={provenance} /> : null}
      </div>
      <div className="mt-4 max-w-3xl">
        <div className="flex items-center justify-between gap-x-4">
          <EdgeLegend side={a} align="left" />
          <EdgeDeltaFigure a={a} b={b} />
          <EdgeLegend side={b} align="right" />
        </div>
        <EdgeComparisonScale a={a} b={b} />
        <div className="mt-2 grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
          <EdgeSupportingMeta side={a} align="left" />
          <EdgeSupportingMeta side={b} align="right" />
        </div>
      </div>
    </div>
  );
}

export function EdgeSection({ data }: { data: Dossier }) {
  const a = data.pack?.team;
  const b = data.pack?.opponent;
  const quantitative = a?.abbrev && b?.abbrev && a.net_rating != null && b.net_rating != null;
  if (!quantitative && !data.edge) return null;
  return (
    <section className="mt-5 w-full border-y border-line py-4">
      {quantitative ? (
        <EdgeAnalysis a={a} b={b} provenance={data.provenance} />
      ) : (
        <div>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 className="font-head text-body font-bold text-ink">Edge</h2>
            {data.provenance ? <ExactSourcesPopover provenance={data.provenance} /> : null}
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
  const { canonicalAsOf, staleKeys } = dossierFreshness(sections);
  const canonicalDate = canonicalAsOf ? compactDate(canonicalAsOf) : null;
  const freshness = (key: string) => {
    const asOf = sections[key]?.as_of;
    const stale = staleKeys.has(key);
    const divergent = Boolean(asOf && canonicalDate && compactDate(asOf) !== canonicalDate);
    return { asOf: stale || divergent ? asOf : undefined, stale };
  };
  const injuryFreshness = freshness("injuries");
  const injuryFailure = sectionFailure(sections.injuries, sections.injuries?.rows == null);
  const injuriesActive = prepareInjuries(model.injuries).active.length > 0;
  const injuryExpanded = injuryFailure != null || injuriesActive;
  return (
    <div className="mt-6 grid items-start gap-x-8 gap-y-12 xl:grid-cols-12">
      <div className="grid items-start gap-y-12 xl:col-span-6 xl:border-r xl:border-line xl:pr-8">
        <SectionShell title="Rotation shape" {...freshness("rotation")} failure={sectionFailure(sections.rotation, model.rotationPlayers.length === 0)}>
          <RotationTable key={shownOpponent} tiers={model.rotationTiers} />
          <RotationImpactPanel tiers={model.rotationTiers} />
        </SectionShell>

        <SectionShell title="Top lineups" {...freshness("top_lineups")} failure={sectionFailure(sections.top_lineups, model.lineups.length === 0)}>
          <LineupTable lineups={model.lineups} />
        </SectionShell>
      </div>

      <div className="grid items-start gap-y-12 xl:col-span-6">
        {injuryExpanded ? (
          <SectionShell title="Injury report" {...injuryFreshness} failure={injuryFailure}>
            <InjuryList injuries={model.injuries} />
          </SectionShell>
        ) : null}

        <SectionShell title="Shot profile" {...freshness("shot_profile")} failure={sectionFailure(sections.shot_profile, model.zones.length === 0)}>
          <ShotProfile zones={model.zones} team={shownOpponent} />
        </SectionShell>

        <SectionShell title="Four factors" {...freshness("four_factors")} failure={sectionFailure(sections.four_factors, !model.factors)}>
          {model.factors ? <FactorsComparison factors={model.factors} team={shownOpponent} /> : null}
        </SectionShell>

        {!injuryExpanded ? <CompactInjuryStatus injuries={model.injuries} {...injuryFreshness} /> : null}
      </div>

      <SectionShell className="xl:col-span-6" title="Recent form" {...freshness("recent_form")} failure={sectionFailure(sections.recent_form, !model.form)}>
        {model.form && (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-body font-bold text-ink">Last 10: {model.form.last10_record ?? "-"}</span>
              <FormStrip games={model.form.games ?? []} team={shownOpponent} />
              {model.form.avg_pts != null && <span className="text-ui tabular-nums text-ink-3">{model.form.avg_pts} for / {model.form.avg_opp_pts} against</span>}
            </div>
            <GamesTable games={model.form.games ?? []} team={shownOpponent} label={`${shownOpponent} recent games`} />
          </>
        )}
      </SectionShell>

      <SectionShell className="xl:col-span-6" title="Season series" {...freshness("head_to_head")} failure={sectionFailure(sections.head_to_head, !model.h2h)}>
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
