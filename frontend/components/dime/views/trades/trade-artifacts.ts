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
import { emptyPackage, TRADE_SEASON } from "./trade-utils";
import { pickIdLabel } from "./pick-utils";
import { checkIssues, legalVerdict } from "./check-utils";

function packageSummary(pkg: Package): string {
  const names = pkg.players.slice();
  if (pkg.picks.length > 0)
    names.push(
      `${pkg.picks.length} pick${pkg.picks.length === 1 ? "" : "s"}`,
    );
  return names.length ? names.join(", ") : "nothing";
}

export function buildTradeContext(
  teams: string[],
  pkgs: Package[],
  check: CheckState,
): import("@/lib/view-context").ViewContext {
  const legal = legalVerdict(check);
  const issues = checkIssues(check);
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
}

export function buildAskText(
  teams: string[],
  pkgs: Package[],
  check: CheckState,
): string {
  const parts = teams.map(
    (team, index) => `${team} sends ${packageSummary(pkgs[index] ?? emptyPackage())}`,
  );
  let verdict = "not checked";
  let issues = "";
  if (check.state === "ok") {
    verdict = check.rows.legal ? "legal" : "not legal";
    issues =
      check.rows.issues.length > 0
        ? ` Issues: ${check.rows.issues.join(" ").replace(/[.!?]+$/, "")}.`
        : "";
  } else if (check.state === "ok-legs") {
    verdict =
      check.legal === null
        ? "legality unresolved"
        : check.legal
          ? "legal"
          : "not legal";
    issues =
      check.issues.length > 0 ? ` Issues: ${check.issues.join(" ").replace(/[.!?]+$/, "")}.` : "";
  }
  return `Evaluate this proposed ${teams.length}-team trade for ${TRADE_SEASON}: ${parts.join("; ")}. Salary check says: ${verdict}.${issues} Grade the basketball fit and value for every side.`;
}

export function buildPinArtifact(
  teams: string[],
  pkgs: Package[],
  assets: Record<string, Assets>,
  check: CheckState,
  multi: boolean,
): DimeArtifact {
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
}

export function buildScenarioArtifact(
  teams: string[],
  pkgs: Package[],
  check: CheckState,
): DimeArtifact {
  const legal = legalVerdict(check);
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
  const incomingIndex = (teamIndex + teams.length - 1) % teams.length;
  const incoming = pkgs[incomingIndex]?.players ?? [];
  if (!outgoing.length && !incoming.length) return null;
  const salaryOf = (name: string, ownerIndex: number): number | undefined => {
    const roster = assets[teams[ownerIndex]];
    return roster?.state === "ready"
      ? roster.players.find((player) => player.name === name)?.salary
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
  const partners = teams
    .filter((_, index) => index !== teamIndex)
    .join(" ↔ ");
  return { team, moves, partners };
}
