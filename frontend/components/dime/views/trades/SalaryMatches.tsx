import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ds/Button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import { exactMoney } from "@/lib/money";
import type { TradeDraft } from "./trade-decision";
import type { CheckState } from "./trade-types";

type PackageRow = { team: string; players: string; package_salary: number; legal: boolean };
type Match = { players: string[]; salary: number; keepsPlayers: boolean };
type Search = { team: string; incoming: string; outgoing: string[]; season: string; choose: (players: string[]) => void };

function MatchDialog({ team, incoming, outgoing, season, choose }: Search) {
  const [matches, setMatches] = useState<Match[]>();
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const pending = useRef<string[] | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function search() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setMatches(undefined);
    setError("");
    try {
      const response = await fetch(`${BACKEND}${apiPath("/trade/partners")}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ player: incoming, teams: team, season, max_packages: 5 }),
        signal: controller.signal,
      });
      const result = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok || !result.ok || !Array.isArray(result.rows)) {
        setError(result.error || "Couldn’t load salary matches.");
        return;
      }
      // Each suggestion is the entire outgoing package, including any players already selected.
      const options: Match[] = result.rows.flatMap((row: PackageRow) => {
        if (row.team !== team || !row.legal) return [];
        const players = row.players.split(", ").filter(Boolean);
        const keepsPlayers = outgoing.every(name => players.includes(name));
        if (!players.length || (keepsPlayers && players.length === outgoing.length)) return [];
        return [{ players, salary: row.package_salary, keepsPlayers }];
      });
      setMatches(options.sort((a, b) => Number(b.keepsPlayers) - Number(a.keepsPlayers)));
    } catch {
      if (!controller.signal.aborted) setError("Couldn’t load salary matches. Check your connection and try again.");
    }
  }

  return <Dialog onOpenChange={open => open ? void search() : request.current?.abort()}>
    <DialogTrigger asChild><Button size="sm">Find salary matches</Button></DialogTrigger>
    <DialogContent className="grid gap-4 p-4 sm:p-6" onCloseAutoFocus={event => {
      const choice = pending.current;
      if (!choice) return;
      pending.current = null;
      event.preventDefault();
      choose(choice);
      const verdict = document.getElementById("trade-salary-evaluation");
      verdict?.focus({ preventScroll: true });
      verdict?.scrollIntoView({ block: "nearest" });
    }}>
      <div>
        <DialogTitle className="font-head text-section font-semibold">{team} packages for {incoming}</DialogTitle>
        <DialogDescription className="mt-1 text-ui text-ink-2">
          {team} currently sends {outgoing.join(", ")}. Choose a salary match to recheck the trade.
        </DialogDescription>
      </div>
      <MatchList outgoing={outgoing} matches={matches} error={error} retry={search}
        choose={players => { pending.current = players; }} />
      <div className="sticky -bottom-4 -mb-4 flex justify-end bg-surface py-4 sm:-bottom-6 sm:-mb-6 sm:pb-6">
        <DialogClose asChild><Button variant="quiet">Cancel</Button></DialogClose>
      </div>
    </DialogContent>
  </Dialog>;
}

function MatchList({ outgoing, matches, error, retry, choose }: {
  outgoing: string[]; matches?: Match[]; error: string; retry: () => void; choose: Search["choose"];
}) {
  if (error) return <div className="flex flex-wrap items-center justify-between gap-2">
    <p role="alert" className="text-ui text-red">{error}</p>
    <Button size="sm" onClick={retry}>Retry</Button>
  </div>;
  if (!matches) return <p role="status" className="text-ui text-ink-2">Checking salaries…</p>;
  if (!matches.length) return <p role="status" className="text-ui">No other packages matched this salary.</p>;
  return <ul className="divide-y divide-line border-y border-line">
    {matches.map(({ players, salary, keepsPlayers }) => {
      const action = keepsPlayers ? "Add" : "Replace";
      const names = players.filter(player => !keepsPlayers || !outgoing.includes(player)).join(", ");
      return <li key={players.join(",")} className="flex items-center justify-between gap-3 py-3">
        <div className="grid min-w-0 gap-1 text-ui">
          <span className="font-medium [overflow-wrap:anywhere]">{names}</span>
          <span className="text-meta text-ink-2 tabular-nums">{exactMoney(salary)} total</span>
        </div>
        <DialogClose asChild>
          <Button size="sm" aria-label={keepsPlayers ? `Add ${names}` : `Replace ${outgoing.join(", ")} with ${names}`}
            onClick={() => choose(players)}>{action}</Button>
        </DialogClose>
      </li>;
    })}
  </ul>;
}

export function SalaryMatches({ draft, check, onChoose }: {
  draft: TradeDraft;
  check: CheckState;
  onChoose: (side: number, players: string[]) => void;
}) {
  if (check.state !== "ok") return null;
  return [check.rows.team_a, check.rows.team_b].map(({ team, outgoing_needed, out }, side) => {
    const needed = outgoing_needed - out;
    if (!(needed > 0)) return null;
    const outgoing = draft.pkgs[side].players;
    const incoming = draft.pkgs[1 - side].players;
    return <div key={team} className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2 sm:px-6">
      <span className="text-ui text-ink-2">{team} needs to send out <strong className="font-medium text-ink tabular-nums">{exactMoney(needed)}</strong> more.</span>
      {incoming.length === 1 && <MatchDialog team={team} incoming={incoming[0]} outgoing={outgoing}
        season={draft.season} choose={players => onChoose(side, players)} />}
    </div>;
  });
}
