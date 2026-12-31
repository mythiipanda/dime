"use client";

import { XIcon } from "@phosphor-icons/react";
import { Skeleton } from "@/components/ds/Skeleton";
import { DataState } from "@/components/ds/DataState";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { Select } from "@/components/ds/Select";
import { fmtDriver, ShapeChart } from "./history-shape-chart";
import { Headshot, SEASONS } from "./history-shared";
import type { AskFn, CompRow, CompsResponse } from "./history-shared";
import { AskAction } from "../AskAction";
import { comparePicksKey } from "./compare-types";

type Pin = { player: string; season: string };

type CompsSurfaceProps = {
  player: string;
  season: string;
  comps: CompsResponse | null;
  compsLoading: boolean;
  compsError: string | null;
  pin: Pin | null;
  pinDiffers: boolean;
  pinZ: Record<string, number> | null;
  pinId: number | null;
  selectedComp: number;
  onSelectComp: (index: number) => void;
  onPinChange: (pin: Pin | null) => void;
  walkTo: (name: string, season: string) => void;
  onSelectSeason: (season: string) => void;
  winStart: string;
  winEnd: string;
  onWinStartChange: (value: string) => void;
  onWinEndChange: (value: string) => void;
  seasonOptions: { value: string; label: string }[];
  onAsk?: AskFn;
};

function PinControls({ player, season, pin, pinDiffers, pinId, comps, onPinChange }:
  Pick<CompsSurfaceProps, "player" | "season" | "pin" | "pinDiffers" | "pinId" | "comps" | "onPinChange">) {
  if (pin == null) {
    return (
      <button
        type="button"
        data-testid="pin-season"
        className="ml-auto rounded-sm text-meta text-ink-3 underline-offset-2 transition-colors hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        onClick={() => onPinChange({ player, season })}
      >
        Pin
      </button>
    );
  }
  return (
    <span className="ml-auto flex min-w-0 max-w-full items-center gap-2 rounded-full border border-line px-2 py-0 text-meta text-ink-2">
      <span className="min-w-0 truncate">Pinned: {pin.player} {pin.season}</span>
      {pinId != null && pinDiffers && (comps?.player as { id?: number } | undefined)?.id != null && (
        <button
          type="button"
          data-testid="compare-pair"
          className="shrink-0 rounded-sm text-accent-ink underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          onClick={() => {
            const targetId = (comps?.player as { id?: number } | undefined)?.id;
            if (targetId == null || pinId == null || !pin) return;
            try {
              const key = comparePicksKey();
              if (!key) return;
              window.localStorage.setItem(key, JSON.stringify([
                { id: targetId, name: player, season },
                { id: pinId, name: pin.player, season: pin.season },
              ]));
            } catch {}
            window.dispatchEvent(new CustomEvent("dime:navigate", { detail: { tab: "compare" } }));
          }}
        >
          Compare
        </button>
      )}
      <button
        type="button"
        data-testid="unpin"
        aria-label="Unpin"
        className="shrink-0 rounded-sm text-ink-3 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        onClick={() => onPinChange(null)}
      >
        <XIcon size={16} aria-hidden="true" />
      </button>
    </span>
  );
}

function qualificationMinimum(rule: string): string | null {
  const match = rule.match(/^gp>=(\d+) and gp\*min>=(\d+) total minutes$/);
  if (!match) return null;
  return `at least ${match[1]} games and ${Number(match[2]).toLocaleString("en-US")} total minutes`;
}

function UnqualifiedNotice({ player, season, comps, onSelectSeason }:
  Pick<CompsSurfaceProps, "player" | "season" | "onSelectSeason"> & { comps: CompsResponse }) {
  if (!comps.qualification) return null;
  const games = comps.qualification.gp;
  const minutes = comps.qualification.total_min != null ? ` and ${Math.round(comps.qualification.total_min).toLocaleString("en-US")} total minutes` : "";
  const minimum = qualificationMinimum(comps.qualification.rule);
  return (
    <div className="mt-2 border-y border-line/60 py-3 text-ui text-ink-2">
      <p>
        {`${player}'s ${season} season does not qualify for era comparisons.${minimum ? ` The minimum is ${minimum}.` : " The source qualification minimum applies."} This season has ${games} ${games === 1 ? "game" : "games"}${minutes}.`}
      </p>
      {comps.qualifying_seasons && comps.qualifying_seasons.length > 0 && (
        <p className="mt-2">
          Qualifying seasons:{" "}
          {comps.qualifying_seasons.map((qualifyingSeason, i) => (
            <span key={qualifyingSeason}>
              {i > 0 && ", "}
              <button
                type="button"
                className="rounded-sm text-meta text-ink-2 underline decoration-line underline-offset-2 transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                onClick={() => onSelectSeason(qualifyingSeason)}
              >
                {qualifyingSeason}
              </button>
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

function MatchShape({ comps, player, season, pin, pinDiffers, pinZ, selectedComp, onAsk }:
  Pick<CompsSurfaceProps, "player" | "season" | "pin" | "pinDiffers" | "pinZ" | "selectedComp" | "onAsk"> & { comps: CompsResponse }) {
  const features = comps.meta?.features ?? [];
  const labels = comps.meta?.feature_labels ?? {};
  const tz = comps.player?.z;
  const rows = comps.rows ?? [];
  const active = rows[Math.min(selectedComp, rows.length - 1)];
  return (
    <>
      {(() => {
        if (!tz || features.length === 0) return null;
        if (pin && pinDiffers && pinZ) {
          return <ShapeChart target={tz} comp={pinZ} features={features} labels={labels} compName={`pinned ${pin.player} ${pin.season}`} targetName={`${player} ${season}`} mode="pin" />;
        }
        if (!active?.z) return null;
        return <ShapeChart target={tz} comp={active.z} features={features} labels={labels} compName={`${active.PLAYER} ${active.season}`} targetName={`${player} ${season}`} />;
      })()}
      {onAsk && (
        <div className="mt-2">
          <AskAction
            onAsk={onAsk}
            size="xs"
            testId="ask-match"
            label="Ask why they match"
            text={active ? `Why do ${player} ${season} and ${pin && pinDiffers ? `${pin.player} ${pin.season}` : `${active.PLAYER} ${active.season}`} match statistically: break down the shared shape, which features drive the similarity, and where they diverge.` : ""}
            context={active ? {
              kind: "era_comps",
              summary: `era match: ${player} ${season} vs ${pin && pinDiffers ? `${pin.player} ${pin.season}` : `${active.PLAYER} ${active.season}`}`,
              entities: {
                player,
                season,
                comp: pin && pinDiffers ? `${pin.player} ${pin.season}` : `${active.PLAYER} ${active.season}`,
                compPlayer: pin && pinDiffers ? pin.player : active.PLAYER,
                compSeason: pin && pinDiffers ? pin.season : active.season,
                similarity: active.similarity,
                drivers: (active.drivers ?? []).map((d) => ({ stat: d.stat, target: d.target, comp: d.comp })),
              },
            } : undefined}
            disabled={!active}
          />
        </div>
      )}
    </>
  );
}

function CompCard({ comp, index: i, selectedComp, onSelectComp, walkTo }:
  Pick<CompsSurfaceProps, "selectedComp" | "onSelectComp" | "walkTo"> & { comp: CompRow; index: number }) {
  return (
    <div
      className={`py-2 ${i > 0 ? "border-t border-line/60" : ""} ${i === selectedComp ? "bg-field" : ""} rounded-control px-2 -mx-2`}
    >
      <div className="flex items-center justify-between gap-2 text-ui">
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-control text-left text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          onClick={() => onSelectComp(i)}
          aria-pressed={i === selectedComp}
        >
          <Headshot id={comp.PLAYER_ID} name={comp.PLAYER} size={26} />
          <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center">
            <span className="min-w-0 truncate">{comp.PLAYER}</span>
            <span className="flex min-w-0 items-center gap-2 text-meta text-ink-3 sm:ml-2">
              <span className="shrink-0">{comp.season} {comp.TEAM}{comp.age != null ? `, age ${comp.age}` : ""}</span>
              {comp.shared_archetype && comp.archetype && (
                <span className="min-w-0 truncate">{comp.archetype}</span>
              )}
            </span>
          </span>
        </button>
        <span className="w-12 shrink-0 text-right tabular-nums font-medium text-ink">
          {comp.similarity?.toFixed(1)}
        </span>
        <button
          type="button"
          data-testid={i === 0 ? "walk-comp" : undefined}
          className="rounded-sm text-meta text-ink-3 underline-offset-2 transition-colors hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          onClick={() => walkTo(comp.PLAYER, comp.season)}
        >
          Open
        </button>
      </div>
      {i === selectedComp && comp.drivers && comp.drivers.length > 0 && (
        <div className="mt-1 space-y-0 pl-8">
          {comp.drivers.map((driver) => (
            <div key={driver.stat} className="flex items-baseline justify-between gap-2 text-meta">
              <span className="text-ink-3">{driver.stat}</span>
              <span className=" tabular-nums text-ink-2">
                {fmtDriver(driver.stat, driver.target)}
                <span className="mx-1 text-ink-3">vs</span>
                {fmtDriver(driver.stat, driver.comp)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const WINDOW_START_OPTIONS = [
  { value: "", label: `From ${SEASONS[SEASONS.length - 1]}` },
  ...SEASONS.map((season) => ({ value: season, label: season })),
];
const WINDOW_END_OPTIONS = [
  { value: "", label: "To present" },
  ...SEASONS.map((season) => ({ value: season, label: season })),
];
const windowSelectClass = "h-8 w-auto min-w-0 max-w-full gap-2 px-2 text-meta font-medium text-ink-2 max-md:h-11";

function PoolWindowControls({ winStart, winEnd, onWinStartChange, onWinEndChange }:
  Pick<CompsSurfaceProps, "winStart" | "winEnd" | "onWinStartChange" | "onWinEndChange">) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-meta text-ink-3">
      <span className=" text-meta">Pool window</span>
      <Select
        value={winStart}
        data-testid="window-start"
        aria-label="Pool window start season"
        onValueChange={onWinStartChange}
        options={WINDOW_START_OPTIONS}
        className={windowSelectClass}
        contentClassName="w-36 min-w-0"
      />
      <Select
        value={winEnd}
        data-testid="window-end"
        aria-label="Pool window end season"
        onValueChange={onWinEndChange}
        options={WINDOW_END_OPTIONS}
        className={windowSelectClass}
        contentClassName="w-36 min-w-0"
      />
      {(winStart || winEnd) && (
        <button
          type="button"
          data-testid="window-clear"
          className="rounded-sm text-meta text-ink-3 underline-offset-2 transition-colors hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          onClick={() => { onWinStartChange(""); onWinEndChange(""); }}
        >
          Clear
        </button>
      )}
    </div>
  );
}

export function EraCompsSection({ player, season, comps, compsLoading, compsError, pin, pinDiffers, pinZ, pinId, selectedComp, onSelectComp, onPinChange, walkTo, onSelectSeason, winStart, winEnd, onWinStartChange, onWinEndChange, seasonOptions, onAsk }: CompsSurfaceProps) {
  return (
    <section id="era-comps" className="mt-6 scroll-mt-4 rounded-card bg-surface p-4 shadow-hairline sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 break-words text-ui font-bold text-ink">
          Era-relative neighbors, {player}
        </h3>
        <Select
          value={season}
          onValueChange={onSelectSeason}
          options={seasonOptions}
          aria-label="Select a season to compare eras"
          className="h-8 w-auto max-w-full font-semibold max-md:h-11"
        />
        <PinControls player={player} season={season} pin={pin} pinDiffers={pinDiffers} pinId={pinId} comps={comps} onPinChange={onPinChange} />
      </div>
      {compsLoading && (
        <div className="mt-2 space-y-2" role="status" aria-label="Loading era comps">
          {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[52px] rounded-control" />)}
        </div>
      )}
      {compsError && !compsLoading && (
        <DataState tone="error" label={compsError} className="mt-2" />
      )}
      {!compsLoading && !compsError && comps?.qualified === false && comps.qualification && (
        <UnqualifiedNotice player={player} season={season} comps={comps} onSelectSeason={onSelectSeason} />
      )}
      {!compsLoading && !compsError && comps?.qualified !== false && comps?.rows && comps.rows.length === 0 && (
        <DataState tone="absent" label="No era neighbors in this pool" className="mt-2" />
      )}
      {!compsLoading && !compsError && comps?.qualified !== false && comps?.rows && comps.rows.length > 0 && (
        <div key={`${player}-${season}-${winStart}-${winEnd}`} className="mt-2 animate-in fade-in-0 duration-150 motion-reduce:animate-none">
          <MatchShape comps={comps} player={player} season={season} pin={pin} pinDiffers={pinDiffers} pinZ={pinZ} selectedComp={selectedComp} onAsk={onAsk} />
          <div className="mt-2">
            {comps.rows.map((comp, i) => (
              <CompCard key={`${comp.PLAYER_ID}-${comp.season}-${i}`} comp={comp} index={i} selectedComp={selectedComp} onSelectComp={onSelectComp} walkTo={walkTo} />
            ))}
          </div>
        </div>
      )}
      <PoolWindowControls winStart={winStart} winEnd={winEnd} onWinStartChange={onWinStartChange} onWinEndChange={onWinEndChange} />
      <div className="mt-2 text-meta text-ink-3">
        <QuietDetails label={<>Similarity method</>}>
          <p className="text-meta leading-[1.6] text-ink-2">
            Similarity is 100/(1+d/20), where d is the distance between within-season z-scores. Each feature is standardized inside its own season's qualified pool, so the match compares era-relative shape rather than raw level.
          </p>
        </QuietDetails>
      </div>
    </section>
  );
}
