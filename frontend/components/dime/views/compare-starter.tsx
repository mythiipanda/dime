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

function ComposerChip({ pick, index, onRemovePick }: { pick: Pick; index: number; onRemovePick: (id: number) => void }) {
  return (
    <span className="flex min-h-9 items-center gap-1 rounded-full border border-line bg-surface py-1 pl-3 pr-1 text-meta font-bold text-ink">
      <PlayerSlotDot index={index} className="mr-1" />
      {pick.name}
      <button type="button" aria-label={`Remove ${pick.name}`} className="flex size-6 items-center justify-center rounded-full text-ink-3 transition-colors duration-150 hover:bg-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-ink" onClick={() => onRemovePick(pick.id)}><X size={13} aria-hidden="true" /></button>
    </span>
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
  return (
    <div className="mx-auto max-w-3xl py-12">
      <p className="text-ui text-ink-2">Season lines, impact, contracts, and shooting zones.</p>
      <div className="mt-4 rounded-2xl border border-line bg-surface px-6 py-7 sm:px-8">
        {picks.length > 0 && (
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {picks.map((pick, index) => (
              <ComposerChip key={pick.id} pick={pick} index={index} onRemovePick={onRemovePick} />
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-52 flex-1">
            <PlayerSearch id="compare-player-search" wide onPick={onAddPick} disabled={picks.length >= 4} placeholder="Search players…" />
          </div>
          {canCompare && <Button variant="primary" onClick={onCompare}>Compare</Button>}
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
    </div>
  );
}
