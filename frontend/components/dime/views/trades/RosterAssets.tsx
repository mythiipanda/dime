import { useMemo, useState, type DragEvent } from "react";
import { Skeleton } from "@/components/ds/Skeleton";
import { Select } from "@/components/ds/Select";
import { TextField } from "@/components/ds/TextField";
import { teamColor } from "@/lib/team-colors";
import { Check, ChevronDown, Plus, Search } from "lucide-react";
import { Headshot } from "./Headshot";
import type { Assets, Package, Pick as DraftPick, RosterPlayer } from "./trade-types";
import {
  money,
  normalizePlayerName,
  playerButton,
  TRADE_SEASON,
} from "./trade-utils";
import { pickKey, pickLabel } from "./pick-utils";

export type RosterViewState = {
  query: string;
  sort: string;
};

export const defaultRosterView: RosterViewState = {
  query: "",
  sort: "salary-desc",
};

const SORT_OPTIONS = [
  { value: "salary-desc", label: "Salary high–low" },
  { value: "salary-asc", label: "Salary low–high" },
  { value: "name", label: "Name A–Z" },
] as const;

const rosterColumnGrid =
  "grid grid-cols-[minmax(0,1fr)_6rem_4rem_1rem] items-center gap-1.5 sm:grid-cols-[minmax(0,1fr)_7rem_4.5rem_1rem] sm:gap-2";
const rosterColumnGridCompact =
  "grid grid-cols-[minmax(0,1fr)_4rem_1rem] items-center gap-1.5 sm:grid-cols-[minmax(0,1fr)_4.5rem_1rem] sm:gap-2";

export function rosterHasContract(roster: Assets | undefined) {
  return roster?.state === "ready" && roster.players.some((player) => player.contract);
}

export function visibleRosterPlayers(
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
  pickedChipStyle: { backgroundColor: string; borderColor: string } | undefined;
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
  ].filter(Boolean).join(" · ");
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
    return member.conditional && !/conditional/i.test(summary) ? `${summary} · conditional` : summary;
  }))];
  const label = members.length > 1 ? `${summaries.join("; ")}` : summaries[0]!;
  const suffix = pickSuffix(first, abbr);
  return (
    <button
      type="button"
      data-pick-chip
      data-round={first.round}
      className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border px-2 leading-none shadow-hairline transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
        first.round === 1
          ? "border-material-line-strong bg-material-raised text-ink hover:border-ink-3 hover:bg-material-panel"
          : "border-material-line bg-material-panel text-ink-2 hover:border-line-strong hover:bg-material-raised"
      } ${first.conditional || first.protection ? "border-dashed" : ""}`}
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
      <span className={`font-head text-ui font-bold tabular-nums ${first.round === 1 ? "text-ink" : "text-ink-2"}`}>{first.year}</span>
      <span className="shrink-0 text-meta font-medium text-ink-2">
        {suffix}
      </span>
      {members.length > 1 ? (
        <span className="shrink-0 text-meta font-semibold tabular-nums text-ink-2">×{members.length}</span>
      ) : null}
      {picked ? <Check aria-hidden="true" className="size-3 shrink-0 text-ink" strokeWidth={3} /> : null}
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
      <span className="flex h-8 w-14 shrink-0 items-center whitespace-nowrap text-meta font-medium text-ink-3">
        {roundLabel(round)}
      </span>
      {collapsed ? (
        <button
          type="button"
          data-pick-disclosure={round}
          aria-expanded={open}
          aria-label={`Show ${pickCount} ${roundName(round)}-round picks`}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-control px-1 text-meta leading-none text-ink-3 transition-colors hover:bg-hover hover:text-ink-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
          onClick={() => onToggle(round)}
        >
          <ChevronDown aria-hidden="true" className="size-3" strokeWidth={2.5} />
          <span className="tabular-nums">{yearSpanLabel(groups)} · {pickCount} picks</span>
        </button>
      ) : (
        <div
          role="group"
          aria-label={`${roundLabel} picks`}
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

export function TeamDraftCapital({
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
    ? {
        backgroundColor: `color-mix(in srgb, ${color} 16%, var(--field))`,
        borderColor: `color-mix(in srgb, ${color} 42%, var(--line-strong))`,
      }
    : undefined;
  const picks = roster?.state === "ready" ? roster.picks : [];
  const sorted = picks
    .slice()
    .sort((a, b) => a.round - b.round || a.year - b.year || a.orig.localeCompare(b.orig));
  const [openRounds, setOpenRounds] = useState<Record<number, boolean>>({});
  const rows = groupByRoundAndYear(sorted);
  const roundNumbers = [...new Set([1, 2, ...rows.map((row) => row.round)])].sort((a, b) => a - b);
  const chipProps: PickChipActionProps = {
    side,
    abbr,
    pkg,
    pickedChipStyle,
    onAssetDrag,
    removeItem,
    addPick,
  };
  return (
    <div
      data-draft-picks
      role="group"
      aria-label={`${abbr} draft capital`}
      tabIndex={0}
      className="h-[6.5rem] shrink-0 overflow-y-auto overscroll-contain border-b border-material-line px-4 py-2 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
    >
      <div className="flex h-4 items-center justify-between gap-2">
        <span className="text-meta font-medium text-ink-2">Draft capital</span>
      </div>
      <div className="mt-1 space-y-1">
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
    </div>
  );
}

export function TeamPlayerControls({
  abbr,
  count,
  query,
  setQuery,
  sort,
  setSort,
  showContract,
}: {
  abbr: string;
  count: number;
  query: string;
  setQuery: (value: string) => void;
  sort: string;
  setSort: (value: string) => void;
  showContract: boolean;
}) {
  const columnGrid = showContract ? rosterColumnGrid : rosterColumnGridCompact;
  return (
    <div>
      <div className="flex h-12 items-center justify-between gap-2 border-b border-material-line px-4">
        <span className="shrink-0 text-meta font-medium text-ink-2 max-sm:hidden">
          Available players
          <span className="tabular-nums text-ink-3"> · {count}</span>
        </span>
        <span className="flex min-w-0 items-center gap-1.5 max-sm:flex-1">
          <span className="relative min-w-0">
            <Search aria-hidden="true" className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" />
            <TextField
              aria-label={`Filter ${abbr} players`}
              placeholder="Filter players"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="h-8 w-28 rounded-control pl-7 pr-2 text-ui sm:w-32"
            />
          </span>
          <Select
            aria-label={`Sort ${abbr} players`}
            value={sort}
            onValueChange={setSort}
            options={SORT_OPTIONS}
            className="h-8 w-fit min-w-0 gap-1 rounded-control border-transparent bg-transparent px-1.5 py-0 text-meta text-ink-2 shadow-none hover:bg-hover"
            contentClassName="w-40"
          />
        </span>
      </div>
      <div className={`${columnGrid} h-7 border-b border-material-line px-4 text-meta leading-none text-ink-3`}>
        <span>Player</span>
        {showContract ? <span className="text-right">Contract</span> : null}
        <span className="text-right">Salary</span>
        <span aria-hidden="true" />
      </div>
    </div>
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
      <button className="underline" onClick={() => loadAssets(abbr)}>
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

function RosterPlayerRow({
  player,
  side,
  showContract,
  pkg,
  playerIds,
  color,
  onAssetDrag,
  removeItem,
  addPlayer,
}: {
  player: RosterPlayer;
  side: number;
  showContract: boolean;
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
  return (
    <button
      data-roster-row
      data-player-name={player.name}
      className={`${playerButton} ${showContract ? rosterColumnGrid : rosterColumnGridCompact} relative text-ink`}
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
      <span className="flex min-w-0 items-center gap-2">
        <Headshot
          id={playerIds[normalizePlayerName(player.name)]}
          name={player.name}
          shape="row"
        />
        <span className="truncate text-body font-medium">{player.name}</span>
      </span>
      {showContract ? (
        <span className="truncate text-right text-meta tabular-nums">
          {player.contract ? (
            <>
              <span className="text-ink-3">{player.contract.years} yr</span>
              {" · "}
              <span className="text-ink-2">{money(player.contract.remainingSalary)}</span>
            </>
          ) : (
            <span className="text-ink-3">—</span>
          )}
        </span>
      ) : null}
      <span className="ds-data-cell text-right font-semibold text-ink">
        {money(player.salary)}
      </span>
      <span className="flex items-center justify-end">
        {picked ? (
          <span
            className="grid size-4 shrink-0 place-items-center rounded-sm"
            style={color ? { backgroundColor: `color-mix(in srgb, ${color} 22%, transparent)` } : undefined}
          >
            <Check aria-hidden="true" className={`size-3 ${color ? "" : "text-accent-ink"}`} style={pickedIconStyle} strokeWidth={3} />
          </span>
        ) : (
          <Plus
            aria-hidden="true"
            className="size-3.5 shrink-0 text-ink-3 transition-colors group-hover:text-accent-ink group-focus-visible:text-accent-ink"
            strokeWidth={2.5}
          />
        )}
      </span>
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
<<<<<<< HEAD
  addPlayer: (side: number, name: string) => void;
||||||| 3fe373f6d
  addPick: (side: number, id: string) => void;
};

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
    return member.conditional && !/conditional/i.test(summary) ? `${summary} · conditional` : summary;
  }))];
  const label = members.length > 1 ? `${summaries.join("; ")}` : summaries[0]!;
  const terms = [first.protection?.toLowerCase() ?? "", first.conditional ? "conditional" : ""].filter(Boolean).join(" · ");
  const foreign = Boolean(first.orig) && first.orig !== abbr;
  return (
    <button
      type="button"
      data-pick-chip
      data-round={first.round}
      className={`inline-flex min-h-8 shrink-0 cursor-pointer flex-col items-stretch justify-center rounded-control border px-2 py-1 leading-none shadow-hairline transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
        first.round === 1
          ? "border-material-line-strong bg-material-raised font-medium text-ink hover:border-ink-3 hover:bg-material-panel"
          : "border-material-line bg-material-panel text-ink-2 hover:border-line-strong hover:bg-material-raised"
      } ${first.conditional || first.protection ? "border-dashed" : ""}`}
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
      <span className="flex min-w-0 items-baseline justify-between gap-1.5">
        <span className={`font-head text-ui font-bold tabular-nums ${first.round === 1 ? "text-ink" : "text-ink-2"}`}>{first.year}</span>
        <span className="flex min-w-0 items-center justify-end gap-1">
          {picked ? <Check aria-hidden="true" className="size-3 shrink-0 text-ink" strokeWidth={3} /> : null}
          {foreign ? <span className="shrink-0 text-meta font-medium text-ink-2">{first.orig}</span> : null}
          {members.length > 1 ? (
            <span className="grid size-4 shrink-0 place-items-center rounded-full bg-line-soft text-meta font-semibold tabular-nums leading-none text-ink-2">
              {members.length}
            </span>
          ) : null}
        </span>
      </span>
      {terms ? (
        <span className="mt-1 max-w-44 truncate text-left text-meta font-medium leading-none text-ink-2">
          {terms}
        </span>
      ) : null}
    </button>
  );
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

function roundName(round: number) {
  return round === 1 ? "first" : round === 2 ? "second" : round === 3 ? "third" : `${round}th`;
}

function roundLabel(round: number) {
  const ordinal = round === 1 ? "1st" : round === 2 ? "2nd" : round === 3 ? "3rd" : `${round}th`;
  return `${ordinal} round`;
}

function rowPickedCount(groups: DraftPick[][], pkg: Package) {
  let count = 0;
  for (const group of groups)
    for (const member of group)
      if (pkg.picks.includes(pickKey(member))) count += 1;
  return count;
}

function PickRoundRow({
  row,
  open,
  onToggle,
  chipProps,
}: {
  row: { round: number; count: number; groups: DraftPick[][] };
  open: boolean;
  onToggle: (round: number) => void;
  chipProps: PickChipActionProps;
=======
  addPick: (side: number, id: string) => void;
};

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
    return member.conditional && !/conditional/i.test(summary) ? `${summary} · conditional` : summary;
  }))];
  const label = members.length > 1 ? `${summaries.join("; ")}` : summaries[0]!;
  const foreign = Boolean(first.orig) && first.orig !== abbr;
  const suffix = [
    foreign ? first.orig : "",
    first.protection?.toLowerCase() ?? "",
    first.conditional ? "conditional" : "",
  ].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      data-pick-chip
      data-round={first.round}
      className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 overflow-hidden whitespace-nowrap rounded-control border px-2 leading-none shadow-hairline transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
        first.round === 1
          ? "border-material-line-strong bg-material-raised font-medium text-ink hover:border-ink-3 hover:bg-material-panel"
          : "border-material-line bg-material-panel text-ink-2 hover:border-line-strong hover:bg-material-raised"
      } ${first.conditional || first.protection ? "border-dashed" : ""}`}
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
      <span className={`shrink-0 font-head text-ui font-bold tabular-nums ${first.round === 1 ? "text-ink" : "text-ink-2"}`}>{first.year}</span>
      {suffix ? (
        <span className="max-w-40 truncate text-meta font-medium text-ink-2">
          {suffix}
        </span>
      ) : null}
      {picked ? <Check aria-hidden="true" className="size-3 shrink-0 text-ink" strokeWidth={3} /> : null}
      {members.length > 1 ? (
        <span className="grid size-4 shrink-0 place-items-center rounded-full bg-line-soft text-meta font-semibold tabular-nums leading-none text-ink-2">
          {members.length}
        </span>
      ) : null}
    </button>
  );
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

function roundName(round: number) {
  return round === 1 ? "first" : round === 2 ? "second" : round === 3 ? "third" : `${round}th`;
}

function roundLabel(round: number) {
  const ordinal = round === 1 ? "1st" : round === 2 ? "2nd" : round === 3 ? "3rd" : `${round}th`;
  return `${ordinal} round`;
}

function rowPickedCount(groups: DraftPick[][], pkg: Package) {
  let count = 0;
  for (const group of groups)
    for (const member of group)
      if (pkg.picks.includes(pickKey(member))) count += 1;
  return count;
}

function PickRoundRow({
  row,
  open,
  onToggle,
  chipProps,
}: {
  row: { round: number; count: number; groups: DraftPick[][] };
  open: boolean;
  onToggle: (round: number) => void;
  chipProps: PickChipActionProps;
>>>>>>> origin/dev
}) {
  const color = teamColor(abbr);
  const showContract = rosterHasContract(roster);
  const players = useMemo(
    () => visibleRosterPlayers(roster, query, sort),
    [roster, query, sort],
  );
  return (
<<<<<<< HEAD
    <div role="region" aria-label={`${abbr} roster`}>
      <RosterStatus roster={roster} abbr={abbr} loadAssets={loadAssets} />
      {roster?.state === "ready" && roster.players.length > 0 && players.length === 0 ? (
        <div className="px-4 py-3 text-meta text-ink-3">No players match this filter</div>
      ) : null}
      {players.map((player) => (
        <RosterPlayerRow
          key={player.name}
          player={player}
          side={side}
          showContract={showContract}
          pkg={pkg}
          playerIds={playerIds}
          color={color}
          onAssetDrag={onAssetDrag}
          removeItem={removeItem}
          addPlayer={addPlayer}
        />
      ))}
||||||| 3fe373f6d
    <div data-pick-round={row.round} className="flex items-start gap-2">
      <span className="flex h-8 w-14 shrink-0 items-center whitespace-nowrap text-meta font-medium text-ink-3">
        {roundLabel(row.round)}
      </span>
      <div className="min-w-0 flex-1">
        {collapsible ? (
          <button
            type="button"
            data-pick-disclosure={row.round}
            aria-expanded={open}
            aria-label={open
              ? `Hide ${row.count} ${noun}-round picks`
              : `Show ${row.count} ${noun}-round picks`}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-control px-1 text-meta leading-none text-ink-3 transition-colors hover:bg-hover hover:text-ink-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
            onClick={() => onToggle(row.round)}
          >
            <ChevronDown
              aria-hidden="true"
              className={`size-3 transition-transform ${open ? "rotate-180" : ""}`}
              strokeWidth={2.5}
            />
            <span className="tabular-nums">{yearSpanLabel(row.groups)}</span>
            {pickedInRow > 0 ? (
              <span
                className="grid size-4 place-items-center rounded-full text-meta font-semibold tabular-nums leading-none text-ink-2"
                style={chipProps.pickedChipStyle}
                aria-label={`${pickedInRow} in the package`}
              >
                {pickedInRow}
              </span>
            ) : null}
          </button>
        ) : null}
        <div className={`flex min-w-0 flex-wrap items-start gap-1 ${collapsible && !collapsed ? "mt-1" : ""}`}>
          {collapsed
            ? null
            : row.groups.map((members) => (
                <PickGroupChip
                  key={members.map((member) => pickKey(member)).join("+")}
                  members={members}
                  {...chipProps}
                />
              ))}
        </div>
      </div>
    </div>
  );
}

function PickChips({
  picks,
  pkg,
  side,
  abbr,
  pickedChipStyle,
  separated,
  onAssetDrag,
  removeItem,
  addPick,
}: PickChipActionProps & { picks: DraftPick[]; separated: boolean }) {
  const [openRounds, setOpenRounds] = useState<Record<number, boolean>>({});
  const sorted = picks
    .slice()
    .sort((a, b) => a.round - b.round || a.year - b.year || a.orig.localeCompare(b.orig));
  const roundRows = groupByRoundAndYear(sorted);
  const chipProps: PickChipActionProps = {
    side,
    abbr,
    pkg,
    pickedChipStyle,
    onAssetDrag,
    removeItem,
    addPick,
  };
  const onToggle = (round: number) =>
    setOpenRounds((current) => ({ ...current, [round]: !current[round] }));
  const totalCount = sorted.length;
  return (
    <div
      data-draft-picks
      className={`px-4 py-2.5 ${separated ? "border-b border-material-line" : ""}`}
    >
      <div className="pb-1 text-meta font-medium text-ink-2">Draft capital</div>
      {sorted.length === 0 ? (
        <div className="flex h-8 items-center">
          <span className="text-meta text-ink-3">No draft picks</span>
        </div>
      ) : (
        <div
          role="group"
          aria-label={`Draft capital: ${totalCount} ${totalCount === 1 ? "pick" : "picks"}`}
          className="space-y-1"
        >
          {roundRows.map((row) => (
            <PickRoundRow
              key={row.round}
              row={row}
              open={Boolean(openRounds[row.round])}
              onToggle={onToggle}
              chipProps={chipProps}
            />
          ))}
        </div>
      )}
=======
    <div data-pick-round={row.round} className="flex items-start gap-2">
      <span className="flex h-8 w-14 shrink-0 items-center whitespace-nowrap text-meta font-medium text-ink-3">
        {roundLabel(row.round)}
      </span>
      <div className="min-w-0 flex-1">
        {collapsible ? (
          <button
            type="button"
            data-pick-disclosure={row.round}
            aria-expanded={open}
            aria-label={open
              ? `Hide ${row.count} ${noun}-round picks`
              : `Show ${row.count} ${noun}-round picks`}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-control px-1 text-meta leading-none text-ink-3 transition-colors hover:bg-hover hover:text-ink-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
            onClick={() => onToggle(row.round)}
          >
            <ChevronDown
              aria-hidden="true"
              className={`size-3 transition-transform ${open ? "rotate-180" : ""}`}
              strokeWidth={2.5}
            />
            <span className="tabular-nums">{yearSpanLabel(row.groups)}</span>
            {pickedInRow > 0 ? (
              <span
                className="grid size-4 place-items-center rounded-full text-meta font-semibold tabular-nums leading-none text-ink-2"
                style={chipProps.pickedChipStyle}
                aria-label={`${pickedInRow} in the package`}
              >
                {pickedInRow}
              </span>
            ) : null}
          </button>
        ) : null}
        <div className={`flex min-w-0 flex-wrap items-start gap-1 ${collapsible && !collapsed ? "mt-1" : ""}`}>
          {collapsed
            ? null
            : row.groups.map((members) => (
                <PickGroupChip
                  key={members.map((member) => pickKey(member)).join("+")}
                  members={members}
                  {...chipProps}
                />
              ))}
        </div>
      </div>
    </div>
  );
}

function PickChips({
  picks,
  pkg,
  side,
  abbr,
  pickedChipStyle,
  separated,
  onAssetDrag,
  removeItem,
  addPick,
}: PickChipActionProps & { picks: DraftPick[]; separated: boolean }) {
  const [openRounds, setOpenRounds] = useState<Record<number, boolean>>({});
  const sorted = picks
    .slice()
    .sort((a, b) => a.round - b.round || a.year - b.year || a.orig.localeCompare(b.orig));
  const roundRows = groupByRoundAndYear(sorted);
  const chipProps: PickChipActionProps = {
    side,
    abbr,
    pkg,
    pickedChipStyle,
    onAssetDrag,
    removeItem,
    addPick,
  };
  const onToggle = (round: number) =>
    setOpenRounds((current) => ({ ...current, [round]: !current[round] }));
  const totalCount = sorted.length;
  return (
    <div
      data-draft-picks
      className={`px-4 py-2.5 ${separated ? "border-b border-material-line" : ""}`}
    >
      <div className="pb-1 text-meta font-medium text-ink-2">Draft capital</div>
      <div className="lg:h-26 lg:overflow-y-auto lg:overscroll-contain">
        {sorted.length === 0 ? (
          <div className="flex h-8 items-center">
            <span className="text-meta text-ink-3">No draft picks</span>
          </div>
        ) : (
          <div
            role="group"
            aria-label={`Draft capital: ${totalCount} ${totalCount === 1 ? "pick" : "picks"}`}
            className="space-y-1"
          >
            {roundRows.map((row) => (
              <PickRoundRow
                key={row.round}
                row={row}
                open={Boolean(openRounds[row.round])}
                onToggle={onToggle}
                chipProps={chipProps}
              />
            ))}
          </div>
        )}
      </div>
>>>>>>> origin/dev
    </div>
  );
}
