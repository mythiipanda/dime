import { X } from "lucide-react";
import { teamColor } from "@/lib/team-colors";
import { nbaTeams } from "@/lib/dime-data-trades";
import { Button } from "@/components/ds/Button";
import { Select } from "@/components/ds/Select";

const teamOptions = nbaTeams.map((team) => ({ value: team.abbr, label: team.name }));

function TeamSelect({ abbr, index, setTeamAt }: { abbr: string; index: number; setTeamAt: (index: number, abbr: string) => void }) {
  return (
    <Select
      id={`trade-team-${index}`}
      value={abbr}
      onValueChange={(value) => setTeamAt(index, value)}
      options={teamOptions}
      aria-label={`Team ${index + 1}`}
      className="h-9 w-fit min-w-0 max-w-full gap-1.5 rounded-control border-transparent bg-transparent px-1.5 py-0 font-head text-body font-bold text-ink shadow-none transition-colors duration-150 hover:bg-material-panel"
      contentClassName="w-64"
    />
  );
}

export function TeamColumnHeader({
  abbr,
  side,
  teamsCount,
  setTeamAt,
  removeTeam,
}: {
  abbr: string;
  side: number;
  teamsCount: number;
  setTeamAt: (index: number, abbr: string) => void;
  removeTeam: (index: number) => void;
}) {
  const color = teamColor(abbr);
  const identityStyle = color
    ? {
        backgroundColor: `color-mix(in srgb, ${color} 8%, var(--material-inset))`,
        boxShadow: `inset 0 2px 0 ${color}`,
      }
    : undefined;
  return (
    <div data-team-header className="flex h-14 min-w-0 items-center justify-between gap-2 px-4" style={identityStyle}>
      <span className="flex min-w-0 items-center gap-2">
        <span
          className="size-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: color ?? "var(--line-strong)" }}
          aria-hidden="true"
        />
        <TeamSelect abbr={abbr} index={side} setTeamAt={setTeamAt} />
      </span>
      {teamsCount > 2 && (
        <Button size="icon" variant="quiet" aria-label={`Remove team ${side + 1}`} title="Remove team" onClick={() => removeTeam(side)}>
          <X size={13} aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
