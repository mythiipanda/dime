import { XIcon } from "@phosphor-icons/react/dist/ssr/X";
import { TeamMark } from "../../TeamDot";
import { nbaTeams } from "@/lib/dime-data-trades";
import { Button } from "@/components/ds/Button";
import { Select } from "@/components/ds/Select";

const teamOptions = nbaTeams.map(team => ({
  value: team.abbr,
  name: team.name,
  label: (
    <span className="flex min-w-0 items-center gap-2">
      <TeamMark team={team.abbr} className="size-6" />
      <span className="whitespace-normal text-left leading-tight">{team.name}</span>
    </span>
  ),
}));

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
      aria-label={`Team ${index + 1}, ${options.find(option => option.value === abbr)?.name ?? abbr}`}
      className="h-auto min-h-10 w-max min-w-0 max-w-full gap-2 rounded-full border-transparent bg-transparent px-2 py-1 font-head text-body font-medium text-ink shadow-none hover:bg-hover any-pointer-coarse:min-h-11 [&_img]:size-8"
      contentClassName="w-80"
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
  const mirrored = side % 2 === 1;
  const identity = (
    <span className={`flex min-w-0 flex-1 items-center gap-2 ${mirrored ? "flex-row-reverse text-right" : ""}`}>
      <TeamSelect abbr={abbr} index={side} taken={taken} setTeamAt={setTeamAt} />
    </span>
  );
  const actions = teamsCount > 2 ? (
    <span className="flex shrink-0 items-center gap-0">
      <Button size="icon" variant="quiet" aria-label={`Remove team ${side + 1}`} title="Remove team" onClick={() => removeTeam(side)}>
        <XIcon size={16} aria-hidden="true" />
      </Button>
    </span>
  ) : null;
  return (
    <div data-team-header className="flex h-14 min-w-0 items-center justify-between gap-2 px-2">
      {mirrored ? (
        <>{actions}{identity}</>
      ) : (
        <>{identity}{actions}</>
      )}
    </div>
  );
}
