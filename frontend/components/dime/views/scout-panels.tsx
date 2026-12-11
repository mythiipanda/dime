import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { DataBar, DataBarScale, type DataBarDomain } from "@/components/ds/DataBar";
import { Button } from "@/components/ds/Button";
import { DataState } from "@/components/ds/DataState";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NBA_TEAM_ABBRS } from "@/lib/teams";
import { cn } from "@/lib/utils";
import { formatFactorValue } from "@/lib/four-factors";
import { humanizeSourceName } from "@/lib/provenance";
import { playerHeadshotUrl, teamColor } from "@/lib/team-colors";
import { playerInitials } from "@/lib/player-initials";
import { readScoutModel } from "./scout-data";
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
  return `${value >= 0 ? "+" : ""}${value.toFixed(1)}`;
}

function Source({ name, asOf, omitLabel }: { name?: string; asOf?: string; omitLabel?: boolean }) {
  if (!name) return null;
  const datePart = asOf ? `updated ${compactDate(asOf)}` : null;
  const labelPart = omitLabel ? null : humanizeSourceName(name);
  if (!labelPart && !datePart) return null;
  return (
    <span className="max-w-full text-meta font-bold leading-5 tabular-nums text-ink-2">
      {[labelPart, datePart].filter(Boolean).join(" · ")}
    </span>
  );
}

function SectionShell({ title, source, asOf, error, children, className }: { title: string; source?: string; asOf?: string; error?: string | null; children: ReactNode; className?: string }) {
  const strippedTitle = title.replace(/^[A-Z]{3} /, "").toLowerCase();
  const dupesTitle = source != null && [title.toLowerCase(), strippedTitle].includes(humanizeSourceName(source).toLowerCase());
  return (
    <section className={cn("min-w-0", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line pb-2.5">
        <div className="min-w-0">
          <h2 className="font-head text-lg font-semibold tracking-tight text-ink" style={{ wordSpacing: "0.12em" }}>{title}</h2>
        </div>
        <Source name={source} asOf={asOf} omitLabel={dupesTitle} />
      </div>
      {error ? (
        <DataState tone="error" label={error} className="mt-5" />
      ) : (
        <div className="mt-5">{children}</div>
      )}
    </section>
  );
}

function DataTable({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className="min-w-0 overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent-ink" role="region" aria-label={label} tabIndex={0}>
      <table className={cn("w-full border-collapse", className)}>{children}</table>
    </div>
  );
}

function sectionError(section: Section | undefined, missing: boolean): string | null {
  if (!missing) return null;
  if (section?.error) return section.error;
  if (section != null && section.rows == null && typeof section.note === "string") return section.note;
  return "not available";
}

const FACTOR_LABELS: Record<string, string> = {
  efg_pct: "eFG%",
  tov_pct: "TOV%",
  oreb_pct: "OREB%",
  ftr: "FTr",
};
const FACTOR_KEYS = Object.keys(FACTOR_LABELS);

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

function FactorsTable({ factors }: { factors: NonNullable<ScoutModel["factors"]> }) {
  const { offense, defense } = factors;
  return (
    <DataTable label="Four factors on offense and defense">
      <thead>
        <tr>
          <th scope="col" className={tableHeadCell}>Factor</th>
          <th scope="col" className={tableHeadNumeric}>Offense</th>
          <th scope="col" className={tableHeadNumeric}>Defense</th>
        </tr>
      </thead>
      <tbody>
        {FACTOR_KEYS.map((key) => (
          <tr key={key}>
            <th scope="row" className={cn(tableCell, "font-normal text-ink")}>{FACTOR_LABELS[key]}</th>
            <td className={tableNumeric}>{formatFactorValue(offense[key])}</td>
            <td className={tableNumeric}>{formatFactorValue(defense[key])}</td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}

function rotationNumber(value: unknown) {
  return typeof value === "number" ? value : null;
}

function TeamColorDot({ abbrev, className }: { abbrev?: string; className?: string }) {
  const color = teamColor(abbrev);
  if (!color) return null;
  return <span className={cn("pointer-events-none inline-block size-2.5 shrink-0 rounded-full", className)} style={{ backgroundColor: color }} aria-hidden="true" />;
}

function EdgeComparisonTable({ a, b, winnerSide, tied, trailing }: { a: PackTeam; b: PackTeam; winnerSide: PackTeam | null; tied: boolean; trailing?: ReactNode }) {
  const headCell = "whitespace-nowrap px-3 pb-2 text-right text-meta font-bold text-ink-2 last:pr-0 sm:px-4";
  const numCell = "whitespace-nowrap px-3 py-2.5 text-right align-baseline tabular-nums text-ui text-ink-2 last:pr-0 sm:px-4";
  const delta = Math.abs(Number(a.net_rating) - Number(b.net_rating));
  return (
    <DataTable label="Team comparison" className="w-full table-auto tabular-nums">
      <thead>
        <tr>
          <th scope="col" className="pb-2 pr-3 text-left"><span className="sr-only">Team</span></th>
          <th scope="col" className={cn(headCell, "text-ink")}>Net</th>
          <th scope="col" className={cn(headCell, "font-normal text-ink-3")}>Rk</th>
          <th scope="col" className={headCell}>Record</th>
          <th scope="col" className={cn(headCell, "hidden sm:table-cell")}>Off</th>
          <th scope="col" className={cn(headCell, "hidden sm:table-cell")}>Def</th>
          <th scope="col" className={cn(headCell, "hidden sm:table-cell")}>Top unit +/-</th>
        </tr>
      </thead>
      <tbody>
        {[a, b].map((side) => {
          const topLineup = side.top_lineups?.[0];
          const topUnit = topLineup?.PLUS_MINUS;
          const topUnitMin = typeof topLineup?.MIN === "number" ? Math.round(topLineup.MIN) : null;
          return (
            <tr key={side.abbrev} className="border-t border-line">
              <th scope="row" className="whitespace-nowrap py-2.5 pr-3 text-left">
                <span className="flex items-center gap-1.5 text-ui font-bold text-ink">
                  <TeamColorDot abbrev={side.abbrev} />
                  {side.abbrev}
                </span>
              </th>
              <td className="whitespace-nowrap px-3 py-2 text-right align-baseline tabular-nums text-lg font-bold leading-7 text-ink sm:px-4">
                {typeof side.net_rating === "number" ? formatSigned(side.net_rating) : "-"}
              </td>
              <td className="whitespace-nowrap px-3 py-2.5 text-right align-baseline tabular-nums text-meta text-ink-3 sm:px-4">
                {side.net_rank != null ? `#${side.net_rank}` : "-"}
              </td>
              <td className={cn(numCell, "font-semibold text-ink")}>{side.record ?? "-"}</td>
              <td className={cn(numCell, "hidden sm:table-cell")}>{typeof side.off_rating === "number" ? side.off_rating.toFixed(1) : "-"}</td>
              <td className={cn(numCell, "hidden sm:table-cell")}>{typeof side.def_rating === "number" ? side.def_rating.toFixed(1) : "-"}</td>
              <td className={cn(numCell, "hidden sm:table-cell")}>
                {typeof topUnit === "number" ? (
                  <span className="whitespace-nowrap">
                    <span className="font-semibold text-ink">{formatSigned(topUnit)}</span>
                    {topUnitMin != null ? <span className="text-meta text-ink-3"> in {topUnitMin} min</span> : null}
                  </span>
                ) : "-"}
              </td>
            </tr>
          );
        })}
      </tbody>
      <tfoot>
        <tr className="border-t border-line-strong">
          <th scope="row" className="whitespace-nowrap py-2.5 pr-3 text-left text-meta font-bold text-ink-3">Net edge</th>
          <td className="whitespace-nowrap px-3 py-2 text-right align-baseline tabular-nums sm:px-4">
            <span className="inline-flex items-center gap-1.5 text-body font-bold leading-7 text-ink">
              {winnerSide ? <TeamColorDot abbrev={winnerSide.abbrev} /> : null}
              {tied ? "Even" : `${winnerSide?.abbrev ?? ""} ${formatSigned(delta)}`.trim()}
            </span>
          </td>
          <td colSpan={5} className="py-1.5 pl-4 text-right align-middle">{trailing}</td>
        </tr>
      </tfoot>
    </DataTable>
  );
}

const ROTATION_CORE_ROWS = 9;

function RotationTable({ players, teamAbbrev }: { players: RotationPlayer[]; teamAbbrev?: string }) {
  const [expanded, setExpanded] = useState(false);
  const collapsible = players.length > ROTATION_CORE_ROWS + 1;
  const shown = collapsible && !expanded ? players.slice(0, ROTATION_CORE_ROWS) : players;
  const hiddenCount = players.length - shown.length;
  const tint = teamColor(teamAbbrev);
  const maxPts = Math.max(...players.map((player) => rotationNumber(player.PPG) ?? 0), 0.01);
  const ppgDomain: DataBarDomain = [0, Math.max(40, Math.ceil(maxPts))];
  return (
    <div className="min-w-0">
      <DataTable label={`${players.length} player rotation rows`}>
        <thead>
          <tr>
            <th scope="col" className={tableHeadCell}>Player</th>
            <th scope="col" className={cn(tableHeadNumeric, "pl-6")}>MPG</th>
            <th scope="col" className={cn(tableHeadNumeric, "w-44 pl-6")}>
              <span className="grid grid-cols-[minmax(3rem,1fr)_4.5ch] items-center gap-3">
                <DataBarScale domain={ppgDomain} format={(value) => value.toFixed(0)} showMidpoint={false} className="w-full" />
                <span className="text-right">PPG</span>
              </span>
            </th>
            <th scope="col" className={cn(tableHeadNumeric, "pl-6")}>On/off</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((player, index) => {
            const name = String(player.PLAYER ?? "?");
            const mpg = rotationNumber(player.MPG);
            const pts = rotationNumber(player.PPG);
            const diff = rotationNumber(player.DIFF);
            const headshot = playerHeadshotUrl(player.PLAYER_ID);
            return (
              <tr key={`${name}-${index}`}>
                <th scope="row" className={cn(tableCell, "whitespace-nowrap font-normal text-ink")}>
                  <span className="flex items-center gap-2.5">
                    <span
                      className="ds-player-avatar relative overflow-hidden"
                      aria-hidden="true"
                      style={tint ? { backgroundColor: `color-mix(in srgb, ${tint} 22%, transparent)` } : undefined}
                    >
                      <span className="flex size-full items-center justify-center font-bold leading-none tracking-wide text-ink" style={{ fontSize: 10 }}>
                        {playerInitials(name)}
                      </span>
                      {headshot ? <img src={headshot} alt="" loading="lazy" className="absolute inset-0 size-full rounded-full object-cover object-top" onError={(event) => { event.currentTarget.style.display = "none"; }} /> : null}
                    </span>
                    <span>{name}</span>
                  </span>
                </th>
                <td className={cn(tableNumeric, "pl-6")}>{mpg == null ? "-" : mpg.toFixed(1)}</td>
                <td className={cn(tableNumeric, "pl-6")}>
                  <span className="grid grid-cols-[minmax(3rem,1fr)_4.5ch] items-center gap-3">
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
                <td className={cn(tableNumeric, "pl-6")}>{diff == null ? "-" : formatSigned(diff)}</td>
              </tr>
            );
          })}
        </tbody>
      </DataTable>
      {collapsible ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-control py-1.5 text-meta font-bold text-ink-3 transition-colors duration-150 hover:bg-field hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink"
        >
          <ChevronDown className={cn("size-3.5 transition-transform duration-150", expanded && "rotate-180")} aria-hidden="true" />
          {expanded ? "Show fewer" : `${hiddenCount} more`}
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
            <td className={cn(tableNumeric, "whitespace-nowrap")}>{lineup.plus_minus >= 0 ? "+" : ""}{lineup.plus_minus}</td>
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

type EdgeFact = { label: string; value: string };

function edgeContextFacts(data: Dossier, a: PackTeam, b: PackTeam): EdgeFact[] {
  const model = readScoutModel(data);
  const facts: EdgeFact[] = [];
  if (model.form?.last10_record && b.abbrev) {
    facts.push({ label: "Last 10", value: `${b.abbrev} ${model.form.last10_record}` });
  }
  const meetings = (model.h2h?.games ?? []).filter((game) => game.date);
  const latest = meetings.slice().sort((left, right) => Date.parse(right.date) - Date.parse(left.date))[0];
  if (latest && a.abbrev && b.abbrev && latest.pts != null && latest.opp_pts != null) {
    const date = compactDate(latest.date);
    facts.push({
      label: "Last meeting",
      value: `${date ? `${date} · ` : ""}${b.abbrev} ${latest.pts}–${latest.opp_pts} ${a.abbrev}`,
    });
  }
  if (typeof b.injury_count === "number") {
    const { active, stale } = prepareInjuries(model.injuries);
    const statuses = new Map<string, number>();
    for (const injury of active) {
      if (typeof injury.status !== "string" || !injury.status.trim()) continue;
      const status = injury.status.trim().toLowerCase().replace(/\s+/g, " ");
      statuses.set(status, (statuses.get(status) ?? 0) + 1);
    }
    const statusSummary = [...statuses.entries()]
      .slice(0, 2)
      .map(([status, count]) => `${count} ${status}`)
      .join(" · ");
    let value: string;
    if (active.length > 0) {
      value = statusSummary || `${active.length} ${active.length === 1 ? "player" : "players"}`;
    } else if (stale.length > 0) {
      value = "0 current";
    } else {
      value = b.injury_count === 0 ? "None" : `${b.injury_count} ${b.injury_count === 1 ? "player" : "players"}`;
    }
    if (stale.length > 0) {
      value = `${value} · ${stale.length} earlier short-term`;
    }
    facts.push({ label: "Injury report", value });
  }
  return facts;
}

function EdgeFacts({ facts }: { facts: EdgeFact[] }) {
  return (
    <dl className="grid content-start gap-3 border-t border-line pt-3 text-meta leading-5 lg:border-l lg:border-t-0 lg:pl-5 lg:pt-0">
      {facts.map((fact) => (
        <div key={fact.label}>
          <dt className="font-bold text-ink-3">{fact.label}</dt>
          <dd className="mt-0.5 font-semibold tabular-nums text-ink">{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function EdgeAnalysis({ a, b, provenance }: { a: PackTeam; b: PackTeam; provenance: Dossier["provenance"] }) {
  const tied = a.net_rating === b.net_rating;
  const winnerSide = tied ? null : Number(a.net_rating) >= Number(b.net_rating) ? a : b;
  const thin = [a, b]
    .filter((side) => (side.top_lineups ?? [])[0]?.SAMPLE_TIER === "medium")
    .map((side) => side.abbrev ?? "");
  const trailing = provenance ? (
    <div className="flex items-center justify-end">
      <ExactSourcesPopover provenance={provenance} />
    </div>
  ) : undefined;
  return (
    <div className="w-full min-w-0">
      <EdgeComparisonTable a={a} b={b} winnerSide={winnerSide} tied={tied} trailing={trailing} />
      {thin.length > 0 ? <div className="mt-1.5 text-meta leading-5 tabular-nums text-ink-3">Lineup sample: {thin.join(" and ")} 50–100 min</div> : null}
    </div>
  );
}

export function EdgeSection({ data }: { data: Dossier }) {
  const a = data.pack?.team;
  const b = data.pack?.opponent;
  if (!data.edge) return null;
  const quantitative = a?.abbrev && b?.abbrev && a.net_rating != null && b.net_rating != null;
  const facts = quantitative ? edgeContextFacts(data, a, b) : [];
  return (
    <section className="mt-2 w-full border-y border-line bg-surface px-4 py-3.5 sm:px-5">
      {quantitative ? (
        <div className={facts.length ? "grid gap-5 lg:grid-cols-[minmax(0,1fr)_12rem]" : undefined}>
          <EdgeAnalysis a={a} b={b} provenance={data.provenance} />
          {facts.length ? <EdgeFacts facts={facts} /> : null}
        </div>
      ) : (
        <div>
          <h2 className="font-head text-body font-bold text-ink">Edge</h2>
          <p className="mt-2 max-w-4xl font-head text-xl leading-7 font-bold tracking-tight text-ink">{data.edge}</p>
        </div>
      )}
    </section>
  );
}

export function TeamSelect({ id, value, onChange }: { id: string; value: string; onChange: (team: string) => void }) {
  return (
    <span className="relative flex-1">
      <TeamColorDot abbrev={value} className="absolute left-3.5 top-1/2 -translate-y-1/2" />
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)} className={matchupSelectClass}>
        {NBA_TEAM_ABBRS.map((team) => <option key={team} value={team}>{team}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden="true" />
    </span>
  );
}

export function DossierSections({ model, shownTeam, shownOpponent }: { model: ScoutModel; shownTeam: string; shownOpponent: string }) {
  const { sections } = model;
  return (
    <div className="mt-6 grid items-start gap-x-8 gap-y-12 xl:grid-cols-12">
      <div className="grid items-start gap-y-12 xl:col-span-7 xl:border-r xl:border-line xl:pr-8">
        <SectionShell title="Rotation shape" source={sections.rotation?.source} error={sectionError(sections.rotation, model.rotationPlayers.length === 0)}>
          <RotationTable key={shownOpponent} players={model.rotationPlayers} teamAbbrev={shownOpponent} />
        </SectionShell>

        <SectionShell title="Top lineups" source={sections.top_lineups?.source} asOf={sections.top_lineups?.as_of} error={sectionError(sections.top_lineups, model.lineups.length === 0)}>
          <LineupTable lineups={model.lineups} />
        </SectionShell>
      </div>

      <div className="grid items-start gap-y-12 xl:col-span-5">
        <SectionShell title="Injury report" source={sections.injuries?.source} asOf={sections.injuries?.as_of} error={sectionError(sections.injuries, sections.injuries?.rows == null)}>
          <InjuryList injuries={model.injuries} />
        </SectionShell>

        <SectionShell title="Four factors" source={sections.four_factors?.source} asOf={sections.four_factors?.as_of} error={sectionError(sections.four_factors, !model.factors)}>
          {model.factors ? <FactorsTable factors={model.factors} /> : null}
        </SectionShell>

        <SectionShell title="Shot profile" source={sections.shot_profile?.source} asOf={sections.shot_profile?.as_of} error={sectionError(sections.shot_profile, model.zones.length === 0)}>
          <ShotProfile zones={model.zones} opponent={shownOpponent} />
        </SectionShell>
      </div>

      <SectionShell className="xl:col-span-6" title="Recent form" source={sections.recent_form?.source} asOf={sections.recent_form?.as_of} error={sectionError(sections.recent_form, !model.form)}>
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

      <SectionShell className="xl:col-span-6" title="Season series" source={sections.head_to_head?.source} asOf={sections.head_to_head?.as_of} error={sectionError(sections.head_to_head, !model.h2h)}>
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
