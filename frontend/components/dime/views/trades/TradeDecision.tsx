"use client";

import { useEffect, useRef, useState } from "react";
import { ColumnsIcon, XIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { TextField } from "@/components/ds/TextField";
import { useSaveEvidence } from "@/components/notebooks/SaveEvidence";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { comparisonProblem, decisionEvidence, decisionRows, tradeAlternative, type TradeAlternative, type TradeDraft } from "./trade-decision";
import { useTradeCheck } from "./trade-hooks";
import { updateTradeSession, writeTradeSession, type TradeSession } from "./trade-session";
import type { Assets, CheckState } from "./trade-types";

type Pair = [TradeAlternative, TradeAlternative];
const columns = ["Current roster", "Trade A", "Trade B"];

function DecisionValue({ value, inventory, limits }: { value: string; inventory: boolean; limits: boolean }) {
  const [summary, ...details] = value.split("\n");
  if (value === "—") return <span className="text-ink-3">—</span>;
  if (limits || (inventory && details.length)) {
    return <details>
      <summary className="w-fit font-medium text-ink-2 hover:text-ink any-pointer-coarse:py-3">{limits ? "Coverage notes" : summary}</summary>
      <div className="mt-2 whitespace-pre-line text-meta text-ink-2">{limits ? value : details.join("\n")}</div>
    </details>;
  }
  return <span className="whitespace-pre-line">{value}</span>;
}

function DecisionTable({ pair, notes, onNotes }: { pair: Pair; notes: [string, string]; onNotes: (notes: [string, string]) => void }) {
  return (
    <table className="block w-full text-ui md:table md:table-fixed">
      <caption className="sr-only">Current roster and proposed trades for {pair[0].team}</caption>
      <thead className="sr-only md:not-sr-only">
        <tr className="border-b border-line md:sticky md:top-0 md:z-10 md:bg-surface">
          <th scope="col" className="w-36 p-3 text-left font-medium text-ink-2">Measure</th>
          {columns.map(name => <th scope="col" key={name} className="p-3 text-left font-semibold">{name}</th>)}
        </tr>
      </thead>
      <tbody className="block md:table-row-group">
        <tr className="block border-b border-line py-2 md:table-row">
          <th scope="row" className="block px-3 py-1 text-left font-medium text-ink-2 md:table-cell md:py-3">Assumption</th>
          <td className="hidden p-3 md:table-cell">Keep the roster intact</td>
          {(["A", "B"] as const).map((slot, index) => (
            <td key={slot} className="block px-3 py-1 md:table-cell md:py-3">
              <label className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-2 md:block">
                <span className="text-meta text-ink-2 md:hidden">Trade {slot}</span>
                <TextField aria-label={`Trade ${slot} assumption`} value={notes[index]} maxLength={240}
                  onChange={event => onNotes(index === 0 ? [event.target.value, notes[1]] : [notes[0], event.target.value])} />
              </label>
            </td>
          ))}
        </tr>
        {decisionRows(...pair).map(row => (
          <tr key={row.label} className="block border-b border-line py-2 last:border-0 md:table-row">
            <th scope="row" className="block px-3 py-1 text-left align-top font-medium text-ink-2 md:table-cell md:py-3">{row.label}</th>
            {row.values.map((value, index) => (
              <td key={index} className="grid grid-cols-[6rem_minmax(0,1fr)] items-baseline gap-2 px-3 py-1 align-top md:table-cell md:py-3">
                <span className="text-meta text-ink-3 md:hidden" aria-hidden="true">{columns[index]}</span>
                <div className={`min-w-0 wrap-anywhere ${row.numeric ? "text-right font-medium tabular-nums" : ""}`}>
                  <DecisionValue value={value} inventory={index === 0} limits={row.label === "Limits"} />
                </div>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function TradeDecision({ draft, assets, check, onEdit, scope, session }: {
  scope: string | null;
  session: TradeSession | null;
  draft: TradeDraft;
  assets: Record<string, Assets | undefined>;
  check: CheckState;
  onEdit: (trade: TradeAlternative) => void;
}) {
  const save = useSaveEvidence();
  const trigger = useRef<HTMLButtonElement>(null);
  const pendingSave = useRef<ReturnType<typeof decisionEvidence> | null>(null);
  const [comparison, setComparison] = useState(session);
  const [remembered, setRemembered] = useState(Boolean(session));
  const [captured, setCaptured] = useState<TradeAlternative>();
  const [pair, setPair] = useState<Pair>();
  const [recheck] = useTradeCheck(captured ? undefined : comparison?.kept);
  const team = comparison?.team ?? draft.teams[0];
  const current = tradeAlternative(draft, check, assets[team], team);
  const kept = captured ?? (comparison && tradeAlternative(comparison.kept, recheck, assets[team], team));

  useEffect(() => {
    if (!comparison) {
      if (draft.pkgs.some(pkg => pkg.players.length || pkg.picks.length)) writeTradeSession(scope, null);
      return;
    }
    const next = updateTradeSession(comparison, draft);
    if (next !== comparison) setComparison(next);
    if (!next) setCaptured(undefined);
    setRemembered(writeTradeSession(scope, next));
  }, [scope, draft, comparison]);

  if (!comparison && !current) return null;
  const problem = kept && current ? comparisonProblem(kept, current) : null;
  const help = !comparison ? `Compare two trades with the current ${team} roster.`
    : !kept && recheck.state !== "idle" && recheck.state !== "loading" ? "The kept trade could not be checked. Reload or reset the comparison."
    : !kept ? "Checking the kept trade…"
    : check.state === "loading" ? "Checking the new trade…"
    : !current ? "Finish a trade check to compare."
    : problem ?? `Review the revised package as trade ${comparison.slot === "A" ? "B" : "A"}.`;

  function edit(trades: Pair, index: 0 | 1) {
    if (!comparison) return;
    const other = trades[index === 0 ? 1 : 0];
    setCaptured(other);
    setComparison({ ...comparison, slot: index === 0 ? "B" : "A", kept: other.draft, current: trades[index].draft });
    setPair(undefined);
    onEdit(trades[index]);
  }

  function reset() {
    setCaptured(undefined);
    setComparison(null);
    writeTradeSession(scope, null);
  }

  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2 sm:px-4 lg:px-6">
      <p role="status" className="min-w-0 text-meta text-ink-2">
        {comparison && <strong className="mr-2 font-medium text-ink">{team} · Trade {comparison.slot} kept {remembered ? "in this tab" : "until you leave"}</strong>}{help}
      </p>
      {!comparison && current ? (
        <Button size="sm" onClick={() => {
          setCaptured(current);
          setComparison({ team, slot: "A", kept: draft, current: draft, notes: ["", ""] });
        }}>
          <ColumnsIcon size={20} aria-hidden="true" />Keep as trade A
        </Button>
      ) : comparison && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="quiet" onClick={reset}>Reset comparison</Button>
          <Dialog open={Boolean(pair)} onOpenChange={open => {
            if (!open) setPair(undefined);
            else if (current && kept && !problem) setPair(comparison.slot === "A" ? [kept, current] : [current, kept]);
          }}>
            <DialogTrigger asChild>
              <Button ref={trigger} size="sm" disabled={!kept || !current || Boolean(problem)}><ColumnsIcon size={20} aria-hidden="true" />Compare trades</Button>
            </DialogTrigger>
            {pair && (
              <DialogContent className="flex max-w-5xl! flex-col overflow-hidden!" onCloseAutoFocus={event => {
                const evidence = pendingSave.current;
                if (!evidence) return;
                event.preventDefault();
                pendingSave.current = null;
                trigger.current?.focus();
                save?.(evidence);
              }}>
                <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line p-4">
                  <div>
                    <DialogTitle className="font-head text-xl font-medium tracking-tight">{team} trade comparison</DialogTitle>
                    <DialogDescription className="mt-1 text-meta text-ink-2">{draft.season} · USD · Estimated checks</DialogDescription>
                  </div>
                  <DialogClose asChild><Button variant="quiet" size="icon" aria-label="Close comparison"><XIcon size={20} aria-hidden="true" /></Button></DialogClose>
                </div>
                <div className="min-h-0 overflow-y-auto overscroll-y-contain" role="region" aria-label="Trade comparison" tabIndex={0}>
                  <DecisionTable pair={pair} notes={comparison.notes} onNotes={notes => setComparison({ ...comparison, notes })} />
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line p-3">
                  {([0, 1] as const).map(index => (
                    <Button key={index} size="sm" variant="quiet" className="max-sm:px-2" onClick={() => edit(pair, index)}>
                      <span>Edit <span className="max-sm:hidden">trade </span>{index ? "B" : "A"}</span>
                    </Button>
                  ))}
                  {save && <Button size="sm" variant="primary" className="ml-auto max-sm:px-2" onClick={() => {
                    pendingSave.current = decisionEvidence(...pair, comparison.notes);
                    setPair(undefined);
                  }}>Save to notebook</Button>}
                </div>
              </DialogContent>
            )}
          </Dialog>
        </div>
      )}
    </div>
  );
}
