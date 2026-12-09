"use client";

import { Plus } from "lucide-react";
import { moneyMillions } from "@/lib/money";
import { Button } from "@/components/ds/Button";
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
import { ApronStatePanel, RestrictionsPanel, type ApronState } from "./cap-panels";
import { DEFAULT_SCENARIO_SEASON, type CapScenarioView } from "./use-cap-scenario";

export function SigningForm({
  vm,
  bordered,
}: {
  vm: CapScenarioView;
  bordered: boolean;
}) {
  return (
    <form
      className={bordered ? "mt-4 border-t border-line pt-3" : "mt-2"}
      onSubmit={(e) => {
        e.preventDefault();
        vm.addSigning();
      }}
    >
      <div className="overflow-hidden rounded-[var(--radius-control)] border border-[color:var(--control-edge)] bg-surface transition-colors focus-within:border-ink-3 hover:border-ink-3">
        <label className="flex items-center gap-2 border-b border-line-soft px-3">
          <span className="w-11 shrink-0 text-meta text-ink-3">
            Player
          </span>
          <input
            value={vm.signingLabel}
            onChange={(e) => vm.setSigningLabel(e.target.value)}
            placeholder="Name"
            aria-label="Signing name"
            className="h-10 min-w-0 flex-1 bg-transparent text-ui text-ink placeholder:text-ink-3 focus:outline-none max-md:min-h-11 max-md:text-base"
          />
        </label>
        <label className="flex items-center gap-2 px-3">
          <span className="w-11 shrink-0 text-meta text-ink-3">
            Salary
          </span>
          <input
            value={vm.signingAmount}
            onChange={(e) => vm.setSigningAmount(e.target.value)}
            placeholder="0.0"
            aria-label="Signing amount in millions of dollars per year"
            inputMode="decimal"
            className="h-10 min-w-0 flex-1 bg-transparent text-right text-ui tabular-nums text-ink placeholder:text-ink-3 focus:outline-none max-md:min-h-11 max-md:text-base"
          />
          <span className="shrink-0 text-meta text-ink-3">
            $M/yr
          </span>
        </label>
        <Button
          type="submit"
          variant="quiet"
          aria-label="Add signing"
          disabled={!vm.canAddSigning}
          className="h-10 w-full justify-center gap-1.5 rounded-none border-t border-line-soft font-medium text-ink-2 hover:bg-inset hover:text-ink disabled:opacity-50 max-md:min-h-11"
        >
          <Plus aria-hidden="true" className="size-4" />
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
      return `- sign ${move.label} at ${moneyMillions(move.amount)}/yr`;
    if (move.kind === "option_decision")
      return `- ${move.exercise ? "exercise" : "decline"} ${move.player}'s ${move.season} option`;
    if (move.kind === "waive")
      return `- waive ${move.player}${move.stretch ? " using the stretch provision" : ""}`;
    if (move.kind === "trade_out") return `- trade out ${move.player}`;
    return `- trade in ${move.player}`;
  });
  const evaluationSeason =
    scenario?.season ?? vm.scenarioSeason ?? "mixed seasons";
  return `Cap scenario for ${sheet?.team ?? team} (${evaluationSeason}):\n${lines.join("\n")}\nPost-scenario payroll: ${scenario ? moneyMillions(scenario.pay_after) : "not evaluated"}. Analyze this scenario: what restrictions trigger, what is the apron exposure, and what are the basketball consequences?`;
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

export function ScenarioAside({
  vm,
  sheet,
  team,
  state,
  yearTotals,
  onAsk,
}: {
  vm: CapScenarioView;
  sheet: CapSheetResponse;
  team: string;
  state: ApronState | null | undefined;
  yearTotals: (season: string) => YearTotals | null;
  onAsk?: (text: string, context?: ViewContext) => void;
}) {
  const { moves, scenario, share } = vm;
  return (
    <aside className={`w-full shrink-0 space-y-3 lg:sticky lg:top-6 lg:self-start lg:w-[300px]`}>
      <section className="rounded-[var(--radius-card)] border border-line-soft bg-surface px-4 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-head text-body font-bold text-ink">Scenario</h2>
          <span className="flex items-center gap-3">
            {(moves.length > 0 || vm.draftSyncState !== "synced") && <SyncStatus state={vm.draftSyncState} />}
            {moves.length > 0 ? (
              <span className="text-meta tabular-nums text-ink-3">
                {moves.length} move{moves.length === 1 ? "" : "s"}
              </span>
            ) : (
              <span className="text-meta text-ink-3">No moves yet</span>
            )}
          </span>
        </div>
        {moves.length > 0 && (
          <p className="mt-1 text-meta text-ink-2">
            Evaluation season {vm.scenarioSeason ?? "mixed"}
          </p>
        )}
        {moves.length > 0 && (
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
                <span className="font-bold">{moneyMillions(scenario.pay_after)}</span>
              </p>
            )}
          </div>
        )}
        {moves.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 pt-2">
            {onAsk && (
              <Button
                size="sm"
                variant="quiet"
                className="rounded-full"
                onClick={() =>
                  onAsk(serializeScenario(vm, sheet, team), scenarioContext(vm, sheet, team))
                }
              >
                Ask about this scenario
              </Button>
            )}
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
        )}
        <SigningForm vm={vm} bordered={moves.length > 0} />
      </section>

      <ApronStatePanel
        sheet={sheet}
        totals={yearTotals(sheet.season)}
        state={state}
      />

      <RestrictionsPanel scenario={scenario} />
    </aside>
  );
}
