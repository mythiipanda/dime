import { useEffect, useRef, useState, type DragEvent, type RefObject } from "react";
import { Skeleton } from "@/components/ds/Skeleton";
import { ScrollContinuation } from "@/components/dime/scroll-continuation";
import { DataBar, DataBarScale } from "@/components/ds/DataBar";
import { teamColor } from "@/lib/team-colors";
import { Check, ChevronDown, Plus } from "lucide-react";
import { Headshot } from "./Headshot";
import type { Assets, Package, Pick as DraftPick, RosterPlayer } from "./trade-types";
import {
  chipButton,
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
  const header = scrollEl.querySelector<HTMLElement>("[data-scale-header]");
  const headerH = header ? header.getBoundingClientRect().height : 0;
  const picks = scrollEl.querySelector<HTMLElement>("[data-draft-picks]");
  const picksH = picks ? picks.getBoundingClientRect().height : 0;
  const top = scrollEl.getBoundingClientRect().top;
  const budget = Math.max(224, window.innerHeight - top - footerHeight - 24);
  const overflows = headerH + rows.length * rowH + picksH > budget;
  const cueH = overflows ? MORE_CUE_HEIGHT : 0;
  const visible = budget - headerH - cueH;
  const fullRows = Math.max(2, Math.floor((visible - 2) / rowH));
  const snapped = headerH + fullRows * rowH + cueH;
  scrollEl.style.maxHeight = `${Math.min(snapped, budget)}px`;
  scrollEl.style.scrollbarColor = "var(--ink-3) transparent";
}

function countHiddenAssets(scrollEl: HTMLElement) {
  const bottom = scrollEl.getBoundingClientRect().bottom;
  let players = 0;
  scrollEl.querySelectorAll<HTMLElement>("[data-roster-row]").forEach((row) => {
    if (row.getBoundingClientRect().bottom > bottom + 1) players += 1;
  });
  let picks = 0;
  scrollEl.querySelectorAll<HTMLElement>("[data-pick-chip]").forEach((chip) => {
    if (chip.getBoundingClientRect().bottom > bottom + 1) picks += 1;
  });
  return { players, picks };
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
  const [morePickCount, setMorePickCount] = useState(0);
  useEffect(() => {
  const wrap = scrollWrapRef.current;
  if (!wrap || playerCount === 0) return;
  const footer = cardRef.current?.nextElementSibling;
  const footerHeight = footer instanceof HTMLElement ? footer.getBoundingClientRect().height : 0;
  const updateCounts = (scrollEl: HTMLElement) => {
    const hidden = countHiddenAssets(scrollEl);
    setMoreCount(hidden.players);
    setMorePickCount(hidden.picks);
  };
  const apply = () => {
    const currentFooter = cardRef.current?.nextElementSibling;
    const currentFooterHeight = currentFooter instanceof HTMLElement ? currentFooter.getBoundingClientRect().height : footerHeight;
    snapRosterPeek(wrap, currentFooterHeight);
    const scrollEl = rosterScrollEl(wrap);
    if (scrollEl) updateCounts(scrollEl);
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
      updateCounts(target);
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
  return { moreCount, morePickCount };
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
  const { moreCount, morePickCount } = useRosterContinuationCounts(scrollWrapRef, cardRef, abbr, playerCount, pickCount, sharedMaxSalary);
  const color = teamColor(abbr);
  const pickedRowStyle = color
    ? { backgroundColor: `color-mix(in srgb, ${color} 12%, transparent)` }
    : undefined;
  const pickedIconStyle = color
    ? { color: `color-mix(in srgb, ${color} 65%, var(--ink))` }
    : undefined;
  const pickChips = roster?.state === "ready" && roster.picks.length > 0 ? (
    <PickChips
      picks={roster.picks}
      pkg={pkg}
      side={side}
      pickedRowStyle={pickedRowStyle}
      onAssetDrag={onAssetDrag}
      removeItem={removeItem}
      addPick={addPick}
    />
  ) : null;
  const continuationLabel = moreCount > 0
    ? `${moreCount} more ${moreCount === 1 ? "player" : "players"}${morePickCount > 0 ? ` · ${morePickCount} ${morePickCount === 1 ? "pick" : "picks"}` : ""}`
    : morePickCount > 0
      ? `${morePickCount} more ${morePickCount === 1 ? "pick" : "picks"}`
      : "";
  return (
    <div ref={cardRef} className="rounded-card border border-line-soft bg-surface">
      <div className="flex items-center gap-1.5 border-b border-line-soft px-3 py-1.5 text-meta font-semibold uppercase tracking-[0.07em] text-ink-3">
        {color ? <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" /> : null}
        {abbr} roster{" "}
        {roster?.state === "ready" ? `· ${roster.season}` : ""}
      </div>
      <div role="region" aria-label={`${abbr} roster`}>
        <RosterStatus roster={roster} abbr={abbr} loadAssets={loadAssets} />
        {roster?.state === "ready" && roster.players.length > 0 && (
          <div ref={scrollWrapRef}>
          <ScrollContinuation
            label={`${abbr} player salaries and draft picks`}
            className="max-h-[max(14rem,calc(100dvh-31rem))] overflow-y-auto overscroll-y-contain focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
          >
            {sharedMaxSalary > 0 && (
              <div data-scale-header className="sticky top-0 z-10 flex justify-end border-b border-line-soft bg-surface px-3 pt-1.5 pb-1">
                <span className="flex items-center gap-2">
                  <DataBarScale
                    domain={[0, sharedMaxSalary]}
                    format={(v) => (v === 0 ? "$0" : `$${Math.round(v)}M`)}
                    className="w-36"
                  />
                  <span className="w-14 shrink-0" aria-hidden="true" />
                  <span className="size-4 shrink-0" aria-hidden="true" />
                </span>
              </div>
            )}
            <div className="relative">
              <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-[100px] z-10 w-36">
                {[0, 50, 100].map((position) => (
                  <span
                    key={position}
                    className="absolute inset-y-0 w-px bg-line"
                    style={{ left: position === 100 ? "auto" : `${position}%`, right: position === 100 ? 0 : "auto" }}
                  />
                ))}
              </div>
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
            {pickChips}
            {(moreCount > 0 || morePickCount > 0) && (
              <button
                type="button"
                className="sticky bottom-0 z-20 flex h-6 w-full items-center justify-center gap-1 border-t border-line-soft bg-surface text-meta font-medium text-ink-2 transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
                onClick={() => {
                  const scrollEl = rosterScrollEl(scrollWrapRef.current);
                  if (scrollEl) scrollEl.scrollBy({ top: scrollEl.clientHeight - 24, behavior: "smooth" });
                }}
              >
                <ChevronDown aria-hidden="true" className="size-3" strokeWidth={2.5} />
                {continuationLabel}
              </button>
            )}
          </ScrollContinuation>
          </div>
        )}
        {roster?.state === "ready" && roster.players.length === 0 && pickChips}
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
          team={abbr}
          shape="row"
        />
        <span className="truncate font-medium">{player.name}</span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <DataBar value={player.salary} domain={[0, sharedMaxSalary]} anchor="left" tone="team" team={abbr} className="w-36" ariaLabel={`${player.name} salary ${money(player.salary)}`} />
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
          <span className="grid size-4 shrink-0 place-items-center rounded-sm border border-line text-ink-3 transition-colors group-hover:border-ink-3 group-hover:text-ink group-focus-visible:border-ink-3 group-focus-visible:text-ink">
            <Plus aria-hidden="true" className="size-3" strokeWidth={2.5} />
          </span>
        )}
      </span>
    </button>
  );
}

function PickChips({
  picks,
  pkg,
  side,
  pickedRowStyle,
  onAssetDrag,
  removeItem,
  addPick,
}: {
  picks: DraftPick[];
  pkg: Package;
  side: number;
  pickedRowStyle: { backgroundColor: string } | undefined;
  onAssetDrag: (event: DragEvent, name: string) => void;
  removeItem: (side: number, kind: "player" | "pick", value: string) => void;
  addPick: (side: number, id: string) => void;
}) {
  const sorted = picks
    .slice()
    .sort((a, b) => a.year - b.year || a.round - b.round || a.orig.localeCompare(b.orig));
  return (
    <div data-draft-picks className="border-t border-line-soft px-3 py-2">
      <div className="pb-1 text-meta font-semibold uppercase tracking-[0.07em] text-ink-3">
        Draft picks (no salary value)
      </div>
      <div className="flex flex-wrap gap-1">
        {sorted.map((pick) => {
          const id = pickKey(pick);
          const picked = pkg.picks.includes(id);
          return (
            <button
              key={id}
              data-pick-chip
              className={`${chipButton} inline-flex items-baseline gap-1`}
              style={picked ? pickedRowStyle : undefined}
              aria-pressed={picked}
              draggable
              onDragStart={(event) => onAssetDrag(event, `pick:${id}`)}
              onClick={() =>
                picked ? removeItem(side, "pick", id) : addPick(side, id)
              }
              title={pick.summary || pickLabel(pick)}
            >
              <span className="tabular-nums text-ink-3">&apos;{String(pick.year).slice(2)}</span>
              <span className={pick.round === 1 && !picked ? "font-bold text-ink" : "text-ink-3"}>R{pick.round}</span>
              {pick.orig ? (
                <span className="text-ink-3">
                  {pick.orig}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
