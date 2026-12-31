"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import { toast } from "sonner";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import { boardsArePersistent, listBoards, pinArtifact, saveBoard } from "@/lib/boards";
import { consumeCapHandoff } from "@/lib/cap-handoff";
import { dollarsFromMillions } from "@/lib/cap-amount";
import {
  syncCapDraft,
  capDraftObjectFor,
  loadLastCapDraft,
  shareCapDraft,
  fetchWarehouseBasis,
} from "@/lib/cap-draft";
import { pruneGroups, type MoveGroupsMap } from "@/lib/move-groups";
import { copyToClipboard } from "@/components/dime/MintedLink";
import {
  capScenarioFixture,
  type CapSheetResponse,
  type ScenarioMove,
  type ScenarioResponse,
} from "@/lib/capsheet-fixture";
import type { SyncStatusState } from "@/components/ds/SyncStatus";
import type { CapScenarioSeed } from "@/lib/workbench-navigation";

export const LAST_CAP_TEAM_KEY = "dime_cap_last_team";

const DEFAULT_SCENARIO_SEASON = "2026-27";

type ShareState =
  | { phase: "idle" }
  | { phase: "minting" }
  | { phase: "minted"; link: string; copied: boolean; moves: ScenarioMove[] }
  | { phase: "error" };

function scenarioSeasonForMoves(
  moves: ScenarioMove[],
  fallbackSeason = DEFAULT_SCENARIO_SEASON,
): string | null {
  const optionMoves = moves.filter((move) => move.kind === "option_decision");
  if (optionMoves.length === 0 || optionMoves.length !== moves.length)
    return fallbackSeason;
  const seasons = new Set(
    optionMoves.map((move) => move.season || DEFAULT_SCENARIO_SEASON),
  );
  return seasons.size === 1 ? Array.from(seasons)[0] : null;
}

function validScenarioResponse(value: unknown): value is ScenarioResponse {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<ScenarioResponse>;
  return candidate.ok === true
    && typeof candidate.season === "string"
    && Array.isArray(candidate.steps)
    && typeof candidate.pay_after === "number"
    && Number.isFinite(candidate.pay_after)
    && !!candidate.state && typeof candidate.state === "object" && !Array.isArray(candidate.state)
    && Array.isArray(candidate.restrictions)
    && Array.isArray(candidate.roster_issues)
    && Array.isArray(candidate.errors);
}

function useScenarioEvaluation({
  moves,
  team,
  fixture,
  scenarioSeason,
}: {
  moves: ScenarioMove[];
  team: string;
  fixture: boolean;
  scenarioSeason: string | null;
}) {
  const [result, setResult] = useState<{ moves: ScenarioMove[]; team: string; scenario: ScenarioResponse } | null>(null);
  const [scenarioError, setScenarioError] = useState<string | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  useEffect(() => {
    if (moves.length === 0) {
      setResult(null);
      setScenarioError(null);
      setEvaluating(false);
      return;
    }
    if (scenarioSeason === null) {
      setResult(null);
      setScenarioError(
        "Option decisions span multiple seasons. Evaluate one season at a time.",
      );
      setEvaluating(false);
      return;
    }
    let cancelled = false;
    setEvaluating(true);
    setScenarioError(null);
    if (fixture) {
      setResult({ moves, team, scenario: { ...capScenarioFixture, season: scenarioSeason } });
      setEvaluating(false);
      return;
    }
    const controller = new AbortController();
    fetch(`${BACKEND}${apiPath("/cap/scenario")}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ team, season: scenarioSeason, moves }),
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok)
          throw new Error(
            body?.error || `Could not evaluate the scenario (${response.status})`,
          );
        return body as ScenarioResponse;
      })
      .then((value) => {
        if (cancelled) return;
        if (!validScenarioResponse(value) || value.season !== scenarioSeason) {
          setResult(null);
          setScenarioError("The scenario service returned an unexpected result.");
        } else {
          setResult({ moves, team, scenario: value });
          setScenarioError(null);
        }
        setEvaluating(false);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setResult(null);
        setScenarioError(
          err instanceof Error ? err.message : "Could not evaluate the scenario.",
        );
        setEvaluating(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [moves, team, fixture, scenarioSeason]);
  const scenario = result?.moves === moves && result.team === team && result.scenario.season === scenarioSeason ? result.scenario : null;
  return { scenario, scenarioError, evaluating };
}

function useScenarioShare({
  scope,
  preserve,
  team,
  scenarioSeason,
  moves,
  groups,
}: {
  scope: string | null;
  preserve?: string | null;
  team: string;
  scenarioSeason: string | null;
  moves: ScenarioMove[];
  groups: MoveGroupsMap;
}) {
  const [share, setShare] = useState<ShareState>({ phase: "idle" });
  const empty = moves.length === 0;
  useEffect(() => {
    setShare({ phase: "idle" });
  }, [team, scenarioSeason, preserve, empty]);

  function mintShare() {
    if (scope === null || !scenarioSeason || empty || share.phase === "minting") return;
    const attempt = { phase: "minting" } as const;
    setShare(attempt);
    shareCapDraft(
      team,
      scenarioSeason,
      moves,
      pruneGroups(moves, groups),
      { scope, preserve },
    )
      .then((shared) => {
        if (!shared) throw new Error("share failed");
        setShare(current => current === attempt ? { phase: "minted", link: shared.link, copied: false, moves } : current);
      })
      .catch(() => setShare(current => current === attempt ? { phase: "error" } : current));
  }

  function copyShareLink(link: string) {
    copyToClipboard(link, () =>
      setShare((current) =>
        current.phase === "minted" ? { ...current, copied: true } : current,
      ),
    );
  }

  return { share, mintShare, copyShareLink };
}

function useBoardScenario({
  team,
  sheet,
  scenario,
  scenarioSeason,
  moves,
  groups,
  openPlan,
}: {
  team: string;
  sheet: CapSheetResponse | null;
  scenario: ScenarioResponse | null;
  scenarioSeason: string | null;
  moves: ScenarioMove[];
  groups: MoveGroupsMap;
  openPlan: (team: string, season: string, moves: ScenarioMove[], groups?: MoveGroupsMap) => void;
}) {
  const [saved, setSaved] = useState<{ moves: ScenarioMove[]; message: string } | null>(null);
  const saveState = saved?.moves === moves ? saved.message : null;

  function saveToBoard() {
    const boards = listBoards();
    const board = boards[0];
    if (!board) {
      setSaved({ moves, message: "No board exists yet. Create a board first." });
      return;
    }
    const artifact = {
      kind: "cap_scenario",
      title: `${sheet?.team ?? team} cap scenario, ${moves.length} move${moves.length === 1 ? "" : "s"}`,
      team: sheet?.team ?? team,
      season:
        scenario?.season ??
        scenarioSeason ??
        sheet?.season ??
        DEFAULT_SCENARIO_SEASON,
      moves,
      groups: pruneGroups(moves, groups),
      pay_after: scenario?.pay_after ?? null,
      pinned_from: "cap_sheet_view",
    };
    const next = pinArtifact(board, artifact as never);
    if (next === board) {
      setSaved({ moves, message: `"${board.title}" is full. Remove a pin before saving this scenario.` });
      return;
    }
    saveBoard(next);
    const message = boardsArePersistent()
      ? `Saved to "${board.title}" on this device.`
      : "Local storage is unavailable. The pin will last only until you reload.";
    setSaved({ moves, message });
  }

  function loadFromBoard() {
    const boards = listBoards();
    for (const board of boards) {
      const pin = (board.pins ?? [])
        .filter(
          (p) => (p.artifact as { kind?: string }).kind === "cap_scenario",
        )
        .pop();
      if (pin) {
        const artifact = pin.artifact as {
          team?: string;
          season?: string;
          moves?: ScenarioMove[];
          groups?: MoveGroupsMap;
        };
        if (artifact.team && Array.isArray(artifact.moves)) {
          openPlan(artifact.team, artifact.season ?? DEFAULT_SCENARIO_SEASON, artifact.moves, artifact.groups);
          setSaved({ moves: artifact.moves, message: `Loaded scenario from "${board.title}"` });
          return;
        }
      }
    }
    setSaved({ moves, message: "No saved cap scenario found on any board" });
  }

  return { saveState, saveToBoard, loadFromBoard };
}

function useTeamEcho(team: string, scope: string | null) {
  useEffect(() => {
    try {
      if (scope !== null) window.localStorage.setItem(LAST_CAP_TEAM_KEY + scope, team);
    } catch {}
  }, [team, scope]);

  useEffect(() => {
    if (scope === null) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("team") === team) return;
    url.searchParams.set("team", team);
    window.history.replaceState(window.history.state, "", url);
  }, [team, scope]);
}

function useSigningForm(
  setMoves: (next: SetStateAction<ScenarioMove[]>) => void,
) {
  const [signingAmount, setSigningAmount] = useState("");
  const [signingLabel, setSigningLabel] = useState("");
  const amount = dollarsFromMillions(signingAmount);
  const canAddSigning = signingLabel.trim().length > 0 && amount !== null;

  function addSigning() {
    if (!canAddSigning) return;
    setMoves((current) => [
      ...current,
      { kind: "signing", label: signingLabel.trim(), amount },
    ]);
    setSigningAmount("");
    setSigningLabel("");
  }

  return {
    signingAmount,
    invalidAmount: signingAmount.trim().length > 0 && amount === null,
    setSigningAmount,
    signingLabel,
    setSigningLabel,
    canAddSigning,
    addSigning,
  };
}

export function useCapScenario({
  scope,
  team,
  setTeam,
  sheet,
  seed,
  fixture,
}: {
  scope: string | null;
  team: string;
  setTeam: (next: string) => void;
  sheet: CapSheetResponse | null;
  seed: CapScenarioSeed | null | undefined;
  fixture: boolean;
}) {
  const [handoffNote, setHandoffNote] = useState<string | null>(null);
  const [basisNote, setBasisNote] = useState("");
  const movesVersion = useRef(0);
  const [{ moves, edited, preserve }, setDraft] = useState<{ moves: ScenarioMove[]; edited: boolean; preserve?: string | null }>({ moves: [], edited: false });
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [draftSyncState, setDraftSyncState] = useState<SyncStatusState>("synced");
  const setMoves = useCallback((next: SetStateAction<ScenarioMove[]>) => {
    movesVersion.current += 1;
    setDraft(current => ({ ...current, moves: typeof next === "function" ? next(current.moves) : next, edited: true }));
  }, []);
  const [groups, setGroups] = useState<MoveGroupsMap>({});
  const [draftSeason, setDraftSeason] = useState(DEFAULT_SCENARIO_SEASON);
  const scenarioSeason = useMemo(
    () => scenarioSeasonForMoves(moves, draftSeason),
    [moves, draftSeason],
  );

  const imported = useRef(false);
  const openPlan = useCallback((nextTeam: string, season: string, next: ScenarioMove[], groups: MoveGroupsMap = {}, note: string | null = null, forked = false) => {
    imported.current = true;
    movesVersion.current += 1;
    setTeam(nextTeam);
    setDraftSeason(season);
    setGroups(groups);
    setBasisNote("");
    setHandoffNote(note);
    // Imports create a separate working copy. A fork already has its own object.
    const preserve = forked ? null : capDraftObjectFor(nextTeam, scenarioSeasonForMoves(next, season) ?? season);
    setDraft({ moves: next, edited: true, preserve });
  }, [setTeam]);

  useEffect(() => {
    if (scope === null) return;
    const handoff = consumeCapHandoff();
    if (handoff) {
      const forked = handoff.source === "forked share";
      const note = forked ? "Opened a copy of a shared scenario."
        : handoff.source ? `Imported from Trades (${handoff.source}). Edits here do not change the trade.` : null;
      openPlan(handoff.team, handoff.season, handoff.moves, handoff.groups, note, forked);
    } else if (seed?.team) {
      openPlan(seed.team, seed.season, seed.moves as ScenarioMove[], {}, "Opened from a chat artifact. Edits here do not change the artifact.");
    }
  }, [scope, seed, openPlan]);

  useTeamEcho(team, scope);

  useEffect(() => {
    if (scope === null || imported.current || moves.length) return;
    let active = true;
    const versionAtStart = movesVersion.current;
    void loadLastCapDraft(team, DEFAULT_SCENARIO_SEASON, scope).then(restored => {
      if (!active || !restored || versionAtStart !== movesVersion.current) return;
      if ("unavailable" in restored) {
        setDraft({ moves: [], edited: false, preserve: restored.unavailable });
        return;
      }
      setDraftSeason(restored.season);
      setGroups(restored.groups ?? {});
      setDraft({ moves: restored.moves, edited: false });
      const revision = restored.basis?.warehouse_revision;
      if (revision) void fetchWarehouseBasis().then(current => {
        if (active && current && current !== revision && versionAtStart === movesVersion.current) {
          setBasisNote("Salary data has changed since this scenario was evaluated. The figures shown are current.");
        }
      });
    });
    return () => { active = false; };
  }, [scope, team, restoreAttempt]);

  useEffect(() => {
    if (!edited) return;
    if (scope === null || scenarioSeason === null) {
      setDraftSyncState("session-only");
      return;
    }
    if (moves.length) setDraftSeason(scenarioSeason);
    let active = true;
    setDraftSyncState("syncing");
    void syncCapDraft(team, scenarioSeason, moves, pruneGroups(moves, groups), { scope, preserve }).then(ok => {
      if (!active) return;
      setDraftSyncState(ok ? "synced" : "save-failed");
      if (!ok) {
        toast.error("Scenario changes aren't saving", {
          id: `cap-sync-${team}:${scenarioSeason}`,
          description: "Dime could not save the working scenario. It will retry as you keep editing.",
        });
      } else if (!moves.length && scenarioSeason !== DEFAULT_SCENARIO_SEASON) {
        imported.current = false;
        // After clearing a future option, reopen the current draft without editing it.
        setDraft({ moves: [], edited: false });
        setDraftSeason(DEFAULT_SCENARIO_SEASON);
        setRestoreAttempt(attempt => attempt + 1);
      }
    });
    return () => { active = false; };
  }, [scope, team, scenarioSeason, moves, groups, edited, preserve]);

  const { scenario, scenarioError, evaluating } = useScenarioEvaluation({
    moves,
    team,
    fixture,
    scenarioSeason,
  });

  const { share, mintShare, copyShareLink } = useScenarioShare({
    scope,
    preserve,
    team,
    scenarioSeason,
    moves,
    groups,
  });

  const { saveState, saveToBoard, loadFromBoard } = useBoardScenario({
    team,
    sheet,
    scenario,
    scenarioSeason,
    moves,
    groups,
    openPlan,
  });

  const signing = useSigningForm(setMoves);

  function selectTeam(next: string) {
    if (next === team) return;
    imported.current = false;
    movesVersion.current += 1;
    setTeam(next);
    setDraftSeason(DEFAULT_SCENARIO_SEASON);
    setDraft({ moves: [], edited: false });
    setGroups({});
    setBasisNote("");
    setHandoffNote(null);
    setDraftSyncState("synced");
    signing.setSigningAmount("");
    signing.setSigningLabel("");
  }

  return {
    moves,
    groups,
    setMoves,
    scenario,
    scenarioError,
    evaluating,
    handoffNote,
    basisNote,
    restoreFailed: !!preserve && !edited,
    retryRestore: () => setRestoreAttempt(attempt => attempt + 1),
    draftSyncState,
    scenarioSeason,
    saveState,
    share,
    mintShare,
    copyShareLink,
    saveToBoard,
    loadFromBoard,
    ...signing,
    selectTeam,
  };
}

export type CapScenarioView = ReturnType<typeof useCapScenario>;
