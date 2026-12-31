"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { formatMoneyCompact } from "@/lib/money";
import { pruneGroups } from "@/lib/move-groups";
import { Button } from "@/components/ds/Button";
import PinButton from "../PinButton";
import { boardScenarios, type BoardScenario } from "@/lib/board-scenarios";
import { Popover, PopoverContent, PopoverTrigger, PopoverTitle } from "@/components/ui/popover";
import { TextField } from "@/components/ds/TextField";
import { SyncStatus } from "@/components/ds/SyncStatus";
import { sendToAsk } from "@/lib/ask-handoff";
import ScenarioMoveList from "@/components/dime/ScenarioMoveList";
import { ScenarioMoveExport } from "@/components/dime/ScenarioMoveExport";
import { desktopApp } from "@/lib/desktop";
import { MintedLink } from "@/components/dime/MintedLink";
import {
  describeScenarioMove,
  type CapSheetResponse,
  type ScenarioMove,
  type ScenarioResponse,
} from "@/lib/capsheet-fixture";
import { RestrictionList } from "./cap-panels";
import type { CapScenarioView } from "./use-cap-scenario";
import { boundedViewContext, type ViewContext } from "@/lib/view-context";

function SigningForm({
  vm,
  nameInputRef,
  onClose,
}: {
  vm: CapScenarioView;
  nameInputRef: RefObject<HTMLInputElement | null>;
  onClose: () => void;
}) {
  return (
    <form
      id="cap-signing-composer"
      className="mt-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!vm.canAddSigning) return;
        vm.addSigning();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        onClose();
      }}
    >
      <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(9rem,12rem)_auto]">
        <label className="block">
          <span className="mb-1 block text-meta font-semibold text-ink-2">
            Player
          </span>
          <TextField
            ref={nameInputRef}
            value={vm.signingLabel}
            onChange={(e) => vm.setSigningLabel(e.target.value)}
            className="w-full"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-meta font-semibold text-ink-2">
            Salary ($M per year)
          </span>
          <TextField
            value={vm.signingAmount}
            onChange={(e) => vm.setSigningAmount(e.target.value)}
            inputMode="decimal"
            aria-invalid={vm.invalidAmount || undefined}
            aria-describedby={vm.invalidAmount ? "signing-amount-error" : undefined}
            className="w-full tabular-nums"
          />
        </label>
        <Button
          type="submit"
          size="sm"
          variant="accent"
          disabled={!vm.canAddSigning}
          className="justify-self-start whitespace-nowrap"
        >
          Add signing
        </Button>
      </div>
      {vm.invalidAmount && (
        <p id="signing-amount-error" className="mt-2 text-meta text-red" role="status">
          Enter a positive salary in millions, such as 4.25 for $4,250,000.
        </p>
      )}
    </form>
  );
}

function serializeScenario(
  vm: CapScenarioView,
  sheet: CapSheetResponse,
  team: string,
): string {
  const moves = vm.moves;
  const scenario = vm.scenario;
  const lines = moves.map((move) => {
    if (move.kind === "signing")
      return `- sign ${move.label} at ${formatMoneyCompact(move.amount)}/yr`;
    if (move.kind === "option_decision")
      return `- ${move.exercise ? "exercise" : "decline"} ${move.player}'s ${move.season} option`;
    if (move.kind === "waive")
      return `- waive ${move.player}${move.stretch ? " using the stretch provision" : ""}`;
    if (move.kind === "trade_out") return `- trade out ${move.player}`;
    return `- trade in ${move.player}`;
  });
  const evaluationSeason =
    scenario?.season ?? vm.scenarioSeason ?? "mixed seasons";
  return `Cap scenario for ${sheet?.team ?? team} (${evaluationSeason}):\n${lines.join("\n")}\nPost-scenario payroll: ${scenario ? formatMoneyCompact(scenario.pay_after) : "not evaluated"}. Analyze this scenario: what restrictions trigger, what is the apron exposure, and what are the basketball consequences?`;
}

function scenarioIssues(scenario: ScenarioResponse) {
  const issues = Array.isArray(scenario.issues) ? scenario.issues : [];
  return [...new Set([...scenario.roster_issues, ...issues].filter(issue => typeof issue === "string" && issue.trim()))];
}

export function scenarioContext(
  vm: CapScenarioView,
  sheet: CapSheetResponse,
  team: string,
): ViewContext {
  const scenario = vm.evaluating || vm.scenarioError ? null : vm.scenario;
  const evaluationSeason = scenario?.season ?? vm.scenarioSeason ?? "mixed seasons";
  // Cap evaluates one team. The imported result also checked the trade partner.
  const importedIssues = Object.values(pruneGroups(vm.moves, vm.groups)).flatMap(group => {
    const trade = group.partner ? `Trade with ${group.partner}` : "Trade";
    if (group.verdict === false) return [`${trade} was illegal when imported.`];
    if (group.verdict === null) return [`${trade} could not be verified when imported.`];
    return [];
  });
  return boundedViewContext({
    kind: "cap_scenario",
    summary: `${sheet?.team ?? team} cap scenario, ${evaluationSeason}, ${vm.moves.length} move${vm.moves.length === 1 ? "" : "s"}`,
    entities: {
      team: sheet?.team ?? team,
      season: evaluationSeason,
      moves: vm.moves,
      source: sheet?.meta?.source, as_of: sheet?.meta?.salary_date,
      ...(scenario ? {
        payroll_before: scenario.pay_before, payroll_after: scenario.pay_after,
        issues: [...importedIssues, ...scenario.errors, ...scenarioIssues(scenario)], hard_cap: scenario.hard_cap,
        move_labels: vm.moves.slice(0, 6).map(describeScenarioMove),
        includes_illegal_moves: scenario.includes_illegal_moves, includes_unvalidated_moves: scenario.includes_unvalidated_moves,
      } : {}),
    },
  });
}

function ScenarioMovesBlock({ vm, sheet }: { vm: CapScenarioView; sheet: CapSheetResponse }) {
  const { moves, scenario } = vm;
  const base = scenario && sheet.totals[scenario.season];
  const includesOptions = base && base.pending_option && base.committed + base.pending_option === scenario?.pay_before;
  return (
    <div className="mt-2 space-y-2">
      <ScenarioMoveList
        moves={moves}
        groups={vm.groups}
        labels={{
          describe: describeScenarioMove,
          waiverBasis: (move) =>
            move.kind === "waive"
              ? scenario?.steps.find(
                  (step) =>
                    step.kind === "waive" &&
                    step.player === move.player,
                )?.estimate_basis
              : undefined,
        }}
        onChange={vm.setMoves}
      />
      {vm.evaluating && <p role="status" className="text-meta text-ink-3">Evaluating…</p>}
      {vm.handoffNote && (
        <p className="text-meta leading-5 text-ink-3">
          {vm.handoffNote}
        </p>
      )}
      {vm.basisNote && (
        <p className="text-meta leading-5 text-ink-3">
          {vm.basisNote}
        </p>
      )}
      {vm.scenarioError && (
        <p role="alert" className="text-meta text-red">{vm.scenarioError}</p>
      )}
      {(scenario?.errors ?? []).map((err, i) => (
        <p key={i} className="text-meta text-red">
          {typeof err === "string"
            ? err
            : `Move ${err.move ?? i}: ${err.error ?? "Move unavailable"}`}
        </p>
      ))}
      {scenario && <div role="status" className="space-y-1 pt-1 text-meta leading-5 text-ink-2">
        <p className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
          {Number.isFinite(scenario.pay_before) && <span>Starting payroll {formatMoneyCompact(scenario.pay_before)}</span>}
          <span><span>Payroll after:</span>{" "}<strong className="font-semibold text-ink">{formatMoneyCompact(scenario.pay_after)}</strong></span>
        </p>
        {!!includesOptions && <p>Starting payroll includes {formatMoneyCompact(base.pending_option)} in team options.</p>}
        {scenario.includes_illegal_moves && <p className="font-medium text-red">Payroll includes illegal moves.</p>}
        {scenario.includes_unvalidated_moves && <p className="font-medium text-orange">Some moves could not be checked for legality.</p>}
        {scenarioIssues(scenario).map(issue => <p key={issue} className="max-w-prose wrap-anywhere">{issue}</p>)}
      </div>}
    </div>
  );
}

export function LoadBoardScenario({ vm, compact = false, disabled = false }: {
  vm: CapScenarioView;
  compact?: boolean;
  disabled?: boolean;
}) {
  const [choices, setChoices] = useState<BoardScenario[]>([]);
  return <Popover open={!!choices.length} onOpenChange={next => {
    if (!next) return setChoices([]);
    const saved = boardScenarios();
    if (saved.length <= 1) vm.loadFromBoard(saved[0]);
    else setChoices(saved);
  }}>
    <PopoverTrigger asChild>
      <Button size="sm" variant="quiet" disabled={disabled}
        className={compact ? "font-medium text-ink-2 hover:text-ink max-md:min-h-11 max-[360px]:px-2" : "rounded-full"}>
        {compact ? <span>Load <span className="sr-only sm:not-sr-only">saved </span>scenario</span> : "Load saved scenario"}
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" aria-label="Saved cap scenarios" className="w-80">
      <PopoverTitle>Load a copy from a board</PopoverTitle>
      <div className="max-h-72 overflow-auto">
        {choices.map(({ board, id, scenario }) => (
          <Button key={id} size="sm" variant="quiet" className="h-auto min-h-11 w-full justify-start whitespace-normal py-2 text-left"
            onClick={() => {
              vm.loadFromBoard(boardScenarios().find(choice => choice.id === id));
              setChoices([]);
            }}>
            <span className="min-w-0">
              <span className="block truncate font-medium text-ink">{board}</span>
              <span className="block wrap-anywhere text-meta text-ink-2">
                {scenario.team} · {scenario.season} · {describeScenarioMove(scenario.moves[0])}
                {scenario.moves.length > 1 && ` +${scenario.moves.length - 1} more`}
              </span>
            </span>
          </Button>
        ))}
      </div>
    </PopoverContent>
  </Popover>;
}

function ScenarioActions({
  vm,
  sheet,
  team,
}: {
  vm: CapScenarioView;
  sheet: CapSheetResponse;
  team: string;
}) {
  const { moves, share } = vm;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        variant="secondary"
        className="rounded-full"
        data-testid="send-to-ask"
        title="Stage this scenario as an editable question in your Ask chat"
        onClick={() =>
          sendToAsk({
            text: serializeScenario(vm, sheet, team),
            source: "cap scenario",
            context: scenarioContext(vm, sheet, team),
          })
        }
      >
        Send to Ask
      </Button>
      <PinButton artifact={vm.boardPin}>
        <Button size="sm" variant="quiet" className="rounded-full" disabled={!vm.scenario}>Save to board</Button>
      </PinButton>
      {desktopApp ? (
        <ScenarioMoveExport team={team} season={vm.scenario?.season ?? vm.scenarioSeason ?? "mixed"} moves={moves} groups={vm.groups} describe={describeScenarioMove} />
      ) : (share.phase !== "minted" ||
        JSON.stringify(moves) !== JSON.stringify(share.moves)) && (
        <Button
          size="sm"
          variant="quiet"
          className="rounded-full"
          onClick={vm.mintShare}
          disabled={share.phase === "minting" || !vm.scenario}
        >
          {share.phase === "minting"
            ? "Sharing…"
            : share.phase === "minted"
              ? "Update shared link"
              : "Share scenario"}
        </Button>
      )}
      <LoadBoardScenario vm={vm} />
      {vm.saveState && (
        <span role="status" className="min-w-0 w-full wrap-anywhere text-meta text-ink-2">
          {vm.saveState}
        </span>
      )}
      {share.phase === "minted" && (
        <MintedLink
          link={share.link}
          copied={share.copied}
          onCopy={vm.copyShareLink}
          note={
            <>
              Recipients see the capture you last shared.
              {JSON.stringify(moves) !== JSON.stringify(share.moves)
                ? " You have edits since the last share. Update the shared link to show the current moves."
                : " Editing here does not change what recipients see until you update the shared link."}
            </>
          }
        />
      )}
      {share.phase === "error" && (
        <p className="w-full text-meta leading-5 text-red">
          Could not share the scenario. Your moves are unchanged. Try again.
        </p>
      )}
    </div>
  );
}

export function ScenarioWorkspace({
  vm,
  sheet,
  team,
  signingOpen,
  onCloseSigning,
}: {
  vm: CapScenarioView;
  sheet: CapSheetResponse;
  team: string;
  signingOpen: boolean;
  onCloseSigning: () => void;
}) {
  const { moves } = vm;
  const restrictions = vm.scenario?.restrictions ?? [];
  const signingNameInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (signingOpen) signingNameInputRef.current?.focus();
  }, [signingOpen]);

  const failed = vm.draftSyncState === "save-failed";
  if (!signingOpen && moves.length === 0 && !failed) return null;
  return (
    <section
      aria-labelledby="cap-scenario-title"
      className="mt-4 border-t border-material-line-strong pt-3"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id="cap-scenario-title" className="text-meta font-semibold text-ink-2">
          Scenario
        </h2>
        {failed && <span role="alert" className="inline-flex flex-wrap items-center gap-2 text-meta text-red">
          {moves.length ? "Save failed" : "Couldn’t clear the saved scenario"}
          <Button variant="quiet" size="sm" onClick={() => void vm.retrySave()}>Retry save</Button>
        </span>}
        {moves.length > 0 && (
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
            {!failed && vm.draftSyncState !== "session-only" && (
              <SyncStatus state={vm.draftSyncState} />
            )}
            <span className="text-meta tabular-nums text-ink-3">
              {moves.length} move{moves.length === 1 ? "" : "s"}
            </span>
            <span className="text-meta text-ink-2">
              Evaluation season {vm.scenarioSeason ?? "mixed"}
            </span>
          </span>
        )}
      </div>
      {signingOpen && (
        <SigningForm
          vm={vm}
          nameInputRef={signingNameInputRef}
          onClose={onCloseSigning}
        />
      )}
      {moves.length > 0 && (
        <div className="mt-2">
          <ScenarioMovesBlock vm={vm} sheet={sheet} />
          <ScenarioActions vm={vm} sheet={sheet} team={team} />
          {restrictions.length > 0 && (
            <div className="mt-3 border-t border-material-line pt-3">
              <RestrictionList restrictions={restrictions} />
            </div>
          )}
        </div>
      )}
    </section>
  );
}
