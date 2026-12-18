import { useCallback, useEffect, useRef, useState } from "react";
import { nbaTeams } from "../../../../lib/dime-data-trades";
import type { SyncStatusState } from "@/components/ds/SyncStatus";
import { initialTeamParam } from "@/lib/open-in-view";
import { apiPath, resolvePlayers } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import { syncTradeDraft, loadLastTradeDraft } from "@/lib/trade-draft";
import { fetchWarehouseBasis } from "@/lib/cap-draft";
import type {
  Assets,
  CheckState,
  FillersState,
  LegsResponse,
  Package,
  PartnerRow,
  RosterPlayer,
  TpeRow,
  TradeCapLines,
} from "./trade-types";
import { emptyPackage, normalizePlayerName, TRADE_SEASON } from "./trade-utils";
import { parsePickId } from "./pick-utils";
import { hydrateLegs, seedPartner } from "./hydrate";

type TradeSeed = import("@/lib/workbench-navigation").TradeConstructionSeed;

export function usePlayerIds(assets: Record<string, Assets>) {
  const [playerIds, setPlayerIds] = useState<Record<string, number>>({});
  const idInflight = useRef(new Set<string>());
  useEffect(() => {
    const names: string[] = [];
    for (const roster of Object.values(assets)) {
      if (roster.state !== "ready") continue;
      for (const player of roster.players) names.push(player.name);
    }
    const pending = names.filter(
      (name) =>
        playerIds[normalizePlayerName(name)] == null &&
        !idInflight.current.has(normalizePlayerName(name)),
    );
    if (pending.length === 0) return;
    for (const name of pending) idInflight.current.add(normalizePlayerName(name));
    void Promise.allSettled(
      pending.map(async (name) => {
        try {
          const hits = await resolvePlayers(name, 4);
          const exact = hits.find(
            (hit) => normalizePlayerName(hit.name) === normalizePlayerName(name),
          );
          if (!exact) return;
          setPlayerIds((previous) =>
            previous[normalizePlayerName(name)] != null
              ? previous
              : { ...previous, [normalizePlayerName(name)]: exact.id },
          );
        } finally {
          idInflight.current.delete(normalizePlayerName(name));
        }
      }),
    );
  }, [assets, playerIds]);
  return playerIds;
}

type ContractSummary = NonNullable<RosterPlayer["contract"]>;

function contractSummaries(data: unknown, season: string) {
  const summaries = new Map<string, ContractSummary>();
  if (!data || typeof data !== "object") return summaries;
  const players = (data as { players?: unknown }).players;
  if (!Array.isArray(players)) return summaries;
  for (const row of players) {
    if (!row || typeof row !== "object") continue;
    const record = row as { player?: unknown; years?: unknown };
    if (typeof record.player !== "string" || !Array.isArray(record.years)) continue;
    const seasons = record.years.flatMap((year) => {
      if (!year || typeof year !== "object") return [];
      const entry = year as { season?: unknown; salary?: unknown };
      if (typeof entry.season !== "string" || entry.season < season) return [];
      if (typeof entry.salary !== "number" || !Number.isFinite(entry.salary) || entry.salary <= 0) return [];
      return [entry.salary];
    });
    if (seasons.length === 0) continue;
    summaries.set(normalizePlayerName(record.player), {
      years: seasons.length,
      remainingSalary: seasons.reduce((total, salary) => total + salary, 0) / 1_000_000,
    });
  }
  return summaries;
}

function assetPlayers(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const record = row as { name?: unknown; salary?: unknown };
    if (typeof record.name !== "string" || record.name.length === 0) return [];
    if (typeof record.salary !== "number" || !Number.isFinite(record.salary)) return [];
    return [{ name: record.name, salary: record.salary }];
  });
}

export function useTeamAssets(teams: string[]) {
  const [assets, setAssets] = useState<Record<string, Assets>>({});
  const loadAssets = useCallback((abbr: string) => {
    setAssets((previous) => {
      const existing = previous[abbr];
      if (existing && existing.state !== "error") return previous;
      return { ...previous, [abbr]: { state: "loading" } };
    });
    const seasonQuery = `team=${abbr}&season=${TRADE_SEASON}`;
    const capSheet = fetch(`${BACKEND}${apiPath(`/cap/sheet?${seasonQuery}`)}`)
      .then((response) => response.json())
      .catch(() => null);
    fetch(`${BACKEND}${apiPath(`/trade/assets?${seasonQuery}`)}`)
      .then((response) => response.json())
      .then((data) => {
        if (!data || data.ok !== true || !Array.isArray(data.players) || !Array.isArray(data.picks)) {
          setAssets((previous) => ({
            ...previous,
            [abbr]: {
              state: "error",
              error: data && typeof data === "object" && typeof data.error === "string" ? data.error : "Trade assets returned an unexpected result.",
            },
          }));
          return;
        }
        setAssets((previous) => ({
          ...previous,
          [abbr]: {
            state: "ready",
            players: assetPlayers(data.players),
            picks: Array.isArray(data.picks) ? data.picks : [],
            source: data.meta?.source ?? "salary_records",
            season: data.season ?? TRADE_SEASON,
          },
        }));
        void capSheet.then((sheet) => {
          const contracts = contractSummaries(sheet, TRADE_SEASON);
          if (contracts.size === 0) return;
          setAssets((previous) => {
            const current = previous[abbr];
            if (current?.state !== "ready") return previous;
            return {
              ...previous,
              [abbr]: {
                ...current,
                players: current.players.map((player) => {
                  const contract = contracts.get(normalizePlayerName(player.name));
                  return contract ? { ...player, contract } : player;
                }),
              },
            };
          });
        });
      })
      .catch(() =>
        setAssets((previous) => ({
          ...previous,
          [abbr]: { state: "error", error: "Trade assets are unavailable right now. Check your connection." },
        })),
      );
  }, []);
  useEffect(() => {
    teams.forEach(loadAssets);
  }, [teams, loadAssets]);
  return { assets, loadAssets };
}

function useSuggestFillers(
  pkgs: Package[],
  teams: string[],
  setFillers: (next: FillersState) => void,
) {
  return useCallback(
    (side: number) => {

    const otherIndex = side === 0 ? 1 : 0;
    const other = pkgs[otherIndex]?.players ?? [];
    const target = teams[side];
    if (other.length === 0) return;
    setFillers({ state: "loading", side });
    fetch(`${BACKEND}${apiPath("/trade/partners")}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          player: other[0],
          teams: target,
          max_packages: 3,
        }),
    })
        .then((response) =>
          response.json().then((data) => ({ status: response.status, data })),
        )
      .then(({ status, data }) => {
        if (status === 422 || data?.ok === false) {
          setFillers({
            state: "error",
            side,
            error: data.error ?? "Could not search partner packages",
          });
          return;
        }
        if (!data || data.ok !== true || !Array.isArray(data.rows)) {
          setFillers({
            state: "error",
            side,
            error: "Partner search returned an unexpected result.",
          });
          return;
        }
        setFillers({
          state: "ok",
          side,
          rows: data.rows.filter(
            (row: PartnerRow) => row.team === target,
          ),
        });
      })
        .catch(() =>
          setFillers({
            state: "error",
            side,
            error: "Partner search is unavailable right now. Check your connection and try again.",
          }),
        );
    },
    [pkgs, teams, setFillers],
  );
}

export function useTradeConstruction() {
  const [teams, setTeams] = useState<string[]>(() => {
    const seeded = initialTeamParam();
    if (!seeded) return ["DAL", "NYK"];
    return [seeded, seedPartner(seeded)];
  });
  const [pkgs, setPkgs] = useState<Package[]>([emptyPackage(), emptyPackage()]);
  const [fillers, setFillers] = useState<FillersState>({ state: "idle" });

  const setPkgAt = useCallback(
    (index: number, next: (previous: Package) => Package) => {
      setPkgs((previous) =>
        previous.map((pkg, i) => (i === index ? next(pkg) : pkg)),
      );
    },
    [],
  );

  const addPlayer = useCallback(
    (side: number, name: string) => {
    setFillers({ state: "idle" });
      setPkgAt(side, (previous) =>
        previous.players.includes(name)
          ? previous
          : { ...previous, players: [...previous.players, name] },
      );
    },
    [setPkgAt],
  );

  const addPick = useCallback(
    (side: number, id: string) => {
      setPkgAt(side, (previous) =>
        previous.picks.includes(id)
          ? previous
          : { ...previous, picks: [...previous.picks, id] },
      );
    },
    [setPkgAt],
  );

  const removeItem = useCallback(
    (side: number, kind: "player" | "pick", value: string) => {
    setFillers({ state: "idle" });
      setPkgAt(side, (previous) =>
        kind === "player"
          ? {
              ...previous,
              players: previous.players.filter((name) => name !== value),
            }
          : { ...previous, picks: previous.picks.filter((id) => id !== value) },
      );
    },
    [setPkgAt],
  );

  const setTeamAt = useCallback(
    (index: number, abbr: string) => {
      if (teams[index] === abbr) return;
      if (teams.some((team, i) => i !== index && team === abbr)) return;
      setTeams((previous) =>
        previous.map((team, i) => (i === index ? abbr : team)),
      );
      setPkgAt(index, () => emptyPackage());
      setFillers({ state: "idle" });
    },
    [teams, setPkgAt],
  );

  const addTeam = useCallback(() => {
    const unused = nbaTeams.find((team) => !teams.includes(team.abbr));
    if (!unused || teams.length >= 4) return;
    setTeams((previous) => [...previous, unused.abbr]);
    setPkgs((previous) => [...previous, emptyPackage()]);
  }, [teams]);

  const removeTeam = useCallback(
    (index: number) => {
    if (teams.length <= 2) return;
      setTeams((previous) => previous.filter((_, i) => i !== index));
      setPkgs((previous) => previous.filter((_, i) => i !== index));
    },
    [teams.length],
  );

  const suggestFillers = useSuggestFillers(pkgs, teams, setFillers);

  return {
    teams,
    setTeams,
    pkgs,
    setPkgs,
    fillers,
    addPlayer,
    addPick,
    removeItem,
    setTeamAt,
    addTeam,
    removeTeam,
    suggestFillers,
  };
}

export function useSeedHydration(
  seed: TradeSeed | null | undefined,
  setTeams: (teams: string[]) => void,
  setPkgs: (pkgs: Package[]) => void,
  setCheck: (check: CheckState) => void,
  setSnapshot: (snapshot: null) => void,
  setLoadNote: (note: null) => void,
) {
  useEffect(() => {
    if (!seed?.legs?.length) return;
    const hydrated = hydrateLegs(seed.legs);
    if (hydrated.teams.length < 2) return;
    setTeams(hydrated.teams);
    setPkgs(hydrated.pkgs);
    setCheck({ state: "idle" });
    setSnapshot(null);
    setLoadNote(null);
  }, [seed]);
}

export function useDraftRestore(
  seed: TradeSeed | null | undefined,
  setTeams: (teams: string[]) => void,
  setPkgs: (
    next: Package[] | ((current: Package[]) => Package[]),
  ) => void,
  setBasisNote: (note: string) => void,
) {
  useEffect(() => {
    if (seed?.legs?.length) return;
    let active = true;
    void loadLastTradeDraft().then((restored) => {
      if (!active || !restored) return;
      const hydrated = hydrateLegs(restored.legs as never);
      if (hydrated.teams.length < 2) return;
      if (restored.basis?.warehouse_revision) {
        void fetchWarehouseBasis().then((current) => {
          if (current && current !== restored.basis?.warehouse_revision)
            setBasisNote(
              "The warehouse has been updated since this construction was last evaluated. The evaluation shown is current.",
            );
        });
      }
      setPkgs((current) => {
        const hasWork = current.some(
          (pkg) => pkg.players.length > 0 || pkg.picks.length > 0,
        );
        if (hasWork) return current;
        setTeams(hydrated.teams);
        return hydrated.pkgs;
      });
    });
    return () => {
      active = false;
    };
  }, []);
}

export function useDraftSync(
  teams: string[],
  pkgs: Package[],
  inventory: TpeRow[],
) {
  const [draftSyncState, setDraftSyncState] = useState<SyncStatusState>("synced");
  const syncSeq = useRef(0);
  useEffect(() => {
    const populated = pkgs.filter(
      (pkg) => pkg.players.length > 0 || pkg.picks.length > 0,
    ).length;
    if (populated === 0 || teams.length < 2) return;
    setDraftSyncState("session-only");
    const handle = setTimeout(() => {
      const seq = ++syncSeq.current;
      setDraftSyncState("syncing");
      const legs = teams.map((team, index) => ({
        from: team,
        to: teams[(index + 1) % teams.length],
        players: pkgs[index]?.players ?? [],
        picks: (pkgs[index]?.picks ?? []).map(parsePickId),
      }));
      void syncTradeDraft(
        legs,
        TRADE_SEASON,
        inventory.length ? inventory : undefined,
      ).then((ok) => {
        if (syncSeq.current === seq) setDraftSyncState(ok ? "synced" : "save-failed");
      });
    }, 700);
    return () => clearTimeout(handle);
  }, [teams, pkgs, inventory]);
  return draftSyncState;
}

function tradeCapLines(value: unknown): TradeCapLines | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  const lines = [raw.cap, raw.tax, raw.apron1, raw.apron2];
  if (!lines.every((line) => typeof line === "number" && Number.isFinite(line))) return undefined;
  return {
    cap: raw.cap as number,
    tax: raw.tax as number,
    apron1: raw.apron1 as number,
    apron2: raw.apron2 as number,
  };
}

function evaluationFrame(meta: unknown) {
  if (!meta || typeof meta !== "object") return {};
  const raw = meta as Record<string, unknown>;
  return {
    capLines: tradeCapLines(raw.cap_lines),
    capLinesProjected: raw.cap_lines_projected === true,
  };
}

function carriedEvaluationFrame(check: CheckState) {
  return {
    capLines: check.capLines,
    capLinesProjected: check.capLinesProjected,
  };
}

export function useTradeCheck(
  pkgs: Package[],
  teams: string[],
  multi: boolean,
  inventory: TpeRow[],
) {
  const [check, setCheck] = useState<CheckState>({ state: "idle" });
  const checkSeq = useRef(0);
  useEffect(() => {
    const populated = pkgs.filter((pkg) => pkg.players.length > 0).length;
    if (populated < 2) {
      setCheck((previous) => ({ state: "idle", ...carriedEvaluationFrame(previous) }));
      return;
    }
    const seq = ++checkSeq.current;
    setCheck((previous) => ({ state: "loading", ...carriedEvaluationFrame(previous) }));
    if (!multi && inventory.length === 0) {
      fetch(`${BACKEND}${apiPath("/trade/check")}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          team_a: teams[0],
          players_a: pkgs[0].players,
          team_b: teams[1],
          players_b: pkgs[1].players,
          season: TRADE_SEASON,
        }),
      })
        .then((response) =>
          response.json().then((data) => ({ status: response.status, data })),
        )
        .then(({ status, data }) => {
          if (checkSeq.current !== seq) return;
          if (status === 422 || data.ok === false) {
            setCheck({
              state: "error",
              error: data.error ?? "Could not check the trade",
            });
            return;
          }
          const rows = data.rows;
          if (!rows || typeof rows !== "object" || !rows.team_a || !rows.team_b) {
            setCheck({ state: "error", error: "The salary check returned an unexpected result.", ...evaluationFrame(data.meta) });
            return;
          }
          setCheck({ state: "ok", rows, ...evaluationFrame(data.meta) });
        })
        .catch(() => {
          if (checkSeq.current === seq)
            setCheck({ state: "error", error: "The salary check is unavailable right now. Check your connection and try again." });
        });
      return;
    }
    const legs = teams.map((team, index) => ({
      from: team,
      to: teams[(index + 1) % teams.length],
      players: pkgs[index].players.join(", "),
      picks: pkgs[index].picks.map(parsePickId),
    }));
    fetch(`${BACKEND}${apiPath("/trade/legs")}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        legs,
        season: TRADE_SEASON,
        tpes: inventory.length ? inventory : undefined,
      }),
    })
      .then((response) =>
        response.json().then((data) => ({ status: response.status, data })),
      )
      .then(({ status, data }: { status: number; data: LegsResponse }) => {
        if (checkSeq.current !== seq) return;
        if (status === 422 || data.ok === false) {
          setCheck({
            state: "error",
            error: data.error ?? "Could not check the trade",
          });
          return;
        }
        if (!Array.isArray(data.rows)) {
          setCheck({ state: "error", error: "The salary check returned an unexpected result.", ...evaluationFrame(data.meta) });
          return;
        }
        const rows = data.rows;
        const legal =
          rows.length === 0 || rows.some((row) => row.matching_ok == null)
            ? null
            : rows.every((row) => row.matching_ok === true);
        const issues = rows.flatMap((row) => row.issues ?? []);
        setCheck({
          state: "ok-legs",
          rows,
          legal,
          issues,
          disclaimer: data.meta?.disclaimer ?? "",
          salary_date: data.meta?.salary_date,
          ...evaluationFrame(data.meta),
        });
      })
      .catch(() => {
        if (checkSeq.current === seq)
          setCheck({ state: "error", error: "The salary check is unavailable right now. Check your connection and try again." });
      });
  }, [pkgs, teams, multi, inventory]);
  return [check, setCheck] as const;
}
