"use client";
import { mintGroupId } from "@/lib/move-groups";
import { writeCapHandoff, navigateToCap } from "@/lib/cap-handoff";
import type { ScenarioMove } from "@/lib/capsheet-fixture";

import { useCallback, useEffect, useRef, useState } from "react";
import { Skeleton } from "@/components/ds/Skeleton";
import { DataBar } from "@/components/ds/DataBar";
import { SyncStatus, type SyncStatusState } from "@/components/ds/SyncStatus";
import { initialTeamParam, NBA_TEAM_ABBRS } from "@/lib/open-in-view";
import { teamColor, playerHeadshotUrl } from "@/lib/team-colors";
import { apiPath, resolvePlayers } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import type { DimeArtifact } from "@/lib/dime-stream";
import { listBoards } from "@/lib/boards";
import { nbaTeams } from "../../../lib/dime-data-trades";
import PinButton from "../PinButton";
import { syncTradeDraft, loadLastTradeDraft } from "@/lib/trade-draft";
import { fetchWarehouseBasis } from "@/lib/cap-draft";
import { exactnessLabel } from "@/lib/contract-labels";
import { ArrowDownToLine, Check, Plus } from "lucide-react";

const money = (v: number) => `$${v.toFixed(1)}M`;

const normalizePlayerName = (name: string) =>
  name.toLowerCase().replace(/[^a-z]/g, "");

function Headshot({
  id,
  name,
  team,
  shape,
}: {
  id: number | undefined;
  name: string;
  team: string;
  shape: "row" | "chip";
}) {
  const url = id != null ? playerHeadshotUrl(id) : null;
  const [failed, setFailed] = useState(false);
  const color = teamColor(team);
  const box =
    shape === "row"
      ? "h-[22px] w-[30px] rounded-[4px]"
      : "size-[18px] rounded-full";
  if (!url || failed) {
    const initials = name
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0])
      .slice(0, 2)
      .join("");
    return (
      <span
        aria-hidden="true"
        className={`flex shrink-0 items-center justify-center font-bold ${box}`}
        style={{
          fontSize: shape === "row" ? "9px" : "8px",
          backgroundColor: color
            ? `color-mix(in srgb, ${color} 22%, transparent)`
            : undefined,
          color: color
            ? `color-mix(in srgb, ${color} 55%, var(--ink))`
            : undefined,
        }}
      >
        {initials}
      </span>
    );
  }
  return (
    <img
      src={url}
      alt=""
      loading="lazy"
      width={shape === "row" ? 30 : 20}
      height={shape === "row" ? 22 : 20}
      className={`shrink-0 bg-inset object-cover object-top ${box}`}
      onError={() => setFailed(true)}
    />
  );
}

function ScrollFadeRegion({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ up: false, down: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const next = {
        up: el.scrollTop > 2,
        down: el.scrollTop + el.clientHeight < el.scrollHeight - 2,
      };
      setEdges((prev) =>
        prev.up === next.up && prev.down === next.down ? prev : next,
      );
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const resize = new ResizeObserver(update);
    resize.observe(el);
    const mutations = new MutationObserver(update);
    mutations.observe(el, { childList: true, subtree: true });
    return () => {
      el.removeEventListener("scroll", update);
      resize.disconnect();
      mutations.disconnect();
    };
  }, []);
  return (
    <div className="relative">
      <div
        ref={ref}
        className={`${className ?? ""} [scrollbar-width:thin] [scrollbar-color:var(--line-strong)_transparent]`}
        role="region"
        aria-label={label}
        tabIndex={0}
      >
        {children}
      </div>
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-7 bg-gradient-to-b from-surface via-surface/80 to-transparent transition-opacity duration-200 ${edges.up ? "opacity-100" : "opacity-0"}`}
      />
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 h-9 bg-gradient-to-t from-surface via-surface/80 to-transparent transition-opacity duration-200 ${edges.down ? "opacity-100" : "opacity-0"}`}
      />
    </div>
  );
}

const TRADE_SEASON = "2026-27";

type RosterPlayer = { name: string; salary: number };
type Pick = {
  year: number;
  round: number;
  orig: string;
  protection: string | null;
  conditional: boolean;
  summary: string;
};
type Assets =
  | { state: "loading" }
  | {
      state: "ready";
      players: RosterPlayer[];
      picks: Pick[];
      source: string;
      season: string;
    }
  | { state: "error"; error: string };

type TradeSideRows = {
  team: string;
  out: number;
  players: string[];
  payroll: number;
  allowed_in: number;
  match_rule: string;
  outgoing_needed: number;
  over_apron1: boolean;
  over_apron2: boolean;
  tpe_creation?: {
    amount: number;
    expiry: string;
    condition: string;
    copy: string;
  } | null;
};

type TradeCheckRows = {
  legal: boolean;
  issues: string[];
  team_a: TradeSideRows;
  team_b: TradeSideRows;
  disclaimer: string;
  salary_date?: string;
};

type LegTeamRows = {
  team: string;
  incoming?: number;
  outgoing?: number;
  matching_ok?: boolean;
  match_rule?: string;
  allowed_incoming?: number;
  over_apron1?: boolean;
  over_apron2?: boolean;
  hard_cap?: string | null;
  tpe_creation?: {
    amount: number;
    expiry: string;
    condition: string;
    copy: string;
  } | null;
  issues?: string[];
};

type TpeRow = {
  team: string;
  amount: number;
  kind?: string;
  origin_year?: number;
  exactness?: string;
};

type LegsResponse = {
  rows?: LegTeamRows[];
  meta?: { disclaimer?: string; salary_date?: string; rules?: unknown };
  error?: string;
  ok?: boolean;
};

type CheckState =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "ok"; rows: TradeCheckRows }
  | {
      state: "ok-legs";
      rows: LegTeamRows[];
      disclaimer: string;
      salary_date?: string;
      legal: boolean | null;
      issues: string[];
    }
  | { state: "error"; error: string };

type PartnerRow = {
  team: string;
  players: string;
  package_salary: number;
  legal: boolean;
  match_rule?: string;
};
type FillersState =
  | { state: "idle" }
  | { state: "loading"; side: number }
  | { state: "ok"; side: number; rows: PartnerRow[] }
  | { state: "error"; side: number; error: string };

type Package = { players: string[]; picks: string[] };
const emptyPackage = (): Package => ({ players: [], picks: [] });

export const pickKey = (pick: Pick) =>
  [
    pick.year,
    pick.round,
    pick.orig,
    pick.protection ?? "",
    pick.conditional ? "conditional" : "",
  ]
    .map((part) => encodeURIComponent(String(part)))
    .join("|");
const pickLabel = (pick: Pick) =>
  `${pick.year} R${pick.round}${pick.orig ? ` (via ${pick.orig})` : ""}${pick.protection ? ` · ${pick.protection}` : ""}`;

function pickParts(id: string): {
  year: number;
  round: number;
  orig: string;
  protection: string;
} {
  if (id.includes("|")) {
    const [year, round, orig, protection] = id
      .split("|")
      .map((part) => decodeURIComponent(part));
    return {
      year: Number(year),
      round: Number(round),
      orig: orig ?? "",
      protection: protection ?? "",
    };
  }
  const [year, round, orig] = id.split("-");
  return {
    year: Number(year),
    round: Number(round),
    orig: orig ?? "",
    protection: "",
  };
}

export function pickIdLabel(id: string): string {
  const pick = pickParts(id);
  return `${pick.year} R${pick.round}${pick.orig ? ` (via ${pick.orig})` : ""}${pick.protection ? ` · ${pick.protection}` : ""}`;
}

export function legsLegal(rows: LegTeamRows[]): boolean | null {
  if (rows.length === 0 || rows.some((row) => row.matching_ok == null))
    return null;
  return rows.every((row) => row.matching_ok === true);
}

export function parsePickId(id: string): Record<string, unknown> {
  const pick = pickParts(id);
  return {
    year: pick.year,
    round: pick.round,
    ...(pick.protection ? { protection: pick.protection } : {}),
  };
}

const tapFeedback =
  "touch-manipulation transition-colors active:bg-field [-webkit-tap-highlight-color:transparent]";
const chipButton =
  `h-7 shrink-0 rounded-full border border-line bg-surface px-2.5 text-meta text-ink-2 hover:bg-hover disabled:opacity-40 ${tapFeedback}`;
const playerButton =
  `w-full flex items-center justify-between gap-2 border-b border-line-soft px-3 py-[5.5px] text-left text-[12.5px] hover:bg-hover ${tapFeedback}`;
const actionButton =
  `h-7 rounded-full border border-line bg-surface px-2.5 text-meta font-bold text-ink-2 hover:bg-hover ${tapFeedback}`;

type ScenarioSnapshot = {
  teams: string[];
  packages: Package[];
  season: string;
  verdict: boolean | null;
};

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
  const [manualEntry, setManualEntry] = useState<{
    side: number;
    amount: string;
    error?: string;
  } | null>(null);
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
          [abbr]: { state: "error", error: "Could not reach the backend" },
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
            setCheck({ state: "error", error: "Could not reach the backend" });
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
          setCheck({ state: "error", error: "Could not reach the backend" });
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
            error: "Could not reach the backend",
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
    const before = self.payroll / 1_000_000;
    const after = (self.payroll - self.out + other.out) / 1_000_000;
    return {
      before,
      after,
      out: self.out / 1_000_000,
      allowed: self.allowed_in / 1_000_000,
      rule: self.match_rule,
      needed: self.outgoing_needed,
      apron1: self.over_apron1,
      apron2: self.over_apron2,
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

  const renderPackage = (side: number) => {
    const pkg = pkgs[side] ?? emptyPackage();
    const abbr = teams[side];
    const roster = assets[abbr];
    const isEmpty = pkg.players.length === 0 && pkg.picks.length === 0;
    const color = teamColor(abbr);
    const sideLabel = multi
      ? `${abbr} → ${teams[(side + 1) % teams.length]}`
      : `Team ${side === 0 ? "A" : "B"}`;
    const active = dragOver === side;
    return (
      <div
        className={`rounded-xl border px-2 transition-colors ${
          isEmpty
            ? "flex min-h-[34px] items-center justify-center py-1"
            : "min-h-[52px] py-1.5"
        } ${
          active
            ? "border-accent bg-field"
            : isEmpty
              ? "border-dashed border-line bg-inset"
              : "border-line-soft bg-inset"
        }`}
        style={
          isEmpty && !active && color
            ? {
                borderColor: `color-mix(in srgb, ${color} 30%, var(--line))`,
                backgroundColor: `color-mix(in srgb, ${color} 3%, var(--inset))`,
              }
            : undefined
        }
        onDragOver={(event) => {
          event.preventDefault();
          if (dragOver !== side) setDragOver(side);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            setDragOver(null);
        }}
        onDrop={(event) => {
          setDragOver(null);
          onPackageDrop(side, event);
        }}
        role="group"
        aria-label={`${abbr} outgoing package`}
      >
        {isEmpty ? (
          <div
            className={`flex items-center justify-center gap-1.5 select-none ${
              active ? "text-accent-ink" : "text-ink-3"
            }`}
            aria-hidden="true"
          >
            <ArrowDownToLine
              className="size-3"
              style={
                !active && color
                  ? { color: `color-mix(in srgb, ${color} 55%, var(--ink-3))` }
                  : undefined
              }
            />
            <span
              className={`text-meta leading-tight ${active ? "font-semibold" : "font-medium"}`}
            >
              {active
                ? `Release to add to ${sideLabel}`
                : "Drop players or picks here"}
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap gap-1">
            {pkg.players.map((name) => (
              <button
                key={name}
                className={`${chipButton} inline-flex items-center gap-1.5 pl-1`}
                onClick={() => removeItem(side, "player", name)}
                title="Remove"
              >
                  <Headshot id={playerIds[normalizePlayerName(name)]} name={name} team={abbr} shape="chip" />
                  {name}
                <span className="tabular-nums text-ink-3">
                {roster?.state === "ready"
                  ? money(roster.players.find((player) => player.name === name)?.salary ?? 0)
                  : ""}
                </span>
                ×
                </button>
              ))}
            {pkg.picks.map((id) => (
              <button
                key={id}
                className={chipButton}
                onClick={() => removeItem(side, "pick", id)}
                title="Remove"
              >
                {pickIdLabel(id)} ×
              </button>
              ))}
          </div>
        )}
      </div>
    );
  };

  const renderColumn = (side: number) => {
    const abbr = teams[side];
    const pkg = pkgs[side] ?? emptyPackage();
    const roster = assets[abbr];
    const payroll = sidePayroll(side);
    const leg = legRow(side);
    const label = multi
      ? `${abbr} → ${teams[(side + 1) % teams.length]}`
      : `Team ${side === 0 ? "A" : "B"} sends`;
    return (
      <div key={`${side}-${abbr}`} className="flex-1 min-w-0 flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <label
            className="flex shrink-0 items-center gap-1.5 font-head text-[14px] font-semibold tracking-[-0.01em] text-ink"
            htmlFor={`trade-team-${side}`}
          >
            {teamColor(abbr) ? <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: teamColor(abbr) ?? undefined }} aria-hidden="true" /> : null}
            {label}
          </label>
          <div className="flex items-center gap-1">
            <select
              id={`trade-team-${side}`}
              value={abbr}
              onChange={(event) => setTeamAt(side, event.target.value)}
              className="h-7 max-w-full touch-manipulation rounded-full border border-line bg-surface px-2.5 text-meta text-ink max-md:text-base [-webkit-tap-highlight-color:transparent]"
              aria-label={`Team ${side + 1}`}
            >
              {nbaTeams.map((team) => (
                <option key={team.abbr} value={team.abbr}>
                  {team.abbr} · {team.name}
                </option>
              ))}
            </select>
            {teams.length > 2 && (
              <button
                className={`h-7 rounded-full border border-line px-2.5 text-meta text-ink-3 hover:bg-hover ${tapFeedback}`}
                onClick={() => removeTeam(side)}
                title="Remove team"
              >
                ×
              </button>
            )}
          </div>
        </div>
        {renderPackage(side)}
        {payroll && (
          <div className="rounded-card border border-line-soft bg-surface px-3 py-2 text-meta">
            <div className="flex items-baseline justify-between gap-2">
              <span className=" text-meta tracking-wider text-ink-3">
                payroll
              </span>
              <span className="">
                {money(payroll.before)} → {money(payroll.after)}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-meta text-ink-3">
              <span>out {money(payroll.out)}</span>
              <span>allowed in {money(payroll.allowed)}</span>
              {payroll.apron1 && (
                <span className="text-orange">over apron 1</span>
              )}
              {payroll.apron2 && <span className="text-red">over apron 2</span>}
            </div>
            <div className="mt-0.5 text-meta text-ink-2">{payroll.rule}</div>
            {payroll.tpeCreation && (
              <div className="mt-1 rounded-md border border-line bg-field px-2 py-1 text-meta leading-snug text-ink-2">
                <span className=" text-meta tracking-wider text-ink-3">
                  trade exception
                </span>{" "}
                {payroll.tpeCreation.copy}{" "}
                <button
                  className=" text-meta text-accent underline underline-offset-2 hover:text-ink"
                  onClick={() =>
                    setInventory((rows) => [
                      ...rows,
                      {
                        team: abbr,
                        amount: payroll.tpeCreation!.amount,
                        kind: "ordinary",
                        exactness: "scenario_derived",
                      },
                    ])
                  }
                >
                  Add to exception inventory
                </button>
              </div>
            )}
          </div>
        )}
        {leg && (
          <div className="rounded-card border border-line bg-surface px-3 py-2 text-meta shadow-hairline">
            <div className="flex items-baseline justify-between gap-2">
              <span className=" text-meta tracking-wider text-ink-3">
                matching
              </span>
              <span
                className={` text-meta ${leg.matching_ok === false ? "text-red" : leg.matching_ok === true ? "text-green" : "text-ink-3"}`}
              >
                {leg.matching_ok === false
                  ? "fails"
                  : leg.matching_ok === true
                    ? "passes"
                    : "unknown"}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-meta text-ink-3">
              {leg.outgoing != null && (
                <span>out {money(leg.outgoing / 1_000_000)}</span>
              )}
              {leg.incoming != null && (
                <span>in {money(leg.incoming / 1_000_000)}</span>
              )}
              {leg.over_apron1 && (
                <span className="text-orange">over apron 1</span>
              )}
              {leg.over_apron2 && (
                <span className="text-red">over apron 2</span>
              )}
              {leg.hard_cap && (
                <span className="text-red">hard-capped at {leg.hard_cap}</span>
              )}
            </div>
            {leg.match_rule && (
              <div className="mt-0.5 text-meta text-ink-2">
                {leg.match_rule}
              </div>
            )}
            {leg.tpe_creation && (
              <div className="mt-1 rounded-md border border-line bg-field px-2 py-1 text-meta leading-snug text-ink-2">
                <span className=" text-meta tracking-wider text-ink-3">
                  trade exception
                </span>{" "}
                {leg.tpe_creation.copy}{" "}
                <button
                  className=" text-meta text-accent underline underline-offset-2 hover:text-ink"
                  onClick={() =>
                    setInventory((rows) => [
                      ...rows,
                      {
                        team: abbr,
                        amount: leg.tpe_creation!.amount,
                        kind: "ordinary",
                        exactness: "scenario_derived",
                      },
                    ])
                  }
                >
                  Add to exception inventory
                </button>
              </div>
            )}
          </div>
        )}
        <div className="rounded-card border border-line-soft bg-surface">
          <div className="flex items-center gap-1.5 border-b border-line-soft px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.07em] text-ink-3">
            {teamColor(abbr) ? <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: teamColor(abbr) ?? undefined }} aria-hidden="true" /> : null}
            {abbr} roster{" "}
            {roster?.state === "ready" ? `· ${roster.season}` : ""}
          </div>
          <ScrollFadeRegion label={`${abbr} roster`} className="max-h-32 overflow-y-auto md:max-h-[max(18rem,52vh)]">
            {roster?.state === "loading" && (
              <div className="space-y-2 px-3 py-2" role="status" aria-label="Loading roster">
                {Array.from({ length: 8 }).map((_, i) => (
                  <Skeleton key={i} className="h-[20px]" />
                ))}
              </div>
            )}
            {roster?.state === "error" && (
              <div className="px-3 py-2 text-meta text-red">
                {roster.error}{" "}
                <button className="underline" onClick={() => loadAssets(abbr)}>
                  Try again
                </button>
              </div>
            )}
            {roster?.state === "ready" && roster.players.length === 0 && (
              <div className="px-3 py-2 text-meta text-ink-3">
                No salary records for {TRADE_SEASON}.
              </div>
            )}
            {roster?.state === "ready" &&
              roster.players.map((player) => {
              const picked = pkg.players.includes(player.name);
              return (
                <button
                  key={player.name}
                  className={`${playerButton} relative ${picked ? "bg-accent-tint text-ink" : "text-ink"}`}
                  aria-pressed={picked}
                  title={picked ? `Remove ${player.name} from the package` : `Add ${player.name} to the package`}
                  draggable
                    onDragStart={(event) => onAssetDrag(event, player.name)}
                    onClick={() =>
                      picked
                        ? removeItem(side, "player", player.name)
                        : addPlayer(side, player.name)
                    }
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Headshot
                      id={playerIds[normalizePlayerName(player.name)]}
                      name={player.name}
                      team={abbr}
                      shape="row"
                    />
                    <span className="truncate font-medium">{player.name}</span>
                  </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <DataBar value={player.salary} domain={[0, sharedMaxSalary]} anchor="right" tone="team" team={abbr} className="w-16" />
                      <span className="text-[11.5px] tabular-nums text-ink-2">
                        {money(player.salary)}
                      </span>
                      {picked ? (
                        <Check aria-hidden="true" className="size-4 text-accent-ink" />
                      ) : (
                        <Plus aria-hidden="true" className="size-4 text-ink-2" />
                      )}
                    </span>
                </button>
              );
            })}
            {roster?.state === "ready" && roster.picks.length > 0 && (
            <div className="border-t border-line-soft px-3 py-2">
              <div className="pb-1 text-[10px] font-semibold uppercase tracking-[0.07em] text-ink-3">
                Draft picks (no salary value)
              </div>
              <div className="flex flex-wrap gap-1">
                {[...roster.picks]
                  .sort((a, b) => a.year - b.year || a.round - b.round)
                  .map((pick) => {
                  const id = pickKey(pick);
                  const picked = pkg.picks.includes(id);
                  return (
                    <button
                      key={id}
                      className={`${chipButton} inline-flex items-baseline gap-1 ${picked ? "bg-accent-tint text-ink" : ""}`}
                      aria-pressed={picked}
                      draggable
                        onDragStart={(event) =>
                          onAssetDrag(event, `pick:${id}`)
                        }
                        onClick={() =>
                          picked
                            ? removeItem(side, "pick", id)
                            : addPick(side, id)
                        }
                      title={pick.summary || pickLabel(pick)}
                    >
                        <span className={`tabular-nums ${picked ? "" : "text-ink"}`}>
                          {pick.year}
                        </span>
                      <span className={pick.round === 1 && !picked ? "font-bold text-ink" : "text-ink-3"}>R{pick.round}</span>
                        {pick.orig ? (
                          <span className="text-ink-3">
                            {pick.orig}
                          </span>
                        ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          </ScrollFadeRegion>
        </div>
        <div className="mt-auto space-y-2">
        {(inventory.some((row) => row.team === abbr) ||
          manualEntry?.side === side) && (
          <div className="rounded-card border border-line bg-surface px-3 py-2 text-meta shadow-hairline">
            <div className="flex items-baseline justify-between gap-2">
              <span className=" text-meta tracking-wider text-ink-3">
                exception inventory
              </span>
              {inventory.some((row) => row.team === abbr) && (
                <span className=" text-meta text-ink-3">
                  applied to evaluation
                </span>
              )}
            </div>
            <div className="mt-1 space-y-1">
              {inventory.map(
                (row, index) =>
                  row.team === abbr && (
                    <div
                      key={index}
                      className="flex items-center justify-between gap-2 text-meta text-ink-2"
                    >
                  <span>
                        {money(row.amount / 1_000_000)} {row.kind ?? "ordinary"}{" "}
                        exception
                        <span className="ml-1 text-ink-3">
                          {exactnessLabel(row.exactness ?? "user_declared")}
                        </span>
                  </span>
                  <button
                    className=" text-meta text-ink-3 hover:text-red"
                        onClick={() =>
                          setInventory((rows) =>
                            rows.filter((_, at) => at !== index),
                          )
                        }
                    title="Remove from inventory"
                      >
                        ×
                      </button>
                </div>
                  ),
              )}
              {manualEntry?.side === side ? (
                <form
                  className="flex flex-wrap items-center gap-1.5"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const millions = Number(manualEntry.amount);
                    if (!Number.isFinite(millions) || millions <= 0) {
                      setManualEntry({ side, amount: manualEntry.amount, error: "Enter a positive exception amount in millions." });
                      return;
                    }
                    setInventory((rows) => [
                      ...rows,
                      {
                        team: abbr,
                        amount: Math.round(millions * 1_000_000),
                        kind: "ordinary",
                        exactness: "user_declared",
                      },
                    ]);
                    setManualEntry(null);
                  }}
                >
                  <input
                    autoFocus
                    className="h-6 w-20 rounded-full border border-line bg-field px-1.5 text-meta text-ink max-md:min-h-11 max-md:text-base"
                    placeholder="0.0"
                    value={manualEntry.amount}
                    onChange={(event) =>
                      setManualEntry({ side, amount: event.target.value })
                    }
                    aria-label={`${abbr} exception amount in millions`}
                    aria-invalid={manualEntry.error ? true : undefined}
                    aria-describedby={manualEntry.error ? `trade-exception-error-${side}` : undefined}
                  />
                  <span className="text-meta text-ink-3">$M</span>
                  <button
                    type="submit"
                    className=" text-meta text-accent underline underline-offset-2"
                  >
                    add
                  </button>
                  <button
                    type="button"
                    className=" text-meta text-ink-3"
                    onClick={() => setManualEntry(null)}
                  >
                    cancel
                  </button>
                  {manualEntry.error && (
                    <div id={`trade-exception-error-${side}`} role="alert" className="w-full text-meta leading-[1.35] text-red">
                      {manualEntry.error}
                    </div>
                  )}
                </form>
              ) : (
                <button
                  className=" text-meta text-ink-3 underline underline-offset-2 hover:text-accent"
                  onClick={() => setManualEntry({ side, amount: "" })}
                >
                  Add exception manually
                </button>
              )}
            </div>
          </div>
        )}
        {!inventory.some((row) => row.team === abbr) &&
          manualEntry?.side !== side && (
          <button
            className="w-full text-left text-meta text-ink-3 underline underline-offset-2 hover:text-accent px-1"
            onClick={() => setManualEntry({ side, amount: "" })}
            title="Exceptions come from your own prior constructions or manual entry; real-world inventory is not derivable from the warehouse"
          >
            No exceptions on file · Add exception manually
          </button>
        )}
        {(leg || check.state === "ok") && (
          <button
            className="w-full rounded-full border border-line bg-surface px-3.5 py-1.5 text-left text-meta text-ink-2 shadow-hairline hover:bg-field"
            onClick={() => sendToCapSheet(side)}
          >
            Send {abbr} to the working scenario → cap sheet & planner
          </button>
        )}
        </div>
      </div>
    );
  };

  const renderFillers = (side: number) => {
    if (multi || side > 1) return null;
    const sideRows =
      check.state === "ok"
        ? side === 0
          ? check.rows.team_a
          : check.rows.team_b
        : null;
    const needs = sideRows
      ? Math.max(0, sideRows.outgoing_needed - sideRows.out)
      : 0;
    const active = fillers.state !== "idle" && fillers.side === side;
    if (needs <= 0) return null;
    return (
      <div className="space-y-1">
        {needs > 0 && !active && (
          <button
            className="h-7 rounded-full border border-line bg-surface px-2.5 text-meta font-bold text-ink-2 hover:bg-hover"
            onClick={() => suggestFillers(side)}
          >
            Side {teams[side]} needs ${(needs / 1_000_000).toFixed(1)}M more
            outgoing · suggest fillers
          </button>
        )}
        {active && fillers.state === "loading" && (
          <div className="text-meta text-ink-3">Searching packages…</div>
        )}
        {active && fillers.state === "error" && (
          <div className="text-meta text-red">{fillers.error}</div>
        )}
        {active && fillers.state === "ok" && fillers.rows.length === 0 && (
          <div className="text-meta text-ink-3">No matching trade packages.</div>
        )}
        {active &&
          fillers.state === "ok" &&
          fillers.rows.map((row, index) => (
            <div
              key={index}
              className="flex items-center justify-between gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-meta"
            >
            <span className="min-w-0 truncate">
              <span className="text-ink">{row.players}</span>
                <span className="ml-2 text-meta text-ink-3">
                  {money(row.package_salary / 1_000_000)}
                  {row.legal ? "" : " · over limit"}
                </span>
            </span>
            <button
              className="h-6 shrink-0 rounded-full border border-line px-2.5 text-meta text-ink-2 hover:bg-hover"
                onClick={() =>
                  row.players
                    .split(",")
                    .map((name) => name.trim())
                    .filter(Boolean)
                    .forEach((name) => addPlayer(side, name))
                }
            >
              Add
            </button>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-3 px-4 py-4 max-md:flex-none! max-md:pb-20">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <div>
          <h1 className="text-body font-bold text-ink">Trade builder</h1>
          <div className="text-meta text-ink-2">
            {TRADE_SEASON} · salary-matching evaluation
            {multi
              ? " · rotational construction: each team's outgoing goes to the next team"
              : ""}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {pkgs.some((pkg) => pkg.players.length > 0 || pkg.picks.length > 0) && <SyncStatus state={draftSyncState} className="px-1" />}
          {teams.length < 4 && (
            <button
              className={actionButton}
              onClick={addTeam}
            >
              Add team
            </button>
          )}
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
          {exampleReady && (
            <button
              className={`h-7 rounded-full border border-accent bg-accent px-3 text-meta font-bold text-page hover:opacity-90 ${tapFeedback}`}
              onClick={loadExample}
            >
              Try an example trade
            </button>
          )}
          <button
            className={actionButton}
            onClick={loadScenario}
          >
            Load saved
          </button>
          {onAsk && (
            <button
              className={`${actionButton} disabled:opacity-40`}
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

      <div
        className={
          check.state === "idle"
            ? "px-1"
            : "rounded-card border border-line bg-surface px-3 py-2 shadow-hairline max-md:sticky max-md:top-2 max-md:z-20 max-md:max-h-36 max-md:overflow-y-auto max-md:overscroll-contain"
        }
        aria-live="polite"
        role="region"
        aria-label="Trade salary evaluation"
        tabIndex={0}
      >

        {check.state === "idle" && (
          <div className="text-meta text-ink-3">No salary in motion</div>
        )}
        {check.state === "loading" && (
          <div className="text-meta text-ink-3">
            Checking salary match and apron rules…
          </div>
        )}
        {check.state === "error" && (
          <div className="text-meta text-red" role="alert">
            {check.error}
          </div>
        )}
        {check.state === "ok" && (
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-meta">
            <span
              className={`text-body font-bold ${check.rows.legal ? "text-green" : "text-red"}`}
            >
              {check.rows.legal ? "Legal trade" : "Not legal"}
            </span>
            {check.rows.issues.map((issue, index) => (
              <span key={index} className="text-ink-2">
                {issue}
              </span>
            ))}
            <span className="ml-auto text-ink-3">
              {check.rows.disclaimer}
              {check.rows.salary_date
                ? ` · salaries as of ${check.rows.salary_date.slice(0, 10)}`
                : ""}
            </span>
          </div>
        )}
        {check.state === "ok-legs" && (
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-meta">
            <span
              className={`text-body font-bold ${check.legal === null ? "text-ink" : check.legal ? "text-green" : "text-red"}`}
            >
              {check.legal === null
                ? "Matching cannot be fully determined"
                : check.legal
                  ? "Matching passes for every team"
                  : "Matching fails for at least one team"}
            </span>
            {check.issues.map((issue, index) => (
              <span key={index} className="text-ink-2">
                {issue}
              </span>
            ))}
            {(check.disclaimer || check.salary_date) && (
              <span className="ml-auto text-ink-3">
                {check.disclaimer ?? ""}
                {check.salary_date
                  ? ` · salaries as of ${check.salary_date.slice(0, 10)}`
                  : ""}
              </span>
            )}
          </div>
        )}
        {verdictDrift && snapshot && (
          <div
            className="mt-1 rounded-lg border border-line px-2 py-1 text-meta text-ink-2"
            role="status"
          >
            Verdict changed since this scenario was pinned: was{" "}
            {snapshot.verdict ? "legal" : "not legal"}, now{" "}
            {currentVerdict ? "legal" : "not legal"} on current salaries.
          </div>
        )}
      </div>
      <div className="space-y-1">
        {renderFillers(0)}
        {renderFillers(1)}
      </div>

      <div className="flex flex-col gap-3 md:flex-row">
        {teams.map((_, index) => renderColumn(index))}
      </div>
    </div>
  );
}
