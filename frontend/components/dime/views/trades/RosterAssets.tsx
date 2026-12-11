import { useEffect, useRef, useState, type DragEvent, type ReactNode, type RefObject } from "react";
import { Skeleton } from "@/components/ds/Skeleton";
import { ScrollContinuation } from "@/components/dime/scroll-continuation";
import { DataBar } from "@/components/ds/DataBar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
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
  const firstPickStyle = color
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
      pickedRowStyle={pickedRowStyle}
      firstPickStyle={firstPickStyle}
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
          trackClassName="rounded-full bg-transparent"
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

const PICK_SLOT_WIDTH = 92;
const PICK_ROWS = 2;

function usePickSlots() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [slots, setSlots] = useState(10);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const update = () => {
      const width = node.clientWidth;
      if (!width) return;
      const columns = Math.max(2, Math.floor(width / PICK_SLOT_WIDTH));
      setSlots(columns * PICK_ROWS);
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { ref, slots };
}

function PickChips({
  picks,
  pkg,
  side,
  pickedRowStyle,
  firstPickStyle,
  separated,
  onAssetDrag,
  removeItem,
  addPick,
}: {
  picks: DraftPick[];
  pkg: Package;
  side: number;
  pickedRowStyle: { backgroundColor: string } | undefined;
  firstPickStyle: { backgroundColor: string; borderColor: string } | undefined;
  separated: boolean;
  onAssetDrag: (event: DragEvent, name: string) => void;
  removeItem: (side: number, kind: "player" | "pick", value: string) => void;
  addPick: (side: number, id: string) => void;
}) {
  const sorted = picks
    .slice()
    .sort((a, b) => a.year - b.year || a.round - b.round || a.orig.localeCompare(b.orig));
  const { ref: picksRef, slots } = usePickSlots();
  const visibleCount = Math.min(slots, sorted.length);
  const visible = sorted.slice(0, visibleCount);
  const overflow = sorted.slice(visibleCount);
  const renderPick = (pick: DraftPick) => {
    const id = pickKey(pick);
    const picked = pkg.picks.includes(id);
    return (
      <button
        key={id}
        type="button"
        data-pick-chip
        data-round={pick.round}
        className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-full border px-1.5 text-meta leading-none shadow-hairline transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
          pick.round === 1
            ? "border-line-strong bg-field font-medium text-ink hover:border-ink-3 hover:bg-hover"
            : "border-line bg-surface text-ink-2 hover:border-line-strong hover:bg-field"
        }`}
        style={picked ? { ...firstPickStyle, ...pickedRowStyle } : pick.round === 1 ? firstPickStyle : undefined}
        aria-pressed={picked}
        aria-label={pick.summary || pickLabel(pick)}
        draggable
        onDragStart={(event) => onAssetDrag(event, `pick:${id}`)}
        onClick={() =>
          picked ? removeItem(side, "pick", id) : addPick(side, id)
        }
        title={pick.summary || pickLabel(pick)}
      >
        <span className={pick.round === 1 ? "font-semibold text-ink" : "font-medium text-ink-2"}>{roundLabel(pick.round)}</span>
        {pick.orig ? <span className="text-ink-3">{pick.orig}</span> : null}
      </button>
    );
  };
  const inventoryNodes = (items: DraftPick[], keyPrefix: string) => {
    const nodes: ReactNode[] = [];
    items.forEach((pick, index) => {
      if (index === 0 || pick.year !== items[index - 1]?.year) {
        nodes.push(
          <span key={`${keyPrefix}-year-${pick.year}-${index}`} className="inline-flex shrink-0 items-center gap-1">
            <span className="pl-0.5 text-meta font-semibold tabular-nums leading-none text-ink-3">
              {pick.year}
            </span>
            {renderPick(pick)}
          </span>,
        );
        return;
      }
      nodes.push(renderPick(pick));
    });
    return nodes;
  };
  return (
    <div
      data-draft-picks
      className={`px-3 py-2 ${separated ? "border-b border-line-soft" : ""}`}
    >
      {sorted.length === 0 ? (
        <span className="text-meta text-ink-3">No picks</span>
      ) : (
        <>
          <div className="flex items-baseline justify-between gap-2 pb-1.5">
            <span className="text-meta font-semibold text-ink">Draft picks</span>
            <span className="flex shrink-0 items-center gap-1.5">
              <span className="text-meta tabular-nums text-ink-3">{sorted.length} total</span>
              {overflow.length > 0 && (
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className="inline-flex h-6 shrink-0 items-center rounded-full border border-dashed border-line-strong bg-field px-2 text-meta leading-none text-ink-2 transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
                      aria-label={`Show all ${sorted.length} draft picks`}
                    >
                      <span className="font-semibold tabular-nums text-ink">{overflow.length}</span>
                      <span className="ml-1">more</span>
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="start" className="w-96 max-w-[calc(100vw-2rem)] p-2" aria-label="All draft picks">
                    <div className="flex max-h-80 flex-wrap gap-1 overflow-y-auto">
                      {inventoryNodes(sorted, "all")}
                    </div>
                  </PopoverContent>
                </Popover>
              )}
            </span>
          </div>
          <div ref={picksRef} className="flex min-w-0 flex-wrap items-center gap-1">
            {inventoryNodes(visible, "visible")}
          </div>
        </>
      )}
    </div>
  );
}
