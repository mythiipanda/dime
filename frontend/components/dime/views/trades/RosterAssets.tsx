import { useEffect, useRef, useState, type DragEvent, type RefObject } from "react";
import { Skeleton } from "@/components/ds/Skeleton";
import { ScrollContinuation } from "@/components/dime/scroll-continuation";
import { DataBar } from "@/components/ds/DataBar";
import { teamColor } from "@/lib/team-colors";
import { Check, ChevronDown, Plus } from "lucide-react";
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
const addAffordanceClass =
  "grid size-4 shrink-0 place-items-center rounded-sm border border-line-soft text-ink-3 " +
  "opacity-40 transition-opacity group-hover:border-ink-3 group-hover:opacity-100 " +
  "group-focus-visible:border-ink-3 group-focus-visible:opacity-100";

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
      className={`${playerButton} group relative text-ink`}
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
          className="w-28"
          trackClassName="rounded-full"
          barClassName="rounded-full opacity-90"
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
        ) : (
          <span className={addAffordanceClass}>
            <Plus aria-hidden="true" className="size-3" strokeWidth={2.5} />
          </span>
        )}
      </span>
    </button>
  );
}

function roundLabel(round: number) {
  if (round === 1) return "1st";
  if (round === 2) return "2nd";
  if (round === 3) return "3rd";
  return `${round}th`;
}

function roundNoun(round: number, count: number) {
  const base = round === 1 ? "first" : round === 2 ? "second" : round === 3 ? "third" : `${round}th-round`;
  return count === 1 ? base : `${base}s`;
}

function useScrollEdges(pickCount: number) {
  const railRef = useRef<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const measure = () => {
      setEdges({
        left: rail.scrollLeft > 1,
        right: rail.scrollLeft + rail.clientWidth < rail.scrollWidth - 1,
      });
    };
    measure();
    rail.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(rail);
    return () => {
      rail.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [pickCount]);
  return { railRef, edges };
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
    .sort((a, b) => a.year - b.year || a.round - b.round || a.orig.localeCompare(b.orig));
  const years: { year: number; groups: DraftPick[][] }[] = [];
  for (const pick of sorted) {
    const last = years[years.length - 1];
    if (!last || last.year !== pick.year) {
      years.push({ year: pick.year, groups: [] });
    }
    const column = years[years.length - 1]!;
    const group = column.groups[column.groups.length - 1];
    if (group && group[0]?.round === pick.round && group[0]?.orig === pick.orig) {
      group.push(pick);
    } else {
      column.groups.push([pick]);
    }
  }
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
        <span className={first.round === 1 ? "font-semibold text-ink" : "font-medium text-ink-2"}>{roundLabel(first.round)}</span>
        {first.orig ? <span className="text-ink-3">{first.orig}</span> : null}
        {members.length > 1 ? (
          <span className="grid size-4 place-items-center rounded-full bg-line-soft text-meta font-semibold tabular-nums leading-none text-ink-2">
            {members.length}
          </span>
        ) : null}
      </button>
    );
  };
  const roundCounts = new Map<number, number>();
  for (const pick of sorted) roundCounts.set(pick.round, (roundCounts.get(pick.round) ?? 0) + 1);
  const countSummary = [...roundCounts.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([round, count]) => `${count} ${roundNoun(round, count)}`)
    .join(" · ");
  const { railRef, edges } = useScrollEdges(sorted.length);
  return (
    <div
      data-draft-picks
      className={`px-3 py-1 ${separated ? "border-b border-line-soft" : ""}`}
    >
      <div className="flex h-9 min-w-0 items-center gap-2">
        {sorted.length === 0 ? (
          <span className="text-meta text-ink-3">No draft picks</span>
        ) : (
          <>
            <span className="shrink-0 whitespace-nowrap text-meta tabular-nums text-ink-3">
              {countSummary}
            </span>
            <span className="h-4 w-px shrink-0 bg-line-soft" aria-hidden="true" />
            <div className="relative h-full min-w-0 flex-1">
              <div
                ref={railRef}
                role="group"
                aria-label={`Draft pick inventory: ${countSummary}`}
                tabIndex={0}
                className="flex h-full items-center gap-1.5 overflow-x-auto overscroll-x-contain [scrollbar-width:thin] [scrollbar-color:var(--line-strong)_transparent] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
              >
                {years.map((column) => (
                  <div key={column.year} data-pick-year className="flex shrink-0 items-center gap-1">
                    <span className="pl-0.5 pr-0.5 text-meta font-semibold tabular-nums leading-none text-ink-3">
                      {column.year}
                    </span>
                    {column.groups.map((members) => renderPickGroup(members))}
                  </div>
                ))}
              </div>
              {edges.left ? (
                <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 w-6 bg-gradient-to-r from-surface to-transparent" />
              ) : null}
              {edges.right ? (
                <span aria-hidden="true" data-pick-edge-fade className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-surface to-transparent" />
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
