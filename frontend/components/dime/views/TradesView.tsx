"use client";
import { mintGroupId } from "@/lib/move-groups";
import { writeCapHandoff, navigateToCap } from "@/lib/cap-handoff";
import type { ScenarioMove } from "@/lib/capsheet-fixture";

import { useCallback, useEffect, useRef, useState } from "react";
import { SyncStatus, type SyncStatusState } from "@/components/ds/SyncStatus";
import { initialTeamParam, NBA_TEAM_ABBRS } from "@/lib/open-in-view";
import { apiPath, resolvePlayers } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import type { DimeArtifact } from "@/lib/dime-stream";
import { listBoards } from "@/lib/boards";
import { nbaTeams } from "../../../lib/dime-data-trades";
import PinButton from "../PinButton";
import { syncTradeDraft, loadLastTradeDraft } from "@/lib/trade-draft";
import { fetchWarehouseBasis } from "@/lib/cap-draft";
import type {
  Assets,
  CheckState,
  FillersState,
  LegsResponse,
  LegTeamRows,
  ManualEntry,
  Package,
  PartnerRow,
  ScenarioSnapshot,
  TpeRow,
} from "./trades/trade-types";
import {
  emptyPackage,
  normalizePlayerName,
  primaryActionButton,
  quietActionButton,
  TRADE_SEASON,
} from "./trades/trade-utils";
import { parsePickId, pickIdLabel, pickKey } from "./trades/pick-utils";
import { TradeTeamColumn } from "./trades/TradeTeamColumn";
import { TradeFillers } from "./trades/TradeFillers";
import { VerdictBanner } from "./trades/VerdictBanner";

export { parsePickId, pickIdLabel, pickKey };



export function legsLegal(rows: LegTeamRows[]): boolean | null {
  if (rows.length === 0 || rows.some((row) => row.matching_ok == null))
    return null;
  return rows.every((row) => row.matching_ok === true);
}



function seedPartner(seeded: string): string {
  for (const candidate of ["DAL", "NYK"]) {
    if (candidate !== seeded) return candidate;
  }
  return NBA_TEAM_ABBRS.find((abbr) => abbr !== seeded) ?? "DAL";
}

type TradeSeed = import("@/lib/workbench-navigation").TradeConstructionSeed;

function hydrateLegs(legs: TradeSeed["legs"]): {
  teams: string[];
  pkgs: Package[];
} {
  const ringOrdered =
    legs.length > 1 &&
    new Set(legs.map((leg) => leg.from)).size === legs.length;
  let teams: string[];
  if (ringOrdered) {
    teams = [legs[0].from];
    let next = legs[0].to;
    const byFrom = new Map(legs.map((leg) => [leg.from, leg]));
    for (
      let steps = 0;
      steps < legs.length - 1 && byFrom.has(next);
      steps += 1
    ) {
      teams.push(next);
      next = byFrom.get(next)!.to;
    }
    if (teams.length !== legs.length) teams = [];
  } else {
    teams = [];
  }
  if (!teams.length) {
    teams = [];
    for (const leg of legs) {
      if (!teams.includes(leg.from)) teams.push(leg.from);
      if (!teams.includes(leg.to)) teams.push(leg.to);
    }
  }
  const pkgs = teams.map(() => emptyPackage());
  for (const leg of legs) {
    const index = teams.indexOf(leg.from);
    if (index < 0) continue;
    const players =
      typeof leg.players === "string"
        ? leg.players
            .split(",")
            .map((name) => name.trim())
            .filter(Boolean)
        : Array.isArray(leg.players)
          ? leg.players
          : [];
    for (const player of players) {
      if (!pkgs[index].players.includes(player))
        pkgs[index].players.push(player);
    }
    for (const pick of leg.picks ?? []) {
      const year =
        typeof pick.year === "number" ? pick.year : Number(pick.year);
      const round =
        typeof pick.round === "number" ? pick.round : Number(pick.round ?? 1);
      if (!Number.isFinite(year)) continue;
      const id = `${year}-${round}-${leg.from}`;
      if (!pkgs[index].picks.includes(id)) pkgs[index].picks.push(id);
    }
  }
  return { teams, pkgs };
}

export default function TradesView({
  onAsk,
  seed,
}: {
  onAsk?: (
    text: string,
    context?: import("@/lib/view-context").ViewContext,
  ) => void;
  seed?: TradeSeed | null;
}) {
  const [teams, setTeams] = useState<string[]>(() => {
    const seeded = initialTeamParam();
    if (!seeded) return ["DAL", "NYK"];
    return [seeded, seedPartner(seeded)];
  });
  const [pkgs, setPkgs] = useState<Package[]>([emptyPackage(), emptyPackage()]);
  const [assets, setAssets] = useState<Record<string, Assets>>({});
  const [check, setCheck] = useState<CheckState>({ state: "idle" });
  const [fillers, setFillers] = useState<FillersState>({ state: "idle" });
  const [snapshot, setSnapshot] = useState<ScenarioSnapshot | null>(null);
  const [inventory, setInventory] = useState<TpeRow[]>([]);
  const [manualEntry, setManualEntry] = useState<ManualEntry | null>(null);
  const [loadNote, setLoadNote] = useState<string | null>(null);
  const [basisNote, setBasisNote] = useState("");
  const [draftSyncState, setDraftSyncState] = useState<SyncStatusState>("synced");
  const [playerIds, setPlayerIds] = useState<Record<string, number>>({});
  const idInflight = useRef(new Set<string>());
  const checkSeq = useRef(0);
  const syncSeq = useRef(0);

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
      }),
    );
  }, [assets, playerIds]);

  const multi = teams.length > 2;

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("team") === teams[0]) return;
    url.searchParams.set("team", teams[0]);
    window.history.replaceState(null, "", url);
  }, [teams]);

  const loadAssets = useCallback((abbr: string) => {
    setAssets((previous) => {
      const existing = previous[abbr];
      if (existing && existing.state !== "error") return previous;
      return { ...previous, [abbr]: { state: "loading" } };
    });
    fetch(
      `${BACKEND}${apiPath(`/trade/assets?team=${abbr}&season=${TRADE_SEASON}`)}`,
    )
      .then((response) => response.json())
      .then((data) => {
        if (!data.ok) {
          setAssets((previous) => ({
            ...previous,
            [abbr]: {
              state: "error",
              error: data.error ?? "Could not load trade assets",
            },
          }));
          return;
        }
        setAssets((previous) => ({
          ...previous,
          [abbr]: {
            state: "ready",
            players: data.players ?? [],
            picks: data.picks ?? [],
            source: data.meta?.source ?? "salary_records",
            season: data.season ?? TRADE_SEASON,
          },
        }));
      })
      .catch(() =>
        setAssets((previous) => ({
          ...previous,
          [abbr]: { state: "error", error: "Trade assets are unavailable right now. Check your connection and try again." },
        })),
      );
  }, []);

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

  useEffect(() => {
    teams.forEach(loadAssets);
  }, [teams, loadAssets]);

  useEffect(() => {
    const populated = pkgs.filter((pkg) => pkg.players.length > 0).length;
    if (populated < 2) {
      setCheck({ state: "idle" });
      return;
    }
    const seq = ++checkSeq.current;
    setCheck({ state: "loading" });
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
          setCheck({ state: "ok", rows: data.rows });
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
        const rows = data.rows ?? [];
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
        });
      })
      .catch(() => {
        if (checkSeq.current === seq)
          setCheck({ state: "error", error: "The salary check is unavailable right now. Check your connection and try again." });
      });
  }, [pkgs, teams, multi, inventory]);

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
      setTeams((previous) =>
        previous.map((team, i) => (i === index ? abbr : team)),
      );
    setPkgAt(index, () => emptyPackage());
    setFillers({ state: "idle" });
    },
    [setPkgAt],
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

  const onAssetDrag = useCallback((event: React.DragEvent, name: string) => {
    event.dataTransfer.setData("text/plain", name);
  }, []);

  const onPackageDrop = useCallback(
    (side: number, event: React.DragEvent) => {
    event.preventDefault();
    const name = event.dataTransfer.getData("text/plain");
    if (name.startsWith("pick:")) addPick(side, name.slice(5));
    else if (name) addPlayer(side, name);
    },
    [addPlayer, addPick],
  );

  const suggestFillers = useCallback(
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
        if (status === 422 || data.ok === false) {
            setFillers({
              state: "error",
              side,
              error: data.error ?? "Could not search partner packages",
            });
          return;
        }
          setFillers({
            state: "ok",
            side,
            rows: (data.rows ?? []).filter(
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
    [pkgs, teams],
  );

  const packageSummary = (side: number) => {
    const pkg = pkgs[side] ?? emptyPackage();
    const names = pkg.players.slice();
    if (pkg.picks.length > 0)
      names.push(
        `${pkg.picks.length} pick${pkg.picks.length === 1 ? "" : "s"}`,
      );
    return names.length ? names.join(", ") : "nothing";
  };

  const tradeContext = (): import("@/lib/view-context").ViewContext => {
    const legal =
      check.state === "ok"
        ? check.rows.legal
        : check.state === "ok-legs"
          ? check.legal
          : null;
    const issues =
      check.state === "ok"
        ? check.rows.issues
        : check.state === "ok-legs"
          ? check.issues
          : [];
    return {
      kind: "trade",
      summary: `${teams.join(" ↔ ")} trade · ${TRADE_SEASON}`,
      entities: {
        teams,
        season: TRADE_SEASON,
        packages: teams.map((abbr, index) => ({
          team: abbr,
          players: (pkgs[index] ?? emptyPackage()).players,
          picks: (pkgs[index] ?? emptyPackage()).picks,
        })),
        ...(legal !== null ? { legal, issues } : {}),
      },
    };
  };

  const buildAskText = () => {
    const parts = teams.map(
      (team, index) => `${team} sends ${packageSummary(index)}`,
    );
    let verdict = "not checked";
    let issues = "";
    if (check.state === "ok") {
      verdict = check.rows.legal ? "legal" : "not legal";
      issues =
        check.rows.issues.length > 0
          ? ` Issues: ${check.rows.issues.join(" ")}`
          : "";
    } else if (check.state === "ok-legs") {
      verdict =
        check.legal === null
          ? "legality unresolved"
          : check.legal
            ? "legal"
            : "not legal";
      issues =
        check.issues.length > 0 ? ` Issues: ${check.issues.join(" ")}` : "";
    }
    return `Evaluate this proposed ${teams.length}-team trade for ${TRADE_SEASON}: ${parts.join("; ")}. Salary check says: ${verdict}.${issues} Grade the basketball fit and value for every side.`;
  };

  const pinArtifact = (): DimeArtifact => {
    const rows: (string | number)[][] = [];
    teams.forEach((abbr, index) => {
      const pkg = pkgs[index] ?? emptyPackage();
      const roster = assets[abbr];
      for (const name of pkg.players) {
        const salary =
          roster?.state === "ready"
            ? roster.players.find((player) => player.name === name)?.salary
            : undefined;
        rows.push([`${abbr} sends`, name, salary ?? "", "player"]);
      }
      for (const id of pkg.picks)
        rows.push([
          `${abbr} sends`,
          pickIdLabel(id),
          "",
          "draft pick (not in salary match)",
        ]);
    });
    const legal =
      check.state === "ok"
        ? check.rows.legal
        : check.state === "ok-legs"
          ? check.legal
          : null;
    const issueText =
      check.state === "ok"
        ? check.rows.issues.join(" ")
        : check.state === "ok-legs"
          ? check.issues.join(" ")
          : "";
    rows.push([
      "verdict",
      legal === null ? "unresolved" : legal ? "legal" : "not legal",
      "",
      issueText,
    ]);
    return {
      kind: "table",
      title: `${teams.join(" ↔ ")} trade · ${TRADE_SEASON}`,
      columns: [
        { key: "side", label: "side" },
        { key: "asset", label: "asset" },
        { key: "salary", label: "salary $M", numeric: true },
        { key: "note", label: "note" },
      ],
      rows,
      provenance: {
        origin: "warehouse",
        liveSources: [],
        capability: multi ? "get_trade_legality" : "get_trade_check",
        season: TRADE_SEASON,
        asOf:
          check.state === "ok"
            ? check.rows.salary_date
            : check.state === "ok-legs"
              ? check.salary_date
              : undefined,
      },
    };
  };

  const scenarioArtifact = (): DimeArtifact => {
    const legal =
      check.state === "ok"
        ? check.rows.legal
        : check.state === "ok-legs"
          ? check.legal
          : null;
    return {
      kind: "trade_scenario",
      title: `${teams.join(" ↔ ")} scenario · ${TRADE_SEASON}`,
      teams: teams.slice(),
      packages: pkgs.map((pkg) => ({
        players: pkg.players.slice(),
        picks: pkg.picks.slice(),
      })),
      season: TRADE_SEASON,
      verdict: legal,
    } as unknown as DimeArtifact;
  };

  function loadScenario() {
    for (const board of listBoards()) {
      const pin = (board.pins ?? [])
        .filter(
          (p) => (p.artifact as { kind?: string }).kind === "trade_scenario",
        )
        .pop();
      if (!pin) continue;
      const artifact = pin.artifact as unknown as ScenarioSnapshot & {
        packages?: Package[];
      };
      if (!Array.isArray(artifact.teams) || !Array.isArray(artifact.packages))
        continue;
      setTeams(artifact.teams.slice());
      setPkgs(
        artifact.packages.map((pkg) => ({
          players: (pkg.players ?? []).slice(),
          picks: (pkg.picks ?? []).slice(),
        })),
      );
      setSnapshot({
        teams: artifact.teams.slice(),
        packages: artifact.packages,
        season: artifact.season,
        verdict: artifact.verdict ?? null,
      });
      const carried = (artifact as unknown as { tpes?: TpeRow[] }).tpes;
      if (Array.isArray(carried))
        setInventory(
          carried.filter(
            (row) =>
              row &&
              typeof row.team === "string" &&
              typeof row.amount === "number",
          ),
        );
      setLoadNote(`loaded "${pin.artifact.title}" from "${board.title}"`);
      return;
    }
    setLoadNote("No saved trade scenario found on any board");
  }

  function sendToCapSheet(teamIndex: number) {
    const team = teams[teamIndex];
    const outgoing = pkgs[teamIndex]?.players ?? [];
    const incomingIndex = (teamIndex + teams.length - 1) % teams.length;
    const incoming = pkgs[incomingIndex]?.players ?? [];
    if (!outgoing.length && !incoming.length) return;
    const salaryOf = (name: string, ownerIndex: number): number | undefined => {
      const roster = assets[teams[ownerIndex]];
      return roster?.state === "ready"
        ? roster.players.find((player) => player.name === name)?.salary
        : undefined;
    };
    const season = TRADE_SEASON;
    const group = mintGroupId();
    const partners = teams
      .filter((_, index) => index !== teamIndex)
      .join(" ↔ ");
    const moves: ScenarioMove[] = [
      ...outgoing.map((name) => {
        const amount = salaryOf(name, teamIndex);
        return {
          kind: "trade_out" as const,
          player: name,
          group,
          ...(amount ? { amount } : {}),
        };
      }),
      ...incoming.map((name) => {
        const amount = salaryOf(name, incomingIndex);
        return {
          kind: "trade_in" as const,
          player: name,
          group,
          ...(amount ? { amount } : {}),
        };
      }),
    ];
    const verdict =
      check.state === "ok"
        ? check.rows.legal
        : check.state === "ok-legs"
          ? check.legal
          : null;
    writeCapHandoff({
      team,
      season,
      moves,
      source: `${teams.join(" ↔ ")} · ${pkgs.reduce((total, pkg) => total + pkg.players.length, 0)} players in the trade`,
      groups: {
        [group]: {
          partner: partners,
          verdict,
          evaluated_at: new Date().toISOString(),
        },
      },
    });
    navigateToCap();
  }

  const currentVerdict =
    check.state === "ok"
      ? check.rows.legal
      : check.state === "ok-legs"
        ? check.legal
        : null;
  const verdictDrift =
    snapshot &&
    snapshot.verdict !== null &&
    currentVerdict !== null &&
    snapshot.verdict !== currentVerdict;

  const sidePayroll = (side: number) => {
    if (check.state !== "ok" || side > 1) return null;
    const rows = check.rows;
    const self = side === 0 ? rows.team_a : rows.team_b;
    const other = side === 0 ? rows.team_b : rows.team_a;
    const beforeExact = typeof self.payroll === "number";
    const beforeRaw = beforeExact ? self.payroll : self.payroll_known;
    if (typeof beforeRaw !== "number") return null;
    const afterExact =
      typeof self.payroll_after === "number" ||
      (self.payroll_after == null &&
        self.payroll_after_known == null &&
        beforeExact);
    const afterRaw =
      typeof self.payroll_after === "number"
        ? self.payroll_after
        : typeof self.payroll_after_known === "number"
          ? self.payroll_after_known
          : beforeRaw - self.out + other.out;
    return {
      before: beforeRaw / 1_000_000,
      after: afterRaw / 1_000_000,
      beforeFloor: !beforeExact,
      afterFloor: !afterExact,
      out: self.out / 1_000_000,
      allowed: self.allowed_in / 1_000_000,
      rule: self.match_rule,
      needed: self.outgoing_needed,
      apron1: self.over_apron1,
      apron2: self.over_apron2 === true,
      tpeCreation: self.tpe_creation ?? null,
    };
  };

  const legRow = (side: number): LegTeamRows | null => {
    if (check.state !== "ok-legs") return null;
    return check.rows.find((row) => row.team === teams[side]) ?? null;
  };

  const [dragOver, setDragOver] = useState<number | null>(null);

  let sharedMaxSalary = 0;
  for (const abbr of teams) {
    const roster = assets[abbr];
    if (roster?.state !== "ready") continue;
    for (const player of roster.players)
      if (player.salary > sharedMaxSalary) sharedMaxSalary = player.salary;
  }

  const allEmpty = pkgs.every(
    (pkg) => pkg.players.length === 0 && pkg.picks.length === 0,
  );
  const exampleReady =
    !multi &&
    allEmpty &&
    assets[teams[0]]?.state === "ready" &&
    assets[teams[1]]?.state === "ready";

  const loadExample = () => {
    const rosterA = assets[teams[0]];
    const rosterB = assets[teams[1]];
    if (rosterA?.state !== "ready" || rosterB?.state !== "ready") return;
    const poolA = rosterA.players.slice(1, 9);
    const poolB = rosterB.players.slice(1, 9);
    let best: { a: string; b: string; diff: number } | null = null;
    for (const playerA of poolA) {
      for (const playerB of poolB) {
        const diff = Math.abs(playerA.salary - playerB.salary);
        if (!best || diff < best.diff)
          best = { a: playerA.name, b: playerB.name, diff };
      }
    }
    if (!best) return;
    addPlayer(0, best.a);
    addPlayer(1, best.b);
  };


  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-3 px-4 py-4 max-md:flex-none! max-md:pb-20">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <div>
          <h1 className="text-body font-bold text-ink">Trade builder</h1>
          <div className="text-meta text-ink-2">
            {TRADE_SEASON}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-1 gap-y-1.5">
          {pkgs.some((pkg) => pkg.players.length > 0 || pkg.picks.length > 0) && <SyncStatus state={draftSyncState} className="px-1" />}
          <div className="flex items-center gap-0.5">
            {teams.length < 4 && (
              <button
                className={quietActionButton}
                onClick={addTeam}
              >
                Add team
              </button>
            )}
            <button
              className={quietActionButton}
              onClick={loadScenario}
            >
              Load saved
            </button>
            {pkgs.some(
              (pkg) => pkg.players.length > 0 || pkg.picks.length > 0,
            ) && (
              <>
                <span title="Pin trade table">
                  <PinButton artifact={pinArtifact()} />
                </span>
                <span title="Pin re-loadable scenario">
                  <PinButton artifact={scenarioArtifact()} />
                </span>
              </>
            )}
          </div>
          {exampleReady && (
            <button
              className={quietActionButton}
              onClick={loadExample}
            >
              Try an example trade
            </button>
          )}
          {onAsk && (
            <button
              className={primaryActionButton}
              disabled={pkgs.filter((pkg) => pkg.players.length > 0).length < 2}
              onClick={() => onAsk(buildAskText(), tradeContext())}
            >
              Ask Dime about this trade
            </button>
          )}
        </div>
      </div>

      {loadNote && <div className="text-meta text-ink-2">{loadNote}</div>}
      {basisNote && (
        <p className="text-meta leading-[1.45] text-ink-3">{basisNote}</p>
      )}

      <VerdictBanner
        check={check}
        verdictDrift={verdictDrift}
        snapshot={snapshot}
        currentVerdict={currentVerdict}
      />
      <div className="space-y-1">
        <TradeFillers
          side={0}
          multi={multi}
          check={check}
          fillers={fillers}
          team={teams[0]}
          suggestFillers={suggestFillers}
          addPlayer={addPlayer}
        />
        <TradeFillers
          side={1}
          multi={multi}
          check={check}
          fillers={fillers}
          team={teams[1]}
          suggestFillers={suggestFillers}
          addPlayer={addPlayer}
        />
      </div>

      <div className="flex flex-col gap-3 md:flex-row">
        {teams.map((abbr, index) => (
          <TradeTeamColumn
            key={`${index}-${abbr}`}
            side={index}
            abbr={abbr}
            nextAbbr={teams[(index + 1) % teams.length]}
            pkg={pkgs[index] ?? emptyPackage()}
            roster={assets[abbr]}
            payroll={sidePayroll(index)}
            leg={legRow(index)}
            multi={multi}
            teamCount={teams.length}
            inventory={inventory}
            manualEntry={manualEntry}
            checkState={check.state}
            sharedMaxSalary={sharedMaxSalary}
            playerIds={playerIds}
            dragOver={dragOver}
            setDragOver={setDragOver}
            onPackageDrop={onPackageDrop}
            setTeamAt={setTeamAt}
            removeTeam={removeTeam}
            setInventory={setInventory}
            setManualEntry={setManualEntry}
            loadAssets={loadAssets}
            onAssetDrag={onAssetDrag}
            removeItem={removeItem}
            addPlayer={addPlayer}
            addPick={addPick}
            sendToCapSheet={sendToCapSheet}
          />
        ))}
      </div>
    </div>
  );
}
