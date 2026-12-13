import { formatSignedNumber } from "@/lib/numeric-semantics";
import type { Candidate } from "./AwardsView";

export function scoreSigma(value: number): string {
  return `${value >= 0 ? "+" : "−"}${Math.abs(value).toFixed(2)}σ`;
}

function ScoreValue({ score, leader = false }: { score: number; leader?: boolean }) {
  return (
    <div className="flex w-full min-w-0 flex-col items-end">
      <span className={leader
        ? "font-head text-[1.25rem] font-bold leading-none tracking-tight tabular-nums text-accent-ink xl:text-[1.45rem]"
        : "text-body font-semibold leading-none tabular-nums text-ink"
      }>{scoreSigma(score)}</span>
    </div>
  );
}

function floorprintCaveat(candidate: Candidate): string | null {
  const reliability = candidate.lineup_reliability;
  if (typeof reliability === "number" && Number.isFinite(reliability) && reliability < 0.4) return "Low reliability";
  if (typeof candidate.minutes === "number" && Number.isFinite(candidate.minutes) && candidate.minutes < 500) return "Low minutes";
  return null;
}

export function ImpactEvidence({ candidate, leader = false, floorprintMode }: { candidate: Candidate; leader?: boolean; floorprintMode: boolean }) {
  if (!floorprintMode) return <ScoreValue score={candidate.score} leader={leader} />;
  const value = candidate.floorprint;
  const hasValue = typeof value === "number" && Number.isFinite(value);
  const caveat = floorprintCaveat(candidate);
  return (
    <div className="flex w-full min-w-0 flex-col items-end gap-0.5 text-right">
      <span className={leader
        ? "font-head text-[1.25rem] font-bold leading-none tracking-tight tabular-nums text-accent-ink xl:text-[1.45rem]"
        : "text-body font-semibold leading-none tabular-nums text-ink"
      }>{scoreSigma(candidate.score)}</span>
      <span className="whitespace-nowrap text-meta leading-none tabular-nums text-ink-3">
        Impact {hasValue ? `${formatSignedNumber(value, 1)} pts/100` : "—"}
      </span>
      {caveat ? <span className="whitespace-nowrap text-meta leading-none text-orange">{caveat}</span> : null}
    </div>
  );
}
