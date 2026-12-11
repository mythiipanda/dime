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

const tableHeadCell = "border-b border-line-strong py-2 pr-3 text-left text-meta font-bold text-ink-3 last:pr-0";
const tableHeadNumeric = cn(tableHeadCell, "text-right tabular-nums");
const tableCell = "border-b border-line py-2 pr-3 text-left align-middle text-ui text-ink-2 last:pr-0";
const tableNumeric = cn(tableCell, "text-right tabular-nums text-ink");
const matchupSelectClass = "h-full w-full cursor-pointer appearance-none rounded-full bg-transparent pl-8 pr-7 text-ui font-bold text-ink outline-none transition-colors duration-150 hover:bg-field focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink";

function compactDate(value?: string) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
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

function StaleNote({ asOf }: { asOf?: string }) {
  const date = asOf ? compactDate(asOf) : null;
  if (!date) return null;
  return (
    <span className="max-w-full text-meta font-normal leading-5 tabular-nums text-ink-3">
      Older data · as of {date}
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
        {stale ? <StaleNote asOf={asOf} /> : null}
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

function sectionError(section: Section | undefined, missing: boolean): string | null {
  if (!missing) return null;
  if (section?.error) return section.error;
  if (section != null && section.rows == null && typeof section.note === "string") return section.note;
  return "not available";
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

function FactorsComparison({ factors, team }: { factors: NonNullable<ScoutModel["factors"]>; team: string }) {
  const { offense, defense } = factors;
  const rows = FACTOR_KEYS.map((key) => {
    const off = finiteFactor(offense[key]);
    const def = finiteFactor(defense[key]);
    return { key, label: FACTOR_LABELS[key], offense: off, defense: def, delta: directionalFactorDelta(key, off, def) };
  });
  const largestDelta = rows.reduce((largest, row) => Math.max(largest, Math.abs(row.delta ?? 0)), 5);
  const limit = Math.ceil(largestDelta);
  const domain: DataBarDomain = [-limit, limit];
  return (
    <div role="group" aria-label={`Four factors for ${team} on defense and offense, with the gap between the two`}>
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
                trackClassName="h-2 bg-line"
                baselineClassName="w-[2px] -translate-x-1/2"
                labelPosition="hidden"
                className="w-full"
                ariaLabel={factorSummary(row.label, row.offense, row.defense, row.delta)}
              />
            </span>
            <span className="text-right text-ui tabular-nums text-ink-2">{formatFactorValue(row.offense)}</span>
            <span className="text-right text-ui font-bold tabular-nums text-ink">{factorGapLabel(row.delta)}</span>
          </div>
        ))}
      </div>
      <p className="mt-3 text-meta leading-5 text-ink-3">Gap in percentage points, adjusted so right of zero always favors the offense.</p>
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

function EdgeComparisonTable({ a, b }: { a: PackTeam; b: PackTeam }) {
  const headCell = "whitespace-nowrap px-2 pb-2 text-right text-meta font-bold text-ink-2 last:pr-0";
  const numCell = "whitespace-nowrap px-2 py-2.5 text-right align-baseline tabular-nums text-ui text-ink-2 last:pr-0";
  return (
    <DataTable label="Team comparison" className="table-fixed tabular-nums" widthClassName="w-max">
      <colgroup>
        <col className="w-16" />
        <col className="w-[4.75rem]" />
        <col className="w-11" />
        <col className="w-[4.25rem]" />
        <col className="w-0 sm:w-[4.25rem]" />
        <col className="w-0 sm:w-[4.25rem]" />
        <col className="w-0 md:w-40" />
      </colgroup>
      <thead>
        <tr>
          <th scope="col" className="pb-2 pr-2 text-left"><span className="sr-only">Team</span></th>
          <th scope="col" className={cn(headCell, "text-ink")}>Net</th>
          <th scope="col" className={cn(headCell, "font-normal text-ink-3")}>Rk</th>
          <th scope="col" className={headCell}>Record</th>
          <th scope="col" className={cn(headCell, "hidden sm:table-cell")}>Off</th>
          <th scope="col" className={cn(headCell, "hidden sm:table-cell")}>Def</th>
          <th scope="col" className={cn(headCell, "hidden md:table-cell")}>Top unit +/- per 48</th>
        </tr>
      </thead>
      <tbody>
        {[a, b].map((side) => {
          const topLineup = side.top_lineups?.[0];
          const topUnit = typeof topLineup?.PLUS_MINUS === "number" ? topLineup.PLUS_MINUS : null;
          const topUnitMin = typeof topLineup?.MIN === "number" && topLineup.MIN > 0 ? Math.round(topLineup.MIN) : null;
          const topUnitPer48 = topUnit != null && topUnitMin != null ? (topUnit / topUnitMin) * 48 : null;
          return (
            <tr key={side.abbrev} className="border-t border-line">
              <th scope="row" className="whitespace-nowrap py-2.5 pr-2 text-left">
                <span className="flex items-center gap-1.5 text-ui font-bold text-ink">
                  <TeamColorDot abbrev={side.abbrev} />
                  {side.abbrev}
                </span>
              </th>
              <td className="whitespace-nowrap px-2 py-2 text-right align-baseline tabular-nums text-lg font-bold leading-7 text-ink">
                {typeof side.net_rating === "number" ? formatSigned(side.net_rating) : "-"}
              </td>
              <td className="whitespace-nowrap px-2 py-2.5 text-right align-baseline tabular-nums text-meta text-ink-3">
                {side.net_rank != null ? `#${side.net_rank}` : "-"}
              </td>
              <td className={cn(numCell, "font-semibold text-ink")}>{side.record ?? "-"}</td>
              <td className={cn(numCell, "hidden sm:table-cell")}>{typeof side.off_rating === "number" ? side.off_rating.toFixed(1) : "-"}</td>
              <td className={cn(numCell, "hidden sm:table-cell")}>{typeof side.def_rating === "number" ? side.def_rating.toFixed(1) : "-"}</td>
              <td className={cn(numCell, "hidden md:table-cell")}>
                {topUnitPer48 != null ? (
                  <span className="whitespace-nowrap">
                    <span className="font-semibold text-ink">{formatSigned(topUnitPer48)}</span>
                    <span className="text-meta text-ink-3"> in {topUnitMin} min</span>
                  </span>
                ) : "-"}
              </td>
            </tr>
          );
        })}
      </tbody>
    </DataTable>
  );
}

const ROTATION_CORE_ROWS = 9;

function RotationRow({ player, ppgDomain, teamAbbrev }: { player: RotationPlayer; ppgDomain: DataBarDomain; teamAbbrev?: string }) {
  const name = String(player.PLAYER ?? "?");
  const mpg = rotationNumber(player.MPG);
  const pts = rotationNumber(player.PPG);
  const diff = rotationNumber(player.DIFF);
  return (
    <tr>
      <th scope="row" className={cn(tableCell, "overflow-hidden text-ellipsis whitespace-nowrap font-normal text-ink")} title={name}>{name}</th>
      <td className={tableNumeric}>{mpg == null ? "-" : mpg.toFixed(1)}</td>
      <td className={tableNumeric}>
        <span className="grid grid-cols-[minmax(2.5rem,1fr)_4.5ch] items-center gap-2 sm:grid-cols-[minmax(4rem,1fr)_4.5ch] sm:gap-3">
          <DataBar
            value={pts}
            domain={ppgDomain}
            tone="team"
            team={teamAbbrev}
            trackClassName="h-2 bg-line-strong"
            labelPosition="hidden"
            format={(value) => value.toFixed(0)}
            className="w-full"
            ariaLabel={`${name} points per game`}
          />
          <span className="text-right font-bold text-ink">{pts == null ? "-" : pts.toFixed(1)}</span>
        </span>
      </td>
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

function RotationTable({ tiers, teamAbbrev }: { tiers: ScoutModel["rotationTiers"]; teamAbbrev?: string }) {
  const [expanded, setExpanded] = useState(false);
  const core = tiers.core;
  const bench = tiers.bench;
  const fringe = tiers.fringe;
  const all = [...core, ...bench, ...fringe];
  const tiered = core.length > 0 && bench.length + fringe.length > 0;
  const maxPts = Math.max(...all.map((player) => rotationNumber(player.PPG) ?? 0), 0.01);
  const ppgDomain: DataBarDomain = [0, Math.max(40, Math.ceil(maxPts))];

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
  const rowProps = { ppgDomain, teamAbbrev };
  const rowKey = (player: RotationPlayer, index: number) => `${String(player.PLAYER ?? "?")}-${index}`;

  return (
    <div className="min-w-0">
      <DataTable label={`${all.length} player rotation rows`} className="table-fixed">
        <colgroup>
          <col className="w-36" />
          <col className="w-14" />
          <col />
          <col className="w-16" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className={tableHeadCell}>Player</th>
            <th scope="col" className={tableHeadNumeric}>MPG</th>
            <th scope="col" className={tableHeadNumeric}>
              <span className="grid grid-cols-[minmax(2.5rem,1fr)_4.5ch] items-center gap-2 sm:grid-cols-[minmax(4rem,1fr)_4.5ch] sm:gap-3">
                <DataBarScale domain={ppgDomain} format={(value) => value.toFixed(0)} showMidpoint={false} className="w-full" />
                <span className="text-right">PPG</span>
              </span>
            </th>
            <th scope="col" className={tableHeadNumeric}>On/off</th>
          </tr>
        </thead>
        <tbody>
          {(tiered ? core : visible).map((player, index) => (
            <RotationRow key={rowKey(player, index)} player={player} {...rowProps} />
          ))}
          {grouped.map((group) => (
            <Fragment key={group.label}>
              <TierLabelRow label={group.label} />
              {group.players.map((player, index) => (
                <RotationRow key={`${group.label}-${rowKey(player, index)}`} player={player} {...rowProps} />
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
          <th scope="col" className={tableHeadNumeric}>+/-</th>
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

function ShotProfile({ zones, opponent }: { zones: ShotZone[]; opponent?: string }) {
  const shareColumns = "grid-cols-[minmax(5rem,8rem)_minmax(0,1fr)_3.25rem] sm:grid-cols-[9rem_minmax(0,1fr)_3.25rem_auto] xl:grid-cols-[9rem_minmax(0,1fr)_3.25rem]";
  return (
    <div className="grid gap-y-3">
      <div className={cn("grid items-end gap-x-3", shareColumns)}>
        <span aria-hidden="true" />
        <DataBarScale
          domain={[0, 1]}
          format={(value) => `${(value * 100).toFixed(0)}%`}
          className="w-full"
        />
        <span className="text-right text-meta font-bold leading-none text-ink-3">Share</span>
        <span className="hidden text-right text-meta font-bold leading-none text-ink-3 sm:block xl:hidden">Volume</span>
      </div>
      {zones.map((zone) => (
        <div key={zone.zone} className={cn("grid items-center gap-x-3", shareColumns)}>
          <span className="min-w-0 truncate text-ui text-ink">{zone.zone}</span>
          <DataBar
            value={zone.share}
            domain={[0, 1]}
            tone="team"
            team={opponent}
            trackClassName="h-2 bg-line-strong"
            labelPosition="hidden"
            format={(value) => `${(value * 100).toFixed(0)}%`}
            className="w-full"
            ariaLabel={`${zone.zone} shot-frequency share`}
          />
          <span className="text-right text-ui font-bold tabular-nums text-ink">{pct1(zone.share)}</span>
          <span className="hidden whitespace-nowrap text-right text-meta tabular-nums text-ink-3 sm:block xl:hidden">{zone.fga.toLocaleString()} FGA · {pct1(zone.fg_pct)} FG</span>
        </div>
      ))}
    </div>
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

function truncateAtWord(text: string, limit: number) {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const lastSpace = cut.lastIndexOf(" ");
  const end = lastSpace > limit * 0.6 ? lastSpace : limit;
  return `${cut.slice(0, end).trimEnd()}…`;
}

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
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-ui font-bold text-ink">Injury report</h2>
        <p className="text-ui text-ink-3">No current injuries listed</p>
        {stale ? <StaleNote asOf={asOf} /> : null}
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

function ExactSourcesPopover({ provenance }: { provenance: Dossier["provenance"] }) {
  if (!provenance) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="xs" variant="quiet" className="whitespace-nowrap px-0 text-ink-2">Inspect exact sources</Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Exact sources for opponent prep" className="w-96 max-w-[92vw] bg-surface text-ink">
        <dl className="grid grid-cols-[140px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-meta leading-5">
          {provenance.warehouse_id ? <><dt className="text-ink-3">Warehouse reference</dt><dd className="break-all text-ink-2">{provenance.warehouse_id}</dd></> : null}
          {(provenance.sources ?? []).map((source, index) => <div key={`${source.section}-${source.table}-${index}`} className="contents">
            <dt className="text-ink-3">{source.section || `Source ${index + 1}`}</dt>
            <dd className="break-all text-ink-2">{source.table || "Not recorded"}{source.as_of ? ` · ${source.as_of}` : ""}{source.note ? ` · ${source.note}` : ""}</dd>
          </div>)}
        </dl>
      </PopoverContent>
    </Popover>
  );
}

function NetRatingScale({ a, b }: { a: PackTeam; b: PackTeam }) {
  const aRating = Number(a.net_rating);
  const bRating = Number(b.net_rating);
  if (!Number.isFinite(aRating) || !Number.isFinite(bRating)) return null;
  const low = Math.min(aRating, bRating);
  const high = Math.max(aRating, bRating);
  const extent = Math.max(10, Math.ceil(Math.max(Math.abs(aRating), Math.abs(bRating))));
  const domain: DataBarDomain = [-extent, extent];
  const width = domain[1] - domain[0];
  if (!(width > 0)) return null;
  const position = (value: number) => ((value - domain[0]) / width) * 100;
  const lowSide = aRating <= bRating ? a : b;
  const highSide = lowSide === a ? b : a;
  const lowPos = position(low);
  const highPos = position(high);
  const dots = [
    { side: lowSide, pos: lowPos, rating: low },
    { side: highSide, pos: highPos, rating: high },
  ];
  const summary = dots
    .map(({ side, rating }) => `${side.abbrev} net rating ${formatSigned(rating)}`)
    .join(", ");
  return (
    <div className="relative" role="img" aria-label={`Net ratings on a shared scale: ${summary}`}>
      <DataBarScale domain={domain} signed showMidpoint={false} format={(value) => formatSignedNumber(value, 0)} className="w-full" />
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-0">
        <span className="absolute top-0 h-2.5 w-px -translate-x-1/2 -translate-y-1/2 bg-line-strong" style={{ left: `${position(0)}%` }} />
        {highPos - lowPos > 0.5 ? (
          <span className="absolute top-0 h-[3px] -translate-y-1/2 rounded-full bg-line-strong" style={{ left: `${lowPos}%`, width: `${highPos - lowPos}%` }} />
        ) : null}
        {dots.map(({ side, pos }) => {
          const color = teamColor(side.abbrev);
          return (
            <span
              key={`${side.abbrev}-${pos}`}
              className={cn("absolute top-0 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface", !color && "bg-ink")}
              style={{ left: `${pos}%`, ...(color ? { backgroundColor: color } : {}) }}
            />
          );
        })}
      </div>
    </div>
  );
}

function EdgeAnalysis({ a, b, provenance, canonicalAsOf }: { a: PackTeam; b: PackTeam; provenance: Dossier["provenance"]; canonicalAsOf?: string | null }) {
  const tied = a.net_rating === b.net_rating;
  const winnerSide = tied ? null : Number(a.net_rating) >= Number(b.net_rating) ? a : b;
  const delta = Math.abs(Number(a.net_rating) - Number(b.net_rating));
  const thin = [a, b]
    .filter((side) => (side.top_lineups ?? [])[0]?.SAMPLE_TIER === "medium")
    .map((side) => side.abbrev ?? "");
  const canonicalDate = canonicalAsOf ? compactDate(canonicalAsOf) : null;
  return (
    <div className="w-full min-w-0">
      <div className="grid gap-x-10 gap-y-4 lg:grid-cols-[max-content_minmax(10rem,1fr)] lg:items-center">
        <div className="min-w-0">
          <EdgeComparisonTable a={a} b={b} />
          {thin.length > 0 ? <div className="mt-1.5 whitespace-nowrap text-meta leading-5 tabular-nums text-ink-3">Lineup sample: {thin.join(" and ")} 50–100 min</div> : null}
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <span className="text-meta font-bold text-ink-3">Net edge</span>
            <span className="flex items-center gap-2 font-head text-xl font-bold leading-tight tracking-tight text-ink">
              {winnerSide ? <TeamColorDot abbrev={winnerSide.abbrev} /> : null}
              <span className="tabular-nums">{tied ? "Even" : `${winnerSide?.abbrev ?? ""} ${formatSigned(delta)}`.trim()}</span>
            </span>
          </div>
          <div className="mt-2.5">
            <NetRatingScale a={a} b={b} />
          </div>
        </div>
      </div>
      {canonicalDate || provenance ? (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-x-4 gap-y-1">
          {canonicalDate ? <span className="whitespace-nowrap text-meta tabular-nums text-ink-3">Dossier as of {canonicalDate}</span> : null}
          {provenance ? <ExactSourcesPopover provenance={provenance} /> : null}
        </div>
      ) : null}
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
    <section className="mt-2 w-full border-y border-line bg-surface px-4 py-3.5 sm:px-5">
      {quantitative ? (
        <EdgeAnalysis a={a} b={b} provenance={data.provenance} canonicalAsOf={canonicalAsOf} />
      ) : (
        <div>
          <h2 className="font-head text-body font-bold text-ink">Edge</h2>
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
      <div className="grid items-start gap-y-12 xl:col-span-7 xl:border-r xl:border-line xl:pr-8">
        <SectionShell title="Rotation shape" {...freshness("rotation")} error={sectionError(sections.rotation, model.rotationPlayers.length === 0)}>
          <RotationTable key={shownOpponent} tiers={model.rotationTiers} teamAbbrev={shownOpponent} />
        </SectionShell>

        <SectionShell title="Top lineups" {...freshness("top_lineups")} error={sectionError(sections.top_lineups, model.lineups.length === 0)}>
          <LineupTable lineups={model.lineups} />
        </SectionShell>
      </div>

      <div className="grid items-start gap-y-12 xl:col-span-5">
        {injuryExpanded ? (
          <SectionShell title="Injury report" {...injuryFreshness} error={injuryError}>
            <InjuryList injuries={model.injuries} />
          </SectionShell>
        ) : null}

        <SectionShell title="Shot profile" {...freshness("shot_profile")} error={sectionError(sections.shot_profile, model.zones.length === 0)}>
          <ShotProfile zones={model.zones} opponent={shownOpponent} />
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
