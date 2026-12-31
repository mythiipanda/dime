import { useMemo, useState, type DragEvent, type ReactNode } from "react";
import { Skeleton } from "@/components/ds/Skeleton";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { TextField } from "@/components/ds/TextField";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { teamColor } from "@/lib/team-colors";
import { CheckIcon } from "@phosphor-icons/react/dist/ssr/Check";
import { CaretDownIcon } from "@phosphor-icons/react/dist/ssr/CaretDown";
import { FunnelIcon } from "@phosphor-icons/react/dist/ssr/Funnel";
import { Headshot } from "./Headshot";
import type { Assets, Package, Pick as DraftPick, RosterPlayer } from "./trade-types";
import {
  money,
  normalizePlayerName,
  playerButton,
  TRADE_SEASON,
} from "./trade-utils";
import { pickKey, pickLabel } from "./pick-utils";
import { ContinuationFade, useScrollContinuation } from "@/components/dime/scroll-continuation";

export type RosterViewState = {
  query: string;
  sort: string;
};

export const defaultRosterView: RosterViewState = {
  query: "",
  sort: "salary-desc",
};

const SORT_OPTIONS = ["salary-desc", "salary-asc", "name"] as const;
const SORT_LABELS = {
  "salary-desc": "Salary high to low",
  "salary-asc": "Salary low to high",
  name: "Name A–Z",
} as const;

const rosterColumnGrid =
  "grid grid-cols-[minmax(0,1fr)_4.75rem_2.25rem] items-center gap-2 @min-[26rem]:grid-cols-[minmax(0,1fr)_7rem_5rem_2.25rem] @min-[26rem]:gap-2";
const rosterColumnGridMirrored =
  "grid grid-cols-[2.25rem_4.75rem_minmax(0,1fr)] items-center gap-2 @min-[26rem]:grid-cols-[2.25rem_5rem_7rem_minmax(0,1fr)] @min-[26rem]:gap-2";
const rosterColumnGridCompact =
  "grid grid-cols-[minmax(0,1fr)_4.75rem_2.25rem] items-center gap-2 sm:grid-cols-[minmax(0,1fr)_5rem_2.25rem] sm:gap-2";
const rosterColumnGridCompactMirrored =
  "grid grid-cols-[2.25rem_4.75rem_minmax(0,1fr)] items-center gap-2 sm:grid-cols-[2.25rem_5rem_minmax(0,1fr)] sm:gap-2";

function rosterGridClass(showContract: boolean, mirrored: boolean) {
  if (showContract) return mirrored ? rosterColumnGridMirrored : rosterColumnGrid;
  return mirrored ? rosterColumnGridCompactMirrored : rosterColumnGridCompact;
}

function RosterColumnHeader({
  showContract,
  mirrored,
  controls,
}: {
  showContract: boolean;
  mirrored: boolean;
  controls?: ReactNode;
}) {
  const playerLabel = <span className="min-w-0 truncate">Player</span>;
  const controlCell = controls ? <span className="flex shrink-0 items-center">{controls}</span> : null;
  const playerCell = (
    <span className={`flex min-w-0 items-center gap-1 ${mirrored ? "order-4" : "order-1"}`}>
      {mirrored ? (
        <>{playerLabel}{controlCell}</>
      ) : (
        <>{controlCell}{playerLabel}</>
      )}
    </span>
  );
  const contractCell = showContract ? (
    <span className={`truncate @max-[26rem]:hidden ${mirrored ? "order-3 text-left" : "order-2 text-right"}`}>Contract</span>
  ) : null;
  const salaryCell = (
    <span className={`truncate ${mirrored ? "order-2 text-left" : "order-3 text-right"}`} title={`${TRADE_SEASON} salary`}>Salary</span>
  );
  const stateCell = <span aria-hidden="true" className={mirrored ? "order-1" : "order-4"} />;
  return (
    <div
      data-roster-header
      className={`${rosterGridClass(showContract, mirrored)} sticky top-0 z-10 h-8 border-b border-material-line bg-material-inset px-4 text-meta font-medium text-ink-3 any-pointer-coarse:h-11`}
    >
      {playerCell}
      {contractCell}
      {salaryCell}
      {stateCell}
    </div>
  );
}

function rosterHasContract(roster: Assets | undefined) {
  return roster?.state === "ready" && roster.players.some((player) => player.contract);
}

function visibleRosterPlayers(
  roster: Assets | undefined,
  query: string,
  sort: string,
): RosterPlayer[] {
  if (roster?.state !== "ready") return [];
  const needle = normalizePlayerName(query);
  const filtered = needle
    ? roster.players.filter((player) => normalizePlayerName(player.name).includes(needle))
    : roster.players.slice();
  if (sort === "salary-asc") filtered.sort((a, b) => a.salary - b.salary || a.name.localeCompare(b.name));
  else if (sort === "name") filtered.sort((a, b) => a.name.localeCompare(b.name));
  else filtered.sort((a, b) => b.salary - a.salary || a.name.localeCompare(b.name));
  return filtered;
}

type PickChipActionProps = {
  side: number;
  abbr: string;
  pkg: Package;
  pickedChipStyle: { backgroundColor: string } | undefined;
  onAssetDrag: (event: DragEvent, name: string) => void;
  removeItem: (side: number, kind: "player" | "pick", value: string) => void;
  addPick: (side: number, id: string) => void;
};

function groupByRoundAndYear(sorted: DraftPick[]) {
  const rounds: { round: number; groups: DraftPick[][] }[] = [];
  for (const pick of sorted) {
    let row = rounds.find((entry) => entry.round === pick.round);
    if (!row) {
      row = { round: pick.round, groups: [] };
      rounds.push(row);
    }
    const group = row.groups[row.groups.length - 1];
    const head = group?.[0];
    if (
      group && head &&
      head.year === pick.year &&
      head.orig === pick.orig &&
      (head.protection ?? "") === (pick.protection ?? "") &&
      head.conditional === pick.conditional
    ) {
      group.push(pick);
    } else {
      row.groups.push([pick]);
    }
  }
  return rounds;
}

function roundName(round: number) {
  return round === 1 ? "first" : round === 2 ? "second" : round === 3 ? "third" : `${round}th`;
}

function roundLabel(round: number) {
  const ordinal = round === 1 ? "1st" : round === 2 ? "2nd" : round === 3 ? "3rd" : `${round}th`;
  return `${ordinal} round`;
}

function pickSuffix(pick: DraftPick, abbr: string) {
  return [
    pick.orig && pick.orig !== abbr ? pick.orig : "",
    pick.protection ? pick.protection.toLowerCase() : "",
    pick.conditional ? "conditional" : "",
  ].filter(Boolean).join(", ");
}

function yearSpanLabel(groups: DraftPick[][]) {
  let min = Infinity;
  let max = -Infinity;
  for (const group of groups)
    for (const pick of group) {
      if (pick.year < min) min = pick.year;
      if (pick.year > max) max = pick.year;
    }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return "";
  if (min === max) return String(min);
  return `${min}–${max}`;
}

function PickGroupChip({
  members,
  pkg,
  side,
  abbr,
  pickedChipStyle,
  onAssetDrag,
  removeItem,
  addPick,
}: PickChipActionProps & { members: DraftPick[] }) {
  const first = members[0]!;
  const ids = members.map((member) => pickKey(member));
  const pickedCount = ids.filter((id) => pkg.picks.includes(id)).length;
  const picked = pickedCount > 0;
  const nextId = ids.find((id) => !pkg.picks.includes(id));
  const dragId = nextId ?? ids[0]!;
  const summaries = [...new Set(members.map((member) => {
    const summary = member.summary || pickLabel(member);
    return member.conditional && !/conditional/i.test(summary) ? `${summary}, conditional` : summary;
  }))];
  const label = members.length > 1 ? `${summaries.join("; ")}` : summaries[0]!;
  const suffix = pickSuffix(first, abbr);
  return (
    <button
      type="button"
      data-pick-chip
      data-round={first.round}
      className="inline-flex h-8 shrink-0 cursor-grab items-center gap-2 whitespace-nowrap rounded-control bg-material-panel px-2 leading-none text-ink-2 transition-colors hover:bg-material-raised focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent active:cursor-grabbing any-pointer-coarse:min-h-11"
      style={picked ? pickedChipStyle : undefined}
      aria-pressed={picked}
      aria-label={label}
      draggable
      onDragStart={(event) => onAssetDrag(event, `pick:${dragId}`)}
      onClick={() =>
        nextId ? addPick(side, nextId) : removeItem(side, "pick", ids[ids.length - 1]!)
      }
      title={label}
    >
      <span className="text-ui font-bold tabular-nums text-ink">{first.year}</span>
      {suffix ? (
        <span className={`shrink-0 text-meta ${picked ? "text-ink" : "text-ink-3"}`}>
          {suffix}
        </span>
      ) : null}
      {members.length > 1 ? (
        <span className="shrink-0 text-meta font-semibold tabular-nums text-ink-2">×{members.length}</span>
      ) : null}
      {picked ? <CheckIcon aria-hidden="true" className="size-3.5 shrink-0 text-ink" /> : null}
    </button>
  );
}

function PickRoundLane({
  round,
  groups,
  open,
  onToggle,
  chipProps,
}: {
  round: number;
  groups: DraftPick[][];
  open: boolean;
  onToggle: (round: number) => void;
  chipProps: PickChipActionProps;
}) {
  const pickCount = groups.reduce((total, group) => total + group.length, 0);
  const collapsible = round >= 2 && groups.length > 2;
  const collapsed = collapsible && !open;
  return (
    <div data-pick-round={round} className="flex min-h-8 items-start gap-2">
      <span className="flex h-8 w-14 shrink-0 items-center whitespace-nowrap text-meta font-medium text-ink-3 any-pointer-coarse:min-h-11">
        {roundLabel(round)}
      </span>
      {collapsed ? (
        <button
          type="button"
          data-pick-disclosure={round}
          aria-expanded={open}
          aria-label={`Show ${pickCount} ${roundName(round)}-round picks`}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-control px-1 text-meta leading-none text-ink-3 transition-colors hover:bg-hover hover:text-ink-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent any-pointer-coarse:min-h-11"
          onClick={() => onToggle(round)}
        >
          <CaretDownIcon aria-hidden="true" className="size-3.5" />
          <span className="tabular-nums">{yearSpanLabel(groups)}, {pickCount} picks</span>
        </button>
      ) : (
        <div
          role="group"
          aria-label={`${roundLabel(round)} picks`}
          className="min-w-0 flex-1"
        >
          <div className="flex min-h-8 flex-wrap items-center gap-1 pr-1">
            {groups.length === 0 ? (
              <span className="text-meta text-ink-3">None</span>
            ) : groups.map((members) => (
              <PickGroupChip
                key={members.map((member) => pickKey(member)).join("+")}
                members={members}
                {...chipProps}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function pickInventorySummary(picks: DraftPick[]) {
  if (picks.length === 0) return "No picks on record";
  const firsts = picks.filter((pick) => pick.round === 1).length;
  const seconds = picks.filter((pick) => pick.round === 2).length;
  const others = picks.length - firsts - seconds;
  const parts = [];
  if (firsts) parts.push(`${firsts} ${firsts === 1 ? "first" : "firsts"}`);
  if (seconds) parts.push(`${seconds} ${seconds === 1 ? "second" : "seconds"}`);
  if (others) parts.push(`${others} other`);
  return `${picks.length} ${picks.length === 1 ? "pick" : "picks"}, ${parts.join(", ")}`;
}

function draftCapitalSummary(roster: Assets | undefined) {
  const picks = roster?.state === "ready" ? roster.picks : [];
  return {
    full: roster?.state === "ready"
      ? pickInventorySummary(picks)
      : roster?.state === "error"
        ? "Unavailable"
        : "Loading…",
    compact: roster?.state === "ready"
      ? `${picks.length} ${picks.length === 1 ? "pick" : "picks"}`
      : roster?.state === "error"
        ? "Unavailable"
        : "Loading…",
  };
}

export function TeamDraftCapitalControl({
  abbr,
  roster,
  open,
  onToggle,
}: {
  abbr: string;
  roster: Assets | undefined;
  open: boolean;
  onToggle: () => void;
}) {
  const summary = draftCapitalSummary(roster);
  if (roster?.state !== "ready") {
    return null;
  }
  if (roster.picks.length === 0) {
    return null;
  }
  return (
    <button
      type="button"
      data-draft-capital-toggle
      aria-expanded={open}
      aria-label={`${open ? "Hide" : "Show"} ${abbr} draft capital, ${summary.full}`}
      title={summary.full}
      className={`flex h-8 max-w-36 shrink-0 items-center gap-2 whitespace-nowrap rounded-control border px-2 text-ui font-medium leading-none transition-[background-color,border-color,color,box-shadow] duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent any-pointer-coarse:min-h-11 ${
        open
          ? "border-material-line-strong bg-material-inset text-ink shadow-inset-field"
          : "border-material-line bg-material-inset text-ink-2 hover:border-material-line-strong hover:bg-material-raised hover:text-ink"
      }`}
      onClick={onToggle}
    >
      <span className="min-w-0 truncate tabular-nums">{summary.compact}</span>
      <CaretDownIcon
        aria-hidden="true"
        className={`size-3.5 shrink-0 transition-transform duration-150 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
      />
    </button>
  );
}

export function TeamDraftCapitalDetails({
  side,
  abbr,
  pkg,
  roster,
  onAssetDrag,
  removeItem,
  addPick,
}: {
  side: number;
  abbr: string;
  pkg: Package;
  roster: Assets | undefined;
  onAssetDrag: (event: DragEvent, name: string) => void;
  removeItem: (side: number, kind: "player" | "pick", value: string) => void;
  addPick: (side: number, id: string) => void;
}) {
  const color = teamColor(abbr);
  const pickedChipStyle = color
    ? { backgroundColor: `color-mix(in srgb, ${color} 18%, var(--field))` }
    : undefined;
  const picks = roster?.state === "ready" ? roster.picks : [];
  const sorted = picks
    .slice()
    .sort((a, b) => a.round - b.round || a.year - b.year || a.orig.localeCompare(b.orig));
  const [openRounds, setOpenRounds] = useState<Record<number, boolean>>({});
  const picksContinuation = useScrollContinuation();
  const rows = groupByRoundAndYear(sorted);
  const roundNumbers = rows.map((row) => row.round);
  const chipProps: PickChipActionProps = {
    side,
    abbr,
    pkg,
    pickedChipStyle,
    onAssetDrag,
    removeItem,
    addPick,
  };
  if (roster?.state !== "ready" || picks.length === 0) return null;
  return (
    <div className="relative px-2 pb-1">
      <div
        ref={picksContinuation.ref}
        tabIndex={0}
        className="max-h-20 space-y-1 overflow-y-auto overscroll-contain rounded-control bg-material-inset px-2 py-1 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
      >
        {roundNumbers.map((round) => (
          <PickRoundLane
            key={round}
            round={round}
            groups={rows.find((row) => row.round === round)?.groups ?? []}
            open={Boolean(openRounds[round])}
            onToggle={(value) => setOpenRounds((current) => ({ ...current, [value]: !current[value] }))}
            chipProps={chipProps}
          />
        ))}
      </div>
      <ContinuationFade edge="down" visible={picksContinuation.edges.down} tone="inset" />
    </div>
  );
}

function TeamPlayerControls({
  abbr,
  count,
  query,
  setQuery,
  sort,
  setSort,
  mirrored,
}: {
  abbr: string;
  count: number;
  query: string;
  setQuery: (value: string) => void;
  sort: string;
  setSort: (value: string) => void;
  mirrored: boolean;
}) {
  const active = query.length > 0 || sort !== defaultRosterView.sort;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Filter and sort ${abbr} players, ${count} shown`}
          title="Filter and sort players"
          className={`inline-flex size-8 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent any-pointer-coarse:size-11 ${
            active ? "bg-accent-tint text-accent-ink" : "text-ink-3 hover:bg-material-panel hover:text-ink"
          }`}
        >
          <FunnelIcon aria-hidden="true" className="size-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent align={mirrored ? "end" : "start"} className="w-64 gap-3 p-3">
        <div className="flex justify-end text-meta tabular-nums text-ink-3">{count} shown</div>
        <TextField
          aria-label={`Filter ${abbr} players`}
          placeholder="Filter players"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="h-9 rounded-control px-2 text-ui"
        />
        <SegmentedControl
          label={`Sort ${abbr} players`}
          options={SORT_OPTIONS}
          value={sort as (typeof SORT_OPTIONS)[number]}
          onChange={setSort}
          labels={SORT_LABELS}
          className="w-full flex-col items-stretch gap-1 p-1 [&>button]:min-h-8 [&>button]:justify-start"
        />
      </PopoverContent>
    </Popover>
  );
}

function RosterStatus({ roster, abbr, loadAssets }: { roster: Assets | undefined; abbr: string; loadAssets: (abbr: string) => void }) {
  if (roster?.state === "loading") return (
    <div className="space-y-2 px-3 py-2" role="status" aria-label="Loading roster">
      {Array.from({ length: 8 }).map((_, i) => (
        <Skeleton key={i} className="h-[20px]" />
      ))}
    </div>
  );
  if (roster?.state === "error") return (
    <div className="px-3 py-2 text-meta text-red">
      {roster.error}{" "}
      <button
        type="button"
        className="rounded-sm font-medium underline underline-offset-2 transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
        onClick={() => loadAssets(abbr)}
      >
        Try again
      </button>
    </div>
  );
  if (roster?.state === "ready" && roster.players.length === 0) return (
    <div className="px-3 py-2 text-meta text-ink-3">
      No salary records for {TRADE_SEASON}.
    </div>
  );
  return null;
}

export function TeamPayrollFooter({
  side,
  roster,
  query,
  sort,
}: {
  side: number;
  roster: Assets | undefined;
  query: string;
  sort: string;
}) {
  if (roster?.state !== "ready" || roster.players.length === 0) return null;
  const players = visibleRosterPlayers(roster, query, sort);
  if (players.length === 0) return null;
  const mirrored = side % 2 === 1;
  const showContract = rosterHasContract(roster);
  const salaryTotal = players.reduce((total, player) => total + player.salary, 0);
  const count = players.length;
  const rosterSize = roster.players.length;
  const label = count === rosterSize
    ? `Total payroll, ${count} ${count === 1 ? "player" : "players"}`
    : `Shown payroll, ${count} of ${rosterSize} players`;
  const labelCell = (
    <span className={`truncate text-meta font-medium text-ink-2 ${mirrored ? "order-4 text-right" : "order-1"}`}>{label}</span>
  );
  const contractCell = showContract ? <span aria-hidden="true" className={`@max-[26rem]:hidden ${mirrored ? "order-3" : "order-2"}`} /> : null;
  const salaryCell = (
    <span className={`ds-data-lg whitespace-nowrap font-bold text-ink ${mirrored ? "order-2 text-left" : "order-3 text-right"}`}>
      {money(Math.round(salaryTotal * 10) / 10)}
    </span>
  );
  const stateCell = <span aria-hidden="true" className={mirrored ? "order-1" : "order-4"} />;
  return (
    <div
      data-roster-total
      className={`${rosterGridClass(showContract, mirrored)} h-10 border-t border-material-line-strong bg-material-raised px-4`}
    >
      {labelCell}
      {contractCell}
      {salaryCell}
      {stateCell}
    </div>
  );
}

function RosterPlayerRow({
  player,
  side,
  abbr,
  showContract,
  mirrored,
  pkg,
  playerIds,
  color,
  onAssetDrag,
  removeItem,
  addPlayer,
}: {
  player: RosterPlayer;
  side: number;
  abbr: string;
  showContract: boolean;
  mirrored: boolean;
  pkg: Package;
  playerIds: Record<string, number>;
  color: string | undefined | null;
  onAssetDrag: (event: DragEvent, name: string) => void;
  removeItem: (side: number, kind: "player" | "pick", value: string) => void;
  addPlayer: (side: number, name: string) => void;
}) {
  const picked = pkg.players.includes(player.name);
  const pickedRowStyle = color
    ? { backgroundColor: `color-mix(in srgb, ${color} 12%, transparent)` }
    : undefined;
  const pickedIconStyle = color
    ? { color: `color-mix(in srgb, ${color} 65%, var(--ink))` }
    : undefined;
  const playerCell = (
    <span className={`flex min-w-0 items-center gap-2 ${mirrored ? "order-4" : "order-1"}`}>
      <Headshot
        id={playerIds[normalizePlayerName(player.name)]}
        name={player.name}
        team={abbr}
        shape="row"
      />
      <span className="min-w-0 text-ui leading-tight font-medium wrap-anywhere">{player.name}</span>
    </span>
  );
  const contractCell = showContract ? (
    <span className={`truncate text-meta tabular-nums @max-[26rem]:hidden ${mirrored ? "order-3 text-left" : "order-2 text-right"}`}>
      {player.contract ? (
        <>
          <span className="text-ink-3">{player.contract.years} yr</span>
          {", "}
          <span className="text-ink-2">{money(player.contract.remainingSalary)}</span>
        </>
      ) : (
        <span className="text-ink-3">—</span>
      )}
    </span>
  ) : null;
  const salaryCell = (
    <span className={`ds-data-cell font-semibold text-ink ${mirrored ? "order-2 text-left" : "order-3 text-right"}`}>
      {money(player.salary)}
    </span>
  );
  const stateCell = (
    <span className={`flex items-center ${mirrored ? "order-1 justify-start" : "order-4 justify-end"}`}>
      {picked ? (
        <span
          className="grid size-4 shrink-0 place-items-center rounded-sm"
          style={color ? { backgroundColor: `color-mix(in srgb, ${color} 22%, transparent)` } : undefined}
        >
          <CheckIcon aria-hidden="true" className={`size-3.5 ${color ? "" : "text-accent-ink"}`} style={pickedIconStyle} />
        </span>
      ) : (
        <span
          aria-hidden="true"
          className="text-meta font-medium text-accent-ink opacity-0 transition-opacity duration-100 motion-reduce:transition-none group-hover:opacity-100 group-focus-visible:opacity-100"
        >
          Add
        </span>
      )}
    </span>
  );
  return (
    <button
      data-roster-row
      data-player-name={player.name}
      className={`${playerButton} ${rosterGridClass(showContract, mirrored)} relative text-ink`}
      style={picked ? pickedRowStyle : undefined}
      aria-pressed={picked}
      title={picked ? `Remove ${player.name} from the package` : `Add ${player.name} to the package`}
      draggable
      onDragStart={(event) => onAssetDrag(event, player.name)}
      onClick={() =>
        picked
          ? removeItem(side, "player", player.name)
          : addPlayer(side, player.name)
      }
    >
      {playerCell}
      {contractCell}
      {salaryCell}
      {stateCell}
    </button>
  );
}

export function TeamPlayerRows({
  side,
  abbr,
  pkg,
  roster,
  playerIds,
  query,
  sort,
  loadAssets,
  onAssetDrag,
  removeItem,
  addPlayer,
  setQuery,
  setSort,
}: {
  side: number;
  abbr: string;
  pkg: Package;
  roster: Assets | undefined;
  playerIds: Record<string, number>;
  query: string;
  sort: string;
  loadAssets: (abbr: string) => void;
  onAssetDrag: (event: DragEvent, name: string) => void;
  removeItem: (side: number, kind: "player" | "pick", value: string) => void;
  addPlayer: (side: number, name: string) => void;
  setQuery: (value: string) => void;
  setSort: (value: string) => void;
}) {
  const color = teamColor(abbr);
  const mirrored = side % 2 === 1;
  const showContract = rosterHasContract(roster);
  const players = useMemo(
    () => visibleRosterPlayers(roster, query, sort),
    [roster, query, sort],
  );
  return (
    <div role="region" aria-label={`${abbr} roster`}>
      <RosterStatus roster={roster} abbr={abbr} loadAssets={loadAssets} />
      {roster?.state === "ready" && roster.players.length > 0 ? (
        <RosterColumnHeader
          showContract={showContract}
          mirrored={mirrored}
          controls={(
            <TeamPlayerControls
              abbr={abbr}
              count={players.length}
              query={query}
              setQuery={setQuery}
              sort={sort}
              setSort={setSort}
              mirrored={mirrored}
            />
          )}
        />
      ) : null}
      {roster?.state === "ready" && roster.players.length > 0 && players.length === 0 ? (
        <div className="px-4 py-3 text-meta text-ink-3">No players match this filter</div>
      ) : null}
      {players.map((player) => (
        <RosterPlayerRow
          key={player.name}
          player={player}
          side={side}
          abbr={abbr}
          showContract={showContract}
          mirrored={mirrored}
          pkg={pkg}
          playerIds={playerIds}
          color={color}
          onAssetDrag={onAssetDrag}
          removeItem={removeItem}
          addPlayer={addPlayer}
        />
      ))}
    </div>
  );
}
