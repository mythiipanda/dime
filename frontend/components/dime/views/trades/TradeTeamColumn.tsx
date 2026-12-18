import { XIcon } from "@phosphor-icons/react/dist/ssr/X";
import { teamColor } from "@/lib/team-colors";
import { nbaTeams } from "@/lib/dime-data-trades";
import { Button } from "@/components/ds/Button";
import { Select } from "@/components/ds/Select";

const teamOptions = nbaTeams.map((team) => ({ value: team.abbr, label: team.name }));

function TeamSelect({ abbr, index, taken, setTeamAt }: { abbr: string; index: number; taken: string[]; setTeamAt: (index: number, abbr: string) => void }) {
  const options = teamOptions.filter(
    (option) => option.value === abbr || !taken.includes(option.value),
  );
  return (
    <Select
      id={`trade-team-${index}`}
      value={abbr}
      onValueChange={(value) => setTeamAt(index, value)}
      options={options}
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
  taken,
  setTeamAt,
  removeTeam,
}: {
  abbr: string;
  side: number;
  teamsCount: number;
  taken: string[];
  setTeamAt: (index: number, abbr: string) => void;
  removeTeam: (index: number) => void;
}) {
  const color = teamColor(abbr);
  const mirrored = side % 2 === 1;
  const identity = (
    <span className={`flex min-w-0 flex-1 items-center gap-2 ${mirrored ? "flex-row-reverse text-right" : ""}`}>
      <span
        className="size-2.5 shrink-0 rounded-full"
        style={{ backgroundColor: color ?? "var(--line-strong)" }}
        aria-hidden="true"
      />
      <TeamSelect abbr={abbr} index={side} taken={taken} setTeamAt={setTeamAt} />
    </span>
  );
  const actions = teamsCount > 2 ? (
    <span className="flex shrink-0 items-center gap-0.5">
      <Button size="icon" variant="quiet" aria-label={`Remove team ${side + 1}`} title="Remove team" onClick={() => removeTeam(side)}>
        <XIcon size={14} aria-hidden="true" />
      </Button>
    </span>
  ) : null;
  return (
    <div data-team-header className="flex h-14 min-w-0 items-center justify-between gap-2 px-4">
      {mirrored ? (
        <>{actions}{identity}</>
      ) : (
        <>{identity}{actions}</>
      )}
    </div>
  );
}
