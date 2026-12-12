"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { Plus } from "lucide-react";
import { formatMoneyCompact } from "@/lib/money";
import { Button } from "@/components/ds/Button";
import { TextField } from "@/components/ds/TextField";
import { AskAction } from "../AskAction";
import { SyncStatus } from "@/components/ds/SyncStatus";
import ScenarioMoveList from "@/components/dime/ScenarioMoveList";
import { MintedLink } from "@/components/dime/MintedLink";
import {
  describeScenarioMove,
  type CapSheetResponse,
  type ScenarioMove,
} from "@/lib/capsheet-fixture";
import type { ViewContext } from "@/lib/view-context";
import type { YearTotals } from "./cap-payroll";
import { CapStatusPanel, PayrollTaxBySeason, type ApronState } from "./cap-panels";
import { CapProvenance } from "./cap-grid";
import { DEFAULT_SCENARIO_SEASON, type CapScenarioView } from "./use-cap-scenario";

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
      <div className="grid gap-2.5">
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
            Salary (millions of dollars per year)
          </span>
          <TextField
            value={vm.signingAmount}
            onChange={(e) => vm.setSigningAmount(e.target.value)}
            inputMode="decimal"
            className="w-full tabular-nums"
          />
        </label>
        <div className="flex justify-end pt-1">
          <Button
            type="submit"
            size="sm"
            variant={vm.canAddSigning ? "accent" : "secondary"}
            disabled={!vm.canAddSigning}
            className="justify-center whitespace-nowrap"
          >
            Add signing
          </Button>
        </div>
      </div>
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

function scenarioContext(
  vm: CapScenarioView,
  sheet: CapSheetResponse,
  team: string,
): ViewContext {
  const scenario = vm.scenario;
  const evaluationSeason =
    scenario?.season ?? vm.scenarioSeason ?? DEFAULT_SCENARIO_SEASON;
  return {
    kind: "cap_scenario",
    summary: `${sheet?.team ?? team} cap scenario · ${evaluationSeason} · ${vm.moves.length} move${vm.moves.length === 1 ? "" : "s"}`,
    entities: {
      team: sheet?.team ?? team,
      season: evaluationSeason,
      moves: vm.moves,
      ...(scenario ? { payroll_after: scenario.pay_after } : {}),
    },
  };
}

function ScenarioMovesBlock({ vm }: { vm: CapScenarioView }) {
  const { moves, scenario } = vm;
  return (
    <div className="mt-2 space-y-1.5">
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
      {vm.evaluating && (
        <p className="text-meta text-ink-3">Evaluating…</p>
      )}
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
        <p className="text-meta text-red">{vm.scenarioError}</p>
      )}
      {scenario && (
        <p className="pt-1.5 text-meta tabular-nums text-ink">
          <span className="text-ink-2">Payroll after:</span>{" "}
          <span className="font-bold">{formatMoneyCompact(scenario.pay_after)}</span>
        </p>
      )}
    </div>
  );
}

function ScenarioActions({
  vm,
  sheet,
  team,
  onAsk,
}: {
  vm: CapScenarioView;
  sheet: CapSheetResponse;
  team: string;
  onAsk?: (text: string, context?: ViewContext) => void;
}) {
  const { moves, share } = vm;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5 pt-2">
      <AskAction
        onAsk={onAsk}
        className="rounded-full"
        label="Ask Dime to break down the scenario"
        text={serializeScenario(vm, sheet, team)}
        context={scenarioContext(vm, sheet, team)}
      />
      <Button
        size="sm"
        variant="quiet"
        className="rounded-full"
        onClick={vm.saveToBoard}
      >
        Save to board
      </Button>
      {(share.phase !== "minted" ||
        JSON.stringify(moves) !== JSON.stringify(share.moves)) && (
        <Button
          size="sm"
          variant="quiet"
          className="rounded-full"
          onClick={vm.mintShare}
          disabled={share.phase === "minting"}
        >
          {share.phase === "minting"
            ? "Sharing…"
            : share.phase === "minted"
              ? "Update shared link"
              : "Share scenario"}
        </Button>
      )}
      <Button
        size="sm"
        variant="quiet"
        className="rounded-full"
        onClick={vm.loadFromBoard}
      >
        Load saved scenario
      </Button>
      {vm.saveState && (
        <span className="w-full text-meta text-ink-2">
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

export function ScenarioAside({
  vm,
  sheet,
  team,
  state,
  yearTotals,
  seasons,
  onAsk,
}: {
  vm: CapScenarioView;
  sheet: CapSheetResponse;
  team: string;
  state: ApronState | null | undefined;
  yearTotals: (season: string) => YearTotals | null;
  seasons: string[];
  onAsk?: (text: string, context?: ViewContext) => void;
}) {
  const { moves, scenario } = vm;
  const [signingOpen, setSigningOpen] = useState(false);
  const signingTriggerRef = useRef<HTMLButtonElement>(null);
  const signingNameInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (signingOpen) signingNameInputRef.current?.focus();
  }, [signingOpen]);

  function closeSigningComposer() {
    setSigningOpen(false);
    signingTriggerRef.current?.focus();
  }
  return (
    <aside className="flex w-full shrink-0 flex-col lg:w-[272px] lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
      <CapStatusPanel
        sheet={sheet}
        totals={yearTotals(sheet.season)}
        state={state}
        scenario={scenario}
      />

      <section
        aria-labelledby="cap-scenario-title"
        className="mt-4 border-t border-line-soft pt-3"
      >
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="cap-scenario-title" className="text-meta font-semibold text-ink-2">
            Scenario
          </h2>
          {moves.length > 0 && (
            <span className="flex items-center gap-3">
              {vm.draftSyncState !== "session-only" && (
                <SyncStatus state={vm.draftSyncState} />
              )}
              <span className="text-meta tabular-nums text-ink-3">
                {moves.length} move{moves.length === 1 ? "" : "s"}
              </span>
            </span>
          )}
        </div>
        {moves.length > 0 && (
          <p className="mt-1 text-meta text-ink-2">
            Evaluation season {vm.scenarioSeason ?? "mixed"}
          </p>
        )}
        {moves.length > 0 && <ScenarioMovesBlock vm={vm} />}
        {moves.length > 0 && (
          <ScenarioActions vm={vm} sheet={sheet} team={team} onAsk={onAsk} />
        )}
        {moves.length === 0 && (
          <p className="mt-2 text-meta leading-5 text-ink-3">
            No moves yet. Option decisions, waives, and trades start in the
            grid; signings start below. Each move re-evaluates payroll against
            the cap lines.
          </p>
        )}
        <Button
          ref={signingTriggerRef}
          size="sm"
          variant="secondary"
          className="mt-2 gap-1.5"
          aria-expanded={signingOpen}
          aria-controls={signingOpen ? "cap-signing-composer" : undefined}
          onClick={() => setSigningOpen((open) => !open)}
        >
          <Plus aria-hidden="true" className="size-3.5" />
          Sign a free agent
        </Button>
        {signingOpen && (
          <SigningForm
            vm={vm}
            nameInputRef={signingNameInputRef}
            onClose={closeSigningComposer}
          />
        )}
      </section>

      <section
        aria-labelledby="cap-payroll-tax-title"
        className="mt-4 border-t border-line-soft pt-3"
      >
        <h2
          id="cap-payroll-tax-title"
          className="text-meta font-semibold text-ink-2"
        >
          Payroll vs tax
        </h2>
        <div className="mt-1.5">
          <PayrollTaxBySeason
            sheet={sheet}
            seasons={seasons}
            yearTotals={yearTotals}
          />
        </div>
      </section>

      <CapProvenance
        sheet={sheet}
        seasons={seasons}
        yearTotals={yearTotals}
        className="mt-4 border-t border-line-soft pt-3 text-meta leading-4 text-ink-3"
      />
    </aside>
  );
}
