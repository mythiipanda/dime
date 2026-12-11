import { useEffect, useRef, useState, type DragEvent, type RefObject } from "react";
import { Skeleton } from "@/components/ds/Skeleton";
import { ScrollContinuation } from "@/components/dime/scroll-continuation";
import { DataBar } from "@/components/ds/DataBar";
import { teamColor } from "@/lib/team-colors";
import { Check, ChevronDown } from "lucide-react";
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
  sharedMaxSalary: number;
  playerIds: Record<string, number>;
  loadAssets: (abbr: string) => void;
  onAssetDrag: (event: DragEvent, name: string) => void;
  removeItem: (side: number, kind: "player" | "pick", value: string) => void;
  addPlayer: (side: number, name: string) => void;
  addPick: (side: number, id: string) => void;
};

const MORE_CUE_HEIGHT = 24;

function rosterScrollEl(wrap: HTMLDivElement | null) {
  return wrap?.querySelector<HTMLElement>('[role="region"]') ?? null;
}

function snapRosterPeek(wrap: HTMLDivElement | null, footerHeight: number) {
  if (!wrap) return;
  const scrollEl = rosterScrollEl(wrap);
  if (!scrollEl) return;
  const rows = scrollEl.querySelectorAll<HTMLElement>("[data-roster-row]");
  const row = rows[0];
  if (!row) return;
  const rowH = row.getBoundingClientRect().height;
  if (!rowH) return;
  const top = scrollEl.getBoundingClientRect().top;
  const budget = Math.max(224, window.innerHeight - top - footerHeight - 24);
  const overflows = rows.length * rowH > budget;
  const cueH = overflows ? MORE_CUE_HEIGHT : 0;
  const visible = budget - cueH;
  const fullRows = Math.max(2, Math.floor((visible - 2) / rowH));
  const snapped = fullRows * rowH;
  scrollEl.style.maxHeight = `${Math.min(snapped, budget)}px`;
  scrollEl.style.scrollbarColor = "var(--ink-3) transparent";
}

function countHiddenPlayers(scrollEl: HTMLElement) {
  const bottom = scrollEl.getBoundingClientRect().bottom;
  let players = 0;
  scrollEl.querySelectorAll<HTMLElement>("[data-roster-row]").forEach((row) => {
    if (row.getBoundingClientRect().bottom > bottom + 1) players += 1;
  });
  return players;
}

function useRosterContinuationCounts(
  scrollWrapRef: RefObject<HTMLDivElement | null>,
  cardRef: RefObject<HTMLDivElement | null>,
  abbr: string,
  playerCount: number,
  pickCount: number,
  sharedMaxSalary: number,
) {
  const [moreCount, setMoreCount] = useState(0);
  useEffect(() => {
  const wrap = scrollWrapRef.current;
  if (!wrap || playerCount === 0) return;
  const footer = cardRef.current?.nextElementSibling;
  const footerHeight = footer instanceof HTMLElement ? footer.getBoundingClientRect().height : 0;
  const apply = () => {
    const currentFooter = cardRef.current?.nextElementSibling;
    const currentFooterHeight = currentFooter instanceof HTMLElement ? currentFooter.getBoundingClientRect().height : footerHeight;
    snapRosterPeek(wrap, currentFooterHeight);
    const scrollEl = rosterScrollEl(wrap);
    if (scrollEl) setMoreCount(countHiddenPlayers(scrollEl));
  };
  let frame = 0;
  const schedule = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(apply);
  };
  schedule();
  window.addEventListener("resize", schedule);
  const onScroll = (event: Event) => {
    const target = event.target as HTMLElement;
    if (target.getAttribute("aria-label")?.includes("salaries")) {
      setMoreCount(countHiddenPlayers(target));
    }
  };
  wrap.addEventListener("scroll", onScroll, true);
  const mutations = new MutationObserver(schedule);
  mutations.observe(wrap, { childList: true, subtree: true });
  const footerResize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
  if (footer instanceof HTMLElement) footerResize?.observe(footer);
  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", schedule);
    wrap.removeEventListener("scroll", onScroll, true);
    mutations.disconnect();
    footerResize?.disconnect();
  };

  }, [abbr, playerCount, pickCount, sharedMaxSalary]);
  return { moreCount };
}

export function RosterAssets({
  side,
  abbr,
  pkg,
  roster,
  sharedMaxSalary,
  playerIds,
  loadAssets,
  onAssetDrag,
  removeItem,
  addPlayer,
  addPick,
}: RosterAssetsProps) {
  const scrollWrapRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const playerCount = roster?.state === "ready" ? roster.players.length : 0;
  const pickCount = roster?.state === "ready" ? roster.picks.length : 0;
  const { moreCount } = useRosterContinuationCounts(scrollWrapRef, cardRef, abbr, playerCount, pickCount, sharedMaxSalary);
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
      pickedChipStyle={pickedChipStyle}
      separated={roster.players.length > 0}
      onAssetDrag={onAssetDrag}
      removeItem={removeItem}
      addPick={addPick}
    />
  ) : null;
  const continuationLabel = moreCount > 0
    ? `${moreCount} more ${moreCount === 1 ? "player" : "players"}`
    : "";
  return (
    <div ref={cardRef} className="rounded-card border border-line-soft bg-surface">
      <div role="region" aria-label={`${abbr} roster`}>
        <RosterColumnHeader abbr={abbr} roster={roster} />
        <RosterStatus roster={roster} abbr={abbr} loadAssets={loadAssets} />
        {pickChips}
        {roster?.state === "ready" && roster.players.length > 0 && (
          <div ref={scrollWrapRef}>
          <ScrollContinuation
            label={`${abbr} player salaries`}
            className="max-h-[max(14rem,calc(100dvh-31rem))] overflow-y-auto overscroll-y-contain focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
          >
            <div className="relative">
              {roster.players.map((player) => (
                <RosterPlayerRow
                  key={player.name}
                  player={player}
                  side={side}
                  abbr={abbr}
                  pkg={pkg}
                  sharedMaxSalary={sharedMaxSalary}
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
          </ScrollContinuation>
          {moreCount > 0 && (
            <button
              type="button"
              className="flex h-6 w-full items-center justify-center gap-1 border-t border-line-soft bg-surface text-meta font-medium text-ink-2 transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
              onClick={() => {
                const scrollEl = rosterScrollEl(scrollWrapRef.current);
                if (scrollEl) scrollEl.scrollBy({ top: scrollEl.clientHeight - 24, behavior: "smooth" });
              }}
            >
              <ChevronDown aria-hidden="true" className="size-3" strokeWidth={2.5} />
              {continuationLabel}
            </button>
          )}
          </div>
        )}
      </div>
    </div>
  );
}

function RosterColumnHeader({ abbr, roster }: { abbr: string; roster: Assets | undefined }) {
  const color = teamColor(abbr);
  const pickCount = roster?.state === "ready" ? roster.picks.length : 0;
  return (
    <div className="flex items-center gap-2 border-b border-line-soft px-3 py-1.5">
      {color ? (
        <span
          aria-hidden="true"
          className="size-2 shrink-0 rounded-full"
          style={{ backgroundColor: color }}
        />
      ) : null}
      <span className="text-ui font-semibold tracking-wide text-ink">{abbr}</span>
      {pickCount > 0 ? (
        <span className="ml-auto shrink-0 text-meta tabular-nums text-ink-3">
          {pickCount} {pickCount === 1 ? "pick" : "picks"}
        </span>
      ) : null}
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
  abbr,
  pkg,
  sharedMaxSalary,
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
  abbr: string;
  pkg: Package;
  sharedMaxSalary: number;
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
        <DataBar
          value={player.salary}
          domain={[0, sharedMaxSalary]}
          anchor="left"
          tone="team"
          team={abbr}
          size="dense"
          className="w-20"
          trackless
          trackClassName="rounded-full"
          barClassName="rounded-full"
          ariaLabel={`${player.name} salary ${money(player.salary)}`}
        />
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
        ) : null}
      </span>
    </button>
  );
}

function roundNoun(round: number, count: number) {
  const base = round === 1 ? "first" : round === 2 ? "second" : round === 3 ? "third" : `${round}th-round`;
  return count === 1 ? base : `${base}s`;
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
    if (group && group[0]?.year === pick.year && group[0]?.orig === pick.orig) {
      group.push(pick);
    } else {
      row.groups.push([pick]);
    }
  }
  return rounds;
}

function PickChips({
  picks,
  pkg,
  side,
  pickedChipStyle,
  separated,
  onAssetDrag,
  removeItem,
  addPick,
}: {
  picks: DraftPick[];
  pkg: Package;
  side: number;
  pickedChipStyle: { backgroundColor: string; borderColor: string } | undefined;
  separated: boolean;
  onAssetDrag: (event: DragEvent, name: string) => void;
  removeItem: (side: number, kind: "player" | "pick", value: string) => void;
  addPick: (side: number, id: string) => void;
}) {
  const sorted = picks
    .slice()
    .sort((a, b) => a.round - b.round || a.year - b.year || a.orig.localeCompare(b.orig));
  const roundRows = groupByRoundAndYear(sorted);
  const renderPickGroup = (members: DraftPick[]) => {
    const first = members[0]!;
    const ids = members.map((member) => pickKey(member));
    const pickedCount = ids.filter((id) => pkg.picks.includes(id)).length;
    const picked = pickedCount > 0;
    const nextId = ids.find((id) => !pkg.picks.includes(id));
    const dragId = nextId ?? ids[0]!;
    const summaries = [...new Set(members.map((member) => member.summary || pickLabel(member)))];
    const label = members.length > 1 ? `${summaries.join("; ")}` : summaries[0]!;
    return (
      <button
        key={ids.join("+")}
        type="button"
        data-pick-chip
        data-round={first.round}
        className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-1.5 text-meta leading-none shadow-hairline transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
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
        {first.orig ? <span className="text-ink-3">{first.orig}</span> : null}
        {members.length > 1 ? (
          <span className="grid size-4 place-items-center rounded-full bg-line-soft text-meta font-semibold tabular-nums leading-none text-ink-2">
            {members.length}
          </span>
        ) : null}
      </button>
    );
  };
  const totalCount = sorted.length;
  return (
    <div
      data-draft-picks
      className={`px-3 py-1.5 ${separated ? "border-b border-line-soft" : ""}`}
    >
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
            <div key={row.round} data-pick-round={row.round} className="flex items-start gap-2">
              <span className="flex h-7 w-[4.5rem] shrink-0 items-center whitespace-nowrap text-meta tabular-nums text-ink-3">
                {row.count} {roundNoun(row.round, row.count)}
              </span>
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
                {row.groups.map((members) => renderPickGroup(members))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
