import type { ScenarioMove } from "@/lib/capsheet-fixture";
import type { DimeArtifact } from "@/lib/dime-stream";
import { listBoards } from "@/lib/boards";
import type {
  Assets,
  CheckState,
  Package,
  ScenarioSnapshot,
  TpeRow,
} from "./trade-types";
import { TRADE_SEASON } from "./trade-utils";
import { tradePickLabel } from "@/lib/trade-terms";
import { tradeLegs } from "./hydrate";
import { checkIssues, legalVerdict } from "./check-utils";

function tradeResults(check: CheckState) {
  if (check.state !== "ok" && check.state !== "ok-legs") return {};
  const asOf = check.state === "ok" ? check.rows.salary_date : check.salary_date;
  const rows = check.state === "ok"
    ? [check.rows.team_a, check.rows.team_b].map((side, index) => ({
        team: side.team, outgoing: side.out, incoming: index ? check.rows.team_a.out : check.rows.team_b.out,
        allowed_incoming: side.allowed_in, payroll_after: side.payroll_after, payroll_after_known: side.payroll_after_known,
      }))
    : check.rows.map(({ team, outgoing, incoming, allowed_incoming, payroll_after, payroll_after_known, tpe_used }) => ({
        team, outgoing, incoming, allowed_incoming, payroll_after, payroll_after_known, tpe_used,
      }));
  return {
    legal: legalVerdict(check), issues: checkIssues(check),
    ...(asOf ? { as_of: asOf } : {}),
    ...(rows.length ? { rows, source: check.state === "ok" ? "get_trade_check" : "get_trade_legality" } : {}),
  };
}

export function buildTradeContext(
  teams: string[],
  pkgs: Package[],
  check: CheckState,
  season: string,
  tpes: TpeRow[],
): import("@/lib/view-context").ViewContext {
  return {
    kind: "trade",
    summary: `${teams.join(" ↔ ")} trade, ${season}`,
    entities: {
      teams,
      season,
      legs: tradeLegs(teams, pkgs),
      ...(tpes.length ? { tpes } : {}),
      ...tradeResults(check),
    },
  };
}

export function buildAskText(
  teams: string[],
  pkgs: Package[],
  check: CheckState,
  season = TRADE_SEASON,
  tpes: TpeRow[] = [],
): string {
  const parts = tradeLegs(teams, pkgs).map(leg => {
    const assets = [...leg.players, ...leg.picks.map(tradePickLabel)];
    return `${leg.from} sends ${assets.join(", ") || "nothing"} to ${leg.to}`;
  });
  for (const tpe of tpes) parts.push(`${tpe.team} uses a $${tpe.amount.toLocaleString("en-US")} trade exception`);
  const legal = legalVerdict(check);
  const verdict = check.state !== "ok" && check.state !== "ok-legs" ? "not checked"
    : legal === null ? "legality unresolved" : legal ? "legal" : "not legal";
  const issues = checkIssues(check).join(" ").replace(/[.!?]+$/, "");
  return `Evaluate this proposed ${teams.length}-team trade for ${season}: ${parts.join("; ")}. Trade check says: ${verdict}.${issues ? ` Issues: ${issues}.` : ""} Grade the basketball fit and value for every side.`;
}

export function buildPinArtifact(
  teams: string[],
  pkgs: Package[],
  assets: Record<string, Assets>,
  check: CheckState,
  useLegs: boolean,
  season: string,
  tpes: TpeRow[],
): DimeArtifact {
  const rows: (string | number)[][] = [];
  for (const leg of tradeLegs(teams, pkgs)) {
    const roster = assets[leg.from];
    const direction = `${leg.from} → ${leg.to}`;
    for (const name of leg.players) {
      const salary =
        roster?.state === "ready"
          ? roster.players.find((player) => player.name === name)?.salary
          : undefined;
      rows.push([direction, name, salary ?? "", "player"]);
    }
    for (const pick of leg.picks)
      rows.push([
        direction,
        tradePickLabel(pick),
        "",
        "draft pick (not in salary match)",
      ]);
  }
  for (const tpe of tpes) rows.push([tpe.team, "Trade exception", tpe.amount / 1_000_000, tpe.kind ?? "ordinary"]);
  const legal = legalVerdict(check);
  const issueText = checkIssues(check).join(" ");
  rows.push([
    "verdict",
    legal === null ? "unresolved" : legal ? "legal" : "not legal",
    "",
    issueText,
  ]);
  return {
    kind: "table",
    title: `${teams.join(" ↔ ")} trade, ${season}`,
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
      capability: useLegs ? "get_trade_legality" : "get_trade_check",
      season,
      asOf:
        check.state === "ok"
          ? check.rows.salary_date
          : check.state === "ok-legs"
            ? check.salary_date
            : undefined,
    },
  };
}

export function buildScenarioArtifact(
  teams: string[],
  pkgs: Package[],
  check: CheckState,
  season = TRADE_SEASON,
  tpes: TpeRow[] = [],
): DimeArtifact {
  const legal = legalVerdict(check);
  return {
    kind: "trade_scenario",
    title: `${teams.join(" ↔ ")} scenario, ${season}`,
    teams: teams.slice(),
    packages: pkgs,
    season,
    ...(tpes.length ? { tpes } : {}),
    verdict: legal,
    issues: checkIssues(check),
    ...(check.state === "ok" || check.state === "ok-legs" ? {
      provenance: {
        origin: "warehouse", liveSources: [], season,
        capability: check.state === "ok-legs" ? "get_trade_legality" : "get_trade_check",
        asOf: check.state === "ok-legs" ? check.salary_date : check.rows.salary_date,
      },
    } : {}),
  } as unknown as DimeArtifact;
}

type SavedScenario = {
  teams: string[];
  packages: Package[];
  season: string;
  verdict: boolean | null;
  tpes?: TpeRow[];
  title: string;
  boardTitle: string;
};

export function findSavedScenario(): SavedScenario | null {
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
    const carried = (artifact as unknown as { tpes?: TpeRow[] }).tpes;
    return {
      teams: artifact.teams.slice(),
      packages: artifact.packages.map((pkg) => ({
        players: (pkg.players ?? []).slice(),
        picks: (pkg.picks ?? []).slice(),
        destinations: pkg.destinations,
      })),
      season: artifact.season,
      verdict: artifact.verdict ?? null,
      tpes: Array.isArray(carried)
        ? carried.filter(
            (row) =>
              row &&
              typeof row.team === "string" &&
              typeof row.amount === "number",
          )
        : undefined,
      title: pin.artifact.title,
      boardTitle: board.title,
    };
  }
  return null;
}

export function buildCapMoves(
  teams: string[],
  pkgs: Package[],
  assets: Record<string, Assets>,
  teamIndex: number,
  group: string,
): { team: string; moves: ScenarioMove[]; partners: string } | null {
  const team = teams[teamIndex];
  const outgoing = pkgs[teamIndex]?.players ?? [];
  const incoming = tradeLegs(teams, pkgs).filter(leg => leg.to === team)
    .flatMap(leg => leg.players.map(name => ({ name, owner: teams.indexOf(leg.from) })));
  if (!outgoing.length && !incoming.length) return null;
  const salaryOf = (name: string, ownerIndex: number): number | undefined => {
    const roster = assets[teams[ownerIndex]];
    return roster?.state === "ready"
      ? roster.players.find((player) => player.name === name)?.contract?.salaryDollars
      : undefined;
  };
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
    ...incoming.map(({ name, owner }) => {
      const amount = salaryOf(name, owner);
      return {
        kind: "trade_in" as const,
        player: name,
        group,
        ...(amount ? { amount } : {}),
      };
    }),
  ];
  const partners = teams
    .filter((_, index) => index !== teamIndex)
    .join(" ↔ ");
  return { team, moves, partners };
}
