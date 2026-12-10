import { X } from "lucide-react";
import { Button } from "../../ds/Button";
import PlayerSearch from "../PlayerSearch";
import type { ExampleMatchup, Pick, ResolvePlayer } from "./compare-types";
import { CompareHeadshot } from "./compare-headshot";
import { PlayerSlotDot } from "./compare-slots";

const EXAMPLES: ExampleMatchup[] = [
  {
    key: "jokic-embiid",
    names: ["Nikola Jokic", "Joel Embiid"],
    label: "Jokić vs Embiid",
    players: [
      { id: 203999, name: "Nikola Jokić", team: "DEN" },
      { id: 203954, name: "Joel Embiid", team: "PHI" },
    ],
  },
  {
    key: "wemby-chet",
    names: ["Victor Wembanyama", "Chet Holmgren"],
    label: "Wembanyama vs Holmgren",
    players: [
      { id: 1641705, name: "Victor Wembanyama", team: "SAS" },
      { id: 1631096, name: "Chet Holmgren", team: "OKC" },
    ],
  },
  {
    key: "ant-sga",
    names: ["Anthony Edwards", "Shai Gilgeous-Alexander"],
    label: "Edwards vs Gilgeous-Alexander",
    players: [
      { id: 1630162, name: "Anthony Edwards", team: "MIN" },
      { id: 1628983, name: "Shai Gilgeous-Alexander", team: "OKC" },
    ],
  },
];

function ExampleCardHeadshots({ example }: { example: ExampleMatchup }) {
  return (
    <span className="relative h-9 w-[58px] shrink-0" aria-hidden="true">
      {example.players.map((player, index) => (
        <CompareHeadshot
          key={player.id}
          id={player.id}
          name={player.name}
          team={player.team}
          slotIndex={index}
          className={`absolute top-0 h-9 w-12 rounded-md ${index === 0 ? "left-0" : "left-[22px]"}`}
        />
      ))}
    </span>
  );
}

function ComposerSlot({ pick, index, onRemovePick }: { pick: Pick | undefined; index: number; onRemovePick: (id: number) => void }) {
  if (!pick) {
    return (
      <span className="flex min-h-9 min-w-28 items-center gap-1.5 rounded-full border border-dashed border-line-strong px-3 text-meta text-ink-3">
        <PlayerSlotDot index={index} className="opacity-40" />
        Player {index + 1}
      </span>
    );
  }
  return (
    <span className="flex min-h-9 items-center gap-1 rounded-full border border-line bg-surface py-1 pl-3 pr-1 text-meta font-bold text-ink">
      <PlayerSlotDot index={index} className="mr-1" />
      {pick.name}
      <button type="button" aria-label={`Remove ${pick.name}`} className="flex size-6 items-center justify-center rounded-full text-ink-3 transition-colors duration-150 hover:bg-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink" onClick={() => onRemovePick(pick.id)}><X size={13} aria-hidden="true" /></button>
    </span>
  );
}

function PreviewBar({ className }: { className: string }) {
  return <span className={`block rounded-full bg-field ${className}`} />;
}

function FinishedComparisonPreview() {
  return (
    <div className="mt-12">
      <p className="text-meta font-bold text-ink-3">What the finished comparison looks like</p>
      <div aria-hidden="true" className="pointer-events-none mt-3 select-none opacity-45 [mask-image:linear-gradient(to_bottom,black_35%,transparent_92%)]">
        <div className="grid gap-4 sm:grid-cols-2">
          {[0, 1].map(column => (
            <div key={column} className="rounded-xl border border-line bg-surface p-4">
              <div className="flex items-center gap-3">
                <span className="block size-11 shrink-0 rounded-lg bg-field" />
                <div className="min-w-0 flex-1">
                  <PreviewBar className="h-2.5 w-2/3" />
                  <PreviewBar className="mt-2 h-2 w-1/3 opacity-70" />
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="mt-4 rounded-xl border border-line bg-surface px-4 py-3">
          {[0, 1, 2, 3].map(row => (
            <div key={row} className="flex items-center gap-4 border-b border-line py-2.5 last:border-b-0">
              <PreviewBar className="h-2 w-16 shrink-0 opacity-70" />
              <div className="flex flex-1 items-center justify-end gap-3">
                <PreviewBar className="h-2 w-10" />
                <PreviewBar className="h-2 w-14" />
              </div>
            </div>
          ))}
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {[0, 1].map(panel => (
            <div key={panel} className="rounded-xl border border-line bg-surface p-4">
              <PreviewBar className="h-2.5 w-1/3" />
              <div className="mt-3 flex items-end gap-1.5">
                {[10, 18, 14, 24, 12, 20].map((height, index) => (
                  <span key={index} className="block w-full rounded-sm bg-field" style={{ height: `${height * 2.5}px` }} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function CompareEmptyState({ picks, starterLoading, starterError, onAddPick, onRemovePick, onCompare, onLoadExample }: {
  picks: Pick[];
  starterLoading: string | null;
  starterError: boolean;
  onAddPick: (player: ResolvePlayer) => void;
  onRemovePick: (id: number) => void;
  onCompare: () => void;
  onLoadExample: (key: string, names: string[]) => void;
}) {
  const canCompare = picks.length >= 2;
  const slotCount = Math.min(Math.max(2, picks.length), 4);
  return (
    <div className="mx-auto max-w-3xl py-12">
      <p className="font-head text-title font-bold leading-tight text-ink" style={{ wordSpacing: "0.1em" }}>Two players, every number, side by side.</p>
      <p className="mt-2 text-ui text-ink-2">Season lines, impact, contracts, and shooting zones.</p>
      <div className="mt-6 rounded-2xl border border-line bg-surface px-6 py-7 sm:px-8">
        <div className="flex flex-wrap items-center gap-2">
          {Array.from({ length: slotCount }, (_, index) => (
            <ComposerSlot key={picks[index]?.id ?? `empty-${index}`} pick={picks[index]} index={index} onRemovePick={onRemovePick} />
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <div className="min-w-52 flex-1">
            <PlayerSearch id="compare-player-search" wide onPick={onAddPick} disabled={picks.length >= 4} placeholder="Search players…" />
          </div>
          <Button variant={canCompare ? "primary" : "ghost"} disabled={!canCompare} className={canCompare ? undefined : "text-ink-3"} onClick={onCompare}>Compare</Button>
        </div>
      </div>

      <div className="mt-8">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-meta font-bold text-ink-3">Start with an example</h2>
          <span className="text-meta text-ink-3">2025-26 season</span>
        </div>
        <div className="mt-3 flex flex-wrap gap-2.5">
          {EXAMPLES.map(example => (
            <button
              key={example.key}
              type="button"
              aria-label={`Compare ${example.players.map(player => player.name).join(" vs ")}`}
              disabled={starterLoading != null}
              onClick={() => onLoadExample(example.key, example.names)}
              className="group flex items-center gap-2.5 rounded-full border border-line bg-surface py-1.5 pl-2 pr-4 text-left transition-colors duration-150 hover:border-line-strong hover:bg-hover/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink disabled:opacity-60"
            >
              <ExampleCardHeadshots example={example} />
              <span className="truncate text-meta font-bold text-ink transition-colors duration-150 group-hover:text-accent-ink">{example.label}</span>
              {starterLoading === example.key && <span className="shrink-0 text-meta text-ink-3">Loading…</span>}
            </button>
          ))}
        </div>
        {starterError && <p role="alert" className="mt-3 text-meta text-red">Could not load those players right now. Try the search instead.</p>}
      </div>

      <FinishedComparisonPreview />
    </div>
  );
}
