"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import { toast } from "sonner";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import { listBoards, pinArtifact, saveBoard } from "@/lib/boards";
import { consumeCapHandoff } from "@/lib/cap-handoff";
import {
  syncCapDraft,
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

const LAST_CAP_TEAM_KEY = "dime_cap_last_team";

export const DEFAULT_SCENARIO_SEASON = "2026-27";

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

function useSeedImport({
  seed,
  setTeam,
  setDraftSeason,
  setMoves,
  setGroups,
  setHandoffNote,
}: {
  seed: CapScenarioSeed | null | undefined;
  setTeam: (next: string) => void;
  setDraftSeason: (next: string) => void;
  setMoves: (next: SetStateAction<ScenarioMove[]>) => void;
  setGroups: (next: MoveGroupsMap) => void;
  setHandoffNote: (next: string | null) => void;
}) {
  const seedImportBlocksRestore = useRef(Boolean(seed?.team));
  useEffect(() => {
    if (!seed?.team) return;
    seedImportBlocksRestore.current = true;
    setTeam(seed.team);
    setDraftSeason(seed.season);
    setMoves(seed.moves as ScenarioMove[]);
    setGroups({});
    setHandoffNote(
      "Opened from a chat artifact. Edits here do not change the artifact.",
    );
  }, [seed]);
  return seedImportBlocksRestore;
}

function useHandoffImport({
  setTeam,
  setDraftSeason,
  setMoves,
  setGroups,
  setHandoffNote,
}: {
  setTeam: (next: string) => void;
  setDraftSeason: (next: string) => void;
  setMoves: (next: SetStateAction<ScenarioMove[]>) => void;
  setGroups: (next: MoveGroupsMap) => void;
  setHandoffNote: (next: string | null) => void;
}) {
  const handoffConsumed = useRef(false);
  useEffect(() => {
    const handoff = consumeCapHandoff();
    if (!handoff) return;
    handoffConsumed.current = true;
    setTeam(handoff.team);
    setDraftSeason(handoff.season);
    setMoves(handoff.moves);
    if (handoff.groups) setGroups(handoff.groups);
    setHandoffNote(
      handoff.source
        ? `Imported from the trade machine (${handoff.source}). Edits here do not change the trade.`
        : null,
    );
  }, []);
  return handoffConsumed;
}

function useDraftRestore({
  draftKey,
  team,
  scenarioSeason,
  handoffConsumed,
  seedImportBlocksRestore,
  movesVersion,
  movesRef,
  setMoves,
  setGroups,
  setDraftSeason,
  setBasisNote,
}: {
  draftKey: string;
  team: string;
  scenarioSeason: string | null;
  handoffConsumed: { current: boolean };
  seedImportBlocksRestore: { current: boolean };
  movesVersion: { current: number };
  movesRef: { current: ScenarioMove[] };
  setMoves: (next: SetStateAction<ScenarioMove[]>) => void;
  setGroups: (next: MoveGroupsMap) => void;
  setDraftSeason: (next: string) => void;
  setBasisNote: (next: string) => void;
}) {
  const settledDrafts = useRef<Set<string>>(new Set());
  const [draftSettled, setDraftSettled] = useState(0);
  useEffect(() => {
    if (settledDrafts.current.has(draftKey)) return;
    if (handoffConsumed.current || seedImportBlocksRestore.current || movesRef.current.length > 0) {
      settledDrafts.current.add(draftKey);
      setDraftSettled((count) => count + 1);
      return;
    }
    let active = true;
    const requestedSeason = scenarioSeason ?? DEFAULT_SCENARIO_SEASON;
    const versionAtStart = movesVersion.current;
    loadLastCapDraft(team, requestedSeason).then((restored) => {
      if (!active) return;
      const unchanged = versionAtStart === movesVersion.current;
      const settledSeason = restored && unchanged ? restored.season : requestedSeason;
      settledDrafts.current.add(`${team}:${settledSeason}`);
      setDraftSettled((count) => count + 1);
      if (!restored || !unchanged) return;
      setDraftSeason(restored.season);
      if (restored.groups) setGroups(restored.groups);
      if (restored.basis?.warehouse_revision) {
        void fetchWarehouseBasis().then((current) => {
          if (current && current !== restored.basis?.warehouse_revision)
            setBasisNote(
              `Salary data has been updated since this scenario was last evaluated. The figures shown are current.`,
            );
        });
      }
      setMoves((current) =>
        current.length === 0 ? restored.moves : current,
      );
    });
    return () => {
      active = false;
    };
  }, [draftKey, team, scenarioSeason]);
  return { settledDrafts, draftSettled };
}

function useDraftSync({
  draftKey,
  draftSettled,
  team,
  scenarioSeason,
  moves,
  groups,
  movesRef,
  settledDrafts,
  setDraftSeason,
}: {
  draftKey: string;
  draftSettled: number;
  team: string;
  scenarioSeason: string | null;
  moves: ScenarioMove[];
  groups: MoveGroupsMap;
  movesRef: { current: ScenarioMove[] };
  settledDrafts: { current: Set<string> };
  setDraftSeason: (next: string) => void;
}) {
  const [draftSyncState, setDraftSyncState] = useState<SyncStatusState>("synced");
  const syncSeq = useRef(0);
  useEffect(() => {
    if (!settledDrafts.current.has(draftKey)) return;
    const currentSeason = scenarioSeason ?? DEFAULT_SCENARIO_SEASON;
    setDraftSyncState("session-only");
    const timer = setTimeout(() => {
      const seq = ++syncSeq.current;
      setDraftSyncState("syncing");
      void syncCapDraft(
        team,
        currentSeason,
        moves,
        pruneGroups(moves, groups),
      ).then((ok) => {
        if (syncSeq.current === seq) setDraftSyncState(ok ? "synced" : "save-failed");
        if (
          ok &&
          moves.length === 0 &&
          movesRef.current.length === 0 &&
          currentSeason !== DEFAULT_SCENARIO_SEASON
        ) {
          settledDrafts.current.delete(`${team}:${DEFAULT_SCENARIO_SEASON}`);
          setDraftSeason(DEFAULT_SCENARIO_SEASON);
        }
        if (!ok) {
          toast.error("Scenario changes aren't saving", {
            id: `cap-sync-${draftKey}`,
            description:
              "Dime could not save the working scenario. It will retry as you keep editing.",
          });
        }
      });
    }, 800);
    return () => clearTimeout(timer);
  }, [draftKey, draftSettled, team, scenarioSeason, moves, groups]);
  return draftSyncState;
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
  const [scenario, setScenario] = useState<ScenarioResponse | null>(null);
  const [scenarioError, setScenarioError] = useState<string | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  useEffect(() => {
    if (moves.length === 0) {
      setScenario(null);
      setScenarioError(null);
      return;
    }
    if (scenarioSeason === null) {
      setScenario(null);
      setScenarioError(
        "Option decisions span multiple seasons. Evaluate one season at a time.",
      );
      setEvaluating(false);
      return;
    }
    let cancelled = false;
    setEvaluating(true);
    if (fixture) {
      setScenario({ ...capScenarioFixture, season: scenarioSeason });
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
        if (!validScenarioResponse(value)) {
          setScenario(null);
          setScenarioError("The scenario service returned an unexpected result.");
        } else {
          setScenario(value);
          setScenarioError(null);
        }
        setEvaluating(false);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setScenario(null);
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
  return { scenario, scenarioError, evaluating };
}

function useScenarioShare({
  team,
  scenarioSeason,
  moves,
  groups,
}: {
  team: string;
  scenarioSeason: string | null;
  moves: ScenarioMove[];
  groups: MoveGroupsMap;
}) {
  const [share, setShare] = useState<ShareState>({ phase: "idle" });

  function mintShare() {
    if (moves.length === 0 || share.phase === "minting") return;
    setShare({ phase: "minting" });
    shareCapDraft(
      team,
      scenarioSeason ?? DEFAULT_SCENARIO_SEASON,
      moves,
      groups,
    )
      .then((shared) => {
        if (!shared) throw new Error("share failed");
        setShare({ phase: "minted", link: shared.link, copied: false, moves });
      })
      .catch(() => setShare({ phase: "error" }));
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
  setTeam,
  setMoves,
  setDraftSeason,
}: {
  team: string;
  sheet: CapSheetResponse | null;
  scenario: ScenarioResponse | null;
  scenarioSeason: string | null;
  moves: ScenarioMove[];
  setTeam: (next: string) => void;
  setMoves: (next: SetStateAction<ScenarioMove[]>) => void;
  setDraftSeason: (next: string) => void;
}) {
  const [saveState, setSaveState] = useState<string | null>(null);

  function saveToBoard() {
    const boards = listBoards();
    const board = boards[0];
    if (!board) {
      setSaveState("No board exists yet. Create a board first.");
      return;
    }
    const artifact = {
      kind: "cap_scenario",
      title: `${sheet?.team ?? team} cap scenario · ${moves.length} move${moves.length === 1 ? "" : "s"}`,
      team: sheet?.team ?? team,
      season:
        scenario?.season ??
        scenarioSeason ??
        sheet?.season ??
        DEFAULT_SCENARIO_SEASON,
      moves,
      pay_after: scenario?.pay_after ?? null,
      pinned_from: "cap_sheet_view",
    };
    const next = pinArtifact(board, artifact as never);
    saveBoard(next);
    setSaveState(`Saved to "${board.title}"`);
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
        };
        if (artifact.team && Array.isArray(artifact.moves)) {
          setTeam(artifact.team);
          if (typeof artifact.season === "string") setDraftSeason(artifact.season);
          setMoves(artifact.moves);
          setSaveState(`Loaded scenario from "${board.title}"`);
          return;
        }
      }
    }
    setSaveState("No saved cap scenario found on any board");
  }

  return { saveState, saveToBoard, loadFromBoard };
}

function useTeamEcho(team: string) {
  useEffect(() => {
    try {
      window.localStorage.setItem(LAST_CAP_TEAM_KEY, team);
    } catch {}
  }, [team]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("team") === team) return;
    url.searchParams.set("team", team);
    window.history.replaceState({}, "", url);
  }, [team]);
}

function useSigningForm(
  setMoves: (next: SetStateAction<ScenarioMove[]>) => void,
) {
  const [signingAmount, setSigningAmount] = useState("");
  const [signingLabel, setSigningLabel] = useState("");
  const signingAmountValue = Number.parseFloat(signingAmount);
  const canAddSigning =
    signingLabel.trim().length > 0 &&
    Number.isFinite(signingAmountValue) &&
    signingAmountValue > 0;

  function addSigning() {
    if (!canAddSigning) return;
    const amount = Math.round(signingAmountValue * 1e6);
    setMoves((current) => [
      ...current,
      { kind: "signing", label: signingLabel.trim(), amount },
    ]);
    setSigningAmount("");
    setSigningLabel("");
  }

  return {
    signingAmount,
    setSigningAmount,
    signingLabel,
    setSigningLabel,
    canAddSigning,
    addSigning,
  };
}

export function useCapScenario({
  team,
  setTeam,
  sheet,
  seed,
  fixture,
}: {
  team: string;
  setTeam: (next: string) => void;
  sheet: CapSheetResponse | null;
  seed: CapScenarioSeed | null | undefined;
  fixture: boolean;
}) {
  const [handoffNote, setHandoffNote] = useState<string | null>(null);
  const [basisNote, setBasisNote] = useState("");
  const movesVersion = useRef(0);
  const [moves, setMovesState] = useState<ScenarioMove[]>([]);
  const movesRef = useRef<ScenarioMove[]>([]);
  const setMoves = useCallback((next: SetStateAction<ScenarioMove[]>) => {
    movesVersion.current += 1;
    setMovesState(next);
  }, []);
  const [groups, setGroups] = useState<MoveGroupsMap>({});
  const [draftSeason, setDraftSeason] = useState(DEFAULT_SCENARIO_SEASON);
  const scenarioSeason = useMemo(
    () => scenarioSeasonForMoves(moves, draftSeason),
    [moves, draftSeason],
  );

  const seedImportBlocksRestore = useSeedImport({
    seed,
    setTeam,
    setDraftSeason,
    setMoves,
    setGroups,
    setHandoffNote,
  });
  const handoffConsumed = useHandoffImport({
    setTeam,
    setDraftSeason,
    setMoves,
    setGroups,
    setHandoffNote,
  });

  useEffect(() => {
    movesRef.current = moves;
  }, [moves]);

  useEffect(() => {
    if (moves.length === 0) return;
    const nextSeason = scenarioSeasonForMoves(moves, draftSeason);
    if (nextSeason && nextSeason !== draftSeason) setDraftSeason(nextSeason);
  }, [moves, draftSeason]);

  const draftKey = `${team}:${scenarioSeason ?? DEFAULT_SCENARIO_SEASON}`;
  useTeamEcho(team);

  const { settledDrafts, draftSettled } = useDraftRestore({
    draftKey,
    team,
    scenarioSeason,
    handoffConsumed,
    seedImportBlocksRestore,
    movesVersion,
    movesRef,
    setMoves,
    setGroups,
    setDraftSeason,
    setBasisNote,
  });

  const draftSyncState = useDraftSync({
    draftKey,
    draftSettled,
    team,
    scenarioSeason,
    moves,
    groups,
    movesRef,
    settledDrafts,
    setDraftSeason,
  });

  const { scenario, scenarioError, evaluating } = useScenarioEvaluation({
    moves,
    team,
    fixture,
    scenarioSeason,
  });

  const { share, mintShare, copyShareLink } = useScenarioShare({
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
    setTeam,
    setMoves,
    setDraftSeason,
  });

  const signing = useSigningForm(setMoves);

  function selectTeam(next: string) {
    seedImportBlocksRestore.current = false;
    setTeam(next);
    setDraftSeason(DEFAULT_SCENARIO_SEASON);
    setMoves([]);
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
