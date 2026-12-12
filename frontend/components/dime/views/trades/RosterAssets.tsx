import { useMemo, useState, type DragEvent } from "react";
import { Skeleton } from "@/components/ds/Skeleton";
import { Select } from "@/components/ds/Select";
import { TextField } from "@/components/ds/TextField";
import { teamColor } from "@/lib/team-colors";
import { nbaTeams } from "@/lib/dime-data-trades";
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

type RosterAssetsProps = {
  side: number;
  abbr: string;
  pkg: Package;
  roster: Assets | undefined;
  playerIds: Record<string, number>;
  loadAssets: (abbr: string) => void;
  onAssetDrag: (event: DragEvent, name: string) => void;
  removeItem: (side: number, kind: "player" | "pick", value: string) => void;
  addPlayer: (side: number, name: string) => void;
  addPick: (side: number, id: string) => void;
};

const SORT_OPTIONS = [
  { value: "salary-desc", label: "Salary high–low" },
  { value: "salary-asc", label: "Salary low–high" },
  { value: "name", label: "Name A–Z" },
] as const;

function TeamAssetHeader({
  abbr,
  color,
  payrollTotal,
  pickCount,
  ready,
}: {
  abbr: string;
  color: string | null;
  payrollTotal: number | null;
  pickCount: number;
  ready: boolean;
}) {
  const teamName = nbaTeams.find((team) => team.abbr === abbr)?.name ?? abbr;
  return (
    <div className="rounded-t-[var(--radius-card)] border-b border-line-soft bg-surface px-3 py-2 md:sticky md:top-0 md:z-20">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="size-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: color ?? "var(--line-strong)" }}
            aria-hidden="true"
          />
          <h2 className="truncate text-ui font-semibold text-ink">{teamName}</h2>
        </div>
        {ready ? (
          <dl className="flex shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-0.5 text-meta">
            {payrollTotal != null ? (
              <div className="flex items-baseline gap-1">
                <dt className="text-ink-3">Payroll</dt>
                <dd className="font-semibold tabular-nums text-ink-2">{money(payrollTotal)}</dd>
              </div>
            ) : null}
            <div className="flex items-baseline gap-1">
              <dt className="text-ink-3">Picks</dt>
              <dd className="font-semibold tabular-nums text-ink-2">{pickCount}</dd>
            </div>
          </dl>
        ) : null}
      </div>
    </div>
  );
}

export function RosterAssets({
  side,
  abbr,
  pkg,
  roster,
  playerIds,
  loadAssets,
  onAssetDrag,
  removeItem,
  addPlayer,
  addPick,
}: RosterAssetsProps) {
  const pickCount = roster?.state === "ready" ? roster.picks.length : 0;
  const color = teamColor(abbr);
  const pickedRowStyle = color
    ? { backgroundColor: `color-mix(in srgb, ${color} 12%, transparent)` }
    : undefined;
  const pickedIconStyle = color
    ? { color: `color-mix(in srgb, ${color} 65%, var(--ink))` }
    : undefined;
  const pickedChipStyle = color
    ? {
        backgroundColor: `color-mix(in srgb, ${color} 16%, var(--field))`,
        borderColor: `color-mix(in srgb, ${color} 42%, var(--line-strong))`,
      }
    : undefined;
  const pickChips = roster?.state === "ready" ? (
    <PickChips
      picks={roster.picks}
      pkg={pkg}
      side={side}
      abbr={abbr}
      pickedChipStyle={pickedChipStyle}
      separated={roster.players.length > 0}
      onAssetDrag={onAssetDrag}
      removeItem={removeItem}
      addPick={addPick}
    />
  ) : null;
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("salary-desc");
  const visiblePlayers = useMemo(() => {
    if (roster?.state !== "ready") return [];
    const needle = normalizePlayerName(query);
    const filtered = needle
      ? roster.players.filter((player) => normalizePlayerName(player.name).includes(needle))
      : roster.players.slice();
    if (sort === "salary-asc") filtered.sort((a, b) => a.salary - b.salary || a.name.localeCompare(b.name));
    else if (sort === "name") filtered.sort((a, b) => a.name.localeCompare(b.name));
    else filtered.sort((a, b) => b.salary - a.salary || a.name.localeCompare(b.name));
    return filtered;
  }, [roster, query, sort]);
  const payrollTotal = roster?.state === "ready" && roster.players.length > 0
    ? roster.players.reduce((sum, player) => sum + player.salary, 0)
    : null;
  return (
    <div className="rounded-card bg-surface shadow-card">
      <div role="region" aria-label={`${abbr} roster`}>
        <TeamAssetHeader
          abbr={abbr}
          color={color}
          payrollTotal={payrollTotal}
          pickCount={pickCount}
          ready={roster?.state === "ready"}
        />
        <RosterStatus roster={roster} abbr={abbr} loadAssets={loadAssets} />
        {pickChips}
        {roster?.state === "ready" && roster.players.length > 0 && (
          <AvailablePlayersSection
            side={side}
            abbr={abbr}
            pkg={pkg}
            playerIds={playerIds}
            color={color}
            visiblePlayers={visiblePlayers}
            query={query}
            setQuery={setQuery}
            sort={sort}
            setSort={setSort}
            pickedRowStyle={pickedRowStyle}
            pickedIconStyle={pickedIconStyle}
            onAssetDrag={onAssetDrag}
            removeItem={removeItem}
            addPlayer={addPlayer}
          />
        )}
      </div>
    </div>
  );
}

function AvailablePlayersSection({
  side,
  abbr,
  pkg,
  playerIds,
  color,
  visiblePlayers,
  query,
  setQuery,
  sort,
  setSort,
  pickedRowStyle,
  pickedIconStyle,
  onAssetDrag,
  removeItem,
  addPlayer,
}: {
  side: RosterAssetsProps["side"];
  abbr: string;
  pkg: RosterAssetsProps["pkg"];
  playerIds: RosterAssetsProps["playerIds"];
  color: string | null;
  visiblePlayers: RosterPlayer[];
  query: string;
  setQuery: (value: string) => void;
  sort: string;
  setSort: (value: string) => void;
  pickedRowStyle: { backgroundColor: string } | undefined;
  pickedIconStyle: { color: string } | undefined;
  onAssetDrag: RosterAssetsProps["onAssetDrag"];
  removeItem: RosterAssetsProps["removeItem"];
  addPlayer: RosterAssetsProps["addPlayer"];
}) {
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-line-soft px-3 py-1.5">
        <span className="shrink-0 text-meta font-medium text-ink-2">
          Available players
          <span className="tabular-nums text-ink-3"> · {visiblePlayers.length}</span>
        </span>
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" />
            <TextField
              aria-label={`Filter ${abbr} players`}
              placeholder="Filter players"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="h-8 w-32 rounded-control pl-7 pr-2 text-ui sm:w-36"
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
      <div>
        {visiblePlayers.length === 0 ? (
          <div className="px-3 py-2 text-meta text-ink-3">No players match this filter</div>
        ) : visiblePlayers.map((player) => (
          <RosterPlayerRow
            key={player.name}
            player={player}
            side={side}
            pkg={pkg}
            playerIds={playerIds}
            color={color}
            pickedRowStyle={pickedRowStyle}
            pickedIconStyle={pickedIconStyle}
            onAssetDrag={onAssetDrag}
            removeItem={removeItem}
            addPlayer={addPlayer}
          />
        ))}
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
  pkg,
  playerIds,
  color,
  pickedRowStyle,
  pickedIconStyle,
  onAssetDrag,
  removeItem,
  addPlayer,
}: {
  player: RosterPlayer;
  side: number;
  pkg: Package;
  playerIds: Record<string, number>;
  color: string | undefined | null;
  pickedRowStyle: { backgroundColor: string } | undefined;
  pickedIconStyle: { color: string } | undefined;
  onAssetDrag: (event: DragEvent, name: string) => void;
  removeItem: (side: number, kind: "player" | "pick", value: string) => void;
  addPlayer: (side: number, name: string) => void;
}) {
  const picked = pkg.players.includes(player.name);
  return (
    <button
      data-roster-row
      className={`${playerButton} relative text-ink`}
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
        <span className="truncate font-medium">{player.name}</span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <span className="w-14 text-right text-meta tabular-nums text-ink-2">
          {money(player.salary)}
        </span>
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

function groupByRoundAndYear(sorted: DraftPick[]) {
  const rounds: { round: number; count: number; groups: DraftPick[][] }[] = [];
  for (const pick of sorted) {
    let row = rounds.find((entry) => entry.round === pick.round);
    if (!row) {
      row = { round: pick.round, count: 0, groups: [] };
      rounds.push(row);
    }
    row.count += 1;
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

type PickChipActionProps = {
  side: number;
  abbr: string;
  pkg: Package;
  pickedChipStyle: { backgroundColor: string; borderColor: string } | undefined;
  onAssetDrag: (event: DragEvent, name: string) => void;
  removeItem: (side: number, kind: "player" | "pick", value: string) => void;
  addPick: (side: number, id: string) => void;
};

function compactProtection(protection: string | null): string {
  if (!protection) return "";
  const compact = protection.replace(/protected/i, "").replace(/\s+/g, " ").trim();
  if (!compact) return "";
  return compact.charAt(0).toLowerCase() + compact.slice(1);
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
  const summaries = [...new Set(members.map((member) => member.summary || pickLabel(member)))];
  const label = members.length > 1 ? `${summaries.join("; ")}` : summaries[0]!;
  const protection = compactProtection(first.protection);
  const foreign = Boolean(first.orig) && first.orig !== abbr;
  return (
    <button
      type="button"
      data-pick-chip
      data-round={first.round}
      className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-control border px-1.5 text-meta leading-none shadow-hairline transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
        first.round === 1
          ? "border-line-strong bg-field font-medium text-ink hover:border-ink-3 hover:bg-hover"
          : "border-line bg-surface text-ink-2 hover:border-line-strong hover:bg-field"
      }`}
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
      <span className={`tabular-nums ${first.round === 1 ? "font-semibold text-ink" : "font-medium text-ink-2"}`}>{first.year}</span>
      {foreign ? <span className="font-medium text-ink-2">{first.orig}</span> : null}
      {protection ? (
        <span className="rounded-sm bg-line-soft px-1 leading-4 text-ink-2">{protection}</span>
      ) : null}
      {first.conditional ? (
        <span className="italic text-ink-3">conditional</span>
      ) : null}
      {members.length > 1 ? (
        <span className="grid size-4 place-items-center rounded-full bg-line-soft text-meta font-semibold tabular-nums leading-none text-ink-2">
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
}) {
  const collapsible = row.round >= 2 && row.groups.length > 2;
  const collapsed = collapsible && !open;
  const pickedInRow = collapsible ? rowPickedCount(row.groups, chipProps.pkg) : 0;
  const noun = roundName(row.round);
  return (
    <div data-pick-round={row.round} className="flex items-start gap-2">
      <span className="flex h-7 w-14 shrink-0 items-center whitespace-nowrap text-meta text-ink-3">
        {roundName(row.round)}
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
        {collapsible ? (
          <button
            type="button"
            data-pick-disclosure={row.round}
            aria-expanded={open}
            aria-label={open
              ? `Hide ${row.count} ${noun}-round picks`
              : `Show ${row.count} ${noun}-round picks`}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-control px-1 text-meta leading-none text-ink-3 transition-colors hover:bg-hover hover:text-ink-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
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
      className={`px-3 py-1.5 ${separated ? "border-b border-line-soft" : ""}`}
    >
      <div className="pb-1 text-meta font-medium text-ink-2">Draft capital</div>
      {sorted.length === 0 ? (
        <div className="flex h-8 items-center">
          <span className="text-meta text-ink-3">No draft picks</span>
        </div>
      ) : (
        <div
          role="group"
          aria-label={`Draft pick inventory: ${totalCount} ${totalCount === 1 ? "pick" : "picks"}`}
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
  );
}
