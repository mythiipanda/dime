"use client";

import { useEffect, useRef, type RefObject } from "react";
import { formatMoneyCompact } from "@/lib/money";
import { Button } from "@/components/ds/Button";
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

export function scenarioContext(
  vm: CapScenarioView,
  sheet: CapSheetResponse,
  team: string,
): ViewContext {
  const scenario = vm.evaluating || vm.scenarioError ? null : vm.scenario;
  const evaluationSeason = scenario?.season ?? vm.scenarioSeason ?? "mixed seasons";
  return boundedViewContext({
    kind: "cap_scenario",
    summary: `${sheet?.team ?? team} cap scenario, ${evaluationSeason}, ${vm.moves.length} move${vm.moves.length === 1 ? "" : "s"}`,
    entities: {
      team: sheet?.team ?? team,
      season: evaluationSeason,
      moves: vm.moves,
      source: sheet?.meta?.source, as_of: sheet?.meta?.salary_date,
      ...(scenario ? {
        payroll_after: scenario.pay_after, issues: scenario.errors, hard_cap: scenario.hard_cap,
        move_labels: vm.moves.slice(0, 6).map(describeScenarioMove),
        includes_illegal_moves: scenario.includes_illegal_moves, includes_unvalidated_moves: scenario.includes_unvalidated_moves,
      } : {}),
    },
  });
}

function ScenarioMovesBlock({ vm }: { vm: CapScenarioView }) {
  const { moves, scenario } = vm;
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
      {(scenario?.errors ?? []).map((err, i) => (
        <p key={i} className="text-meta text-red">
          {typeof err === "string"
            ? err
            : `Move ${err.move ?? i}: ${err.error ?? "Move unavailable"}`}
        </p>
      ))}
      {scenario && (
        <p className="pt-1 text-meta tabular-nums text-ink">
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
      <Button
        size="sm"
        variant="quiet"
        className="rounded-full"
        onClick={vm.saveToBoard}
      >
        Save to board
      </Button>
      {desktopApp ? (
        <ScenarioMoveExport team={team} season={vm.scenario?.season ?? vm.scenarioSeason ?? "mixed"} moves={moves} groups={vm.groups} describe={describeScenarioMove} />
      ) : (share.phase !== "minted" ||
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

  if (!signingOpen && moves.length === 0) return null;
  return (
    <section
      aria-labelledby="cap-scenario-title"
      className="mt-4 border-t border-material-line-strong pt-3"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id="cap-scenario-title" className="text-meta font-semibold text-ink-2">
          Scenario
        </h2>
        {moves.length > 0 && (
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
            {vm.draftSyncState !== "session-only" && (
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
          <ScenarioMovesBlock vm={vm} />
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
