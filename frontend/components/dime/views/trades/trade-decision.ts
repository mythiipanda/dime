import { exactMoney } from "@/lib/money";
import type { Evidence } from "@/lib/notebook-evidence";
import { tradeVerdictLabel } from "@/lib/trade-terms";
import { checkIssues, legalVerdict } from "./check-utils";
import { tradePackageLegs } from "./hydrate";
import { pickIdLabel, pickLabel } from "./pick-utils";
import type { Assets, CheckState, Package, TpeRow } from "./trade-types";

export type TradeDraft = { teams: string[]; pkgs: Package[]; season: string; inventory: TpeRow[] };
type DecisionRow = { label: string; values: [string, string, string]; numeric?: boolean };

function payroll(amount?: number | null, floor?: number | null) {
  if (Number.isFinite(amount)) return exactMoney(amount);
  return Number.isFinite(floor) ? `At least ${exactMoney(floor)}` : "—";
}

function tradeTerms(draft: TradeDraft) {
  const legs = tradePackageLegs(draft.teams, draft.pkgs);
  const moves = (kind: "players" | "picks") => legs.flatMap(leg => {
    const terms = kind === "players" ? leg.players.slice() : leg.picks.map(pickIdLabel);
    return terms.length ? [`${leg.from} → ${leg.to} · ${terms.sort().join(", ")}`] : [];
  }).sort().join("\n");
  const exceptions = draft.inventory.map(tpe =>
    [tpe.team, exactMoney(tpe.amount), tpe.kind, tpe.origin_year, tpe.exactness?.replaceAll("_", " ")].filter(Boolean).join(" · ")
  ).sort().join("\n");
  return { players: moves("players"), picks: moves("picks"), exceptions };
}

export function tradeAlternative(draft: TradeDraft, check: CheckState, assets: Assets | undefined, team: string) {
  if (!draft.teams.includes(team) || (check.state !== "ok" && check.state !== "ok-legs")) return null;
  const result = check.state === "ok" ? check.rows : check;
  const side = "team_a" in result
    ? [result.team_a, result.team_b].find(row => row.team === team)
    : result.rows.find(row => row.team === team);
  if (!side) return null;
  const before = "payroll" in side
    ? payroll(side.payroll, side.payroll_known)
    : payroll(side.payroll_before, side.payroll_before_known);
  const after = payroll(side.payroll_after, side.payroll_after_known);
  const checks = Array.isArray(result.checks) ? result.checks : [];
  const rules = (checked: boolean) => checks.filter(item => item?.checked === checked).map(item => item.rule).join(", ");
  const roster = assets?.state === "ready" && assets.season === draft.season ? assets : undefined;
  const date = result.salary_date?.slice(0, 10);
  const source = check.state === "ok" ? "Salary check" : "Trade legality";
  const issues = [...new Set([...checkIssues(check), ...("issues" in side ? side.issues ?? [] : [])])];
  return {
    draft, team, roster, before, after, date,
    checkedAt: check.checkedAt,
    ...tradeTerms(draft),
    verdict: legalVerdict(check),
    matching: side.match_rule || "—",
    issues: issues.join("\n"),
    checked: rules(true),
    skipped: rules(false),
    disclaimer: result.disclaimer,
    source: date ? `${source} · Salaries as of ${date}` : source,
  };
}

export type TradeAlternative = NonNullable<ReturnType<typeof tradeAlternative>>;

export function comparisonProblem(a: TradeAlternative, b: TradeAlternative) {
  if (a.team !== b.team || a.draft.season !== b.draft.season) return `Use ${a.team} in ${a.draft.season} for both trades.`;
  if ((a.date && b.date && a.date !== b.date) || (a.before !== "—" && b.before !== "—" && a.before !== b.before)) {
    return "The starting payroll changed. Start a new comparison.";
  }
  if (a.players === b.players && a.picks === b.picks && a.exceptions === b.exceptions) {
    return "Change a player, pick or exception to compare two trades.";
  }
  return null;
}

export function decisionRows(a: TradeAlternative, b: TradeAlternative) {
  const roster = a.roster ?? b.roster;
  const players = roster?.players.map(player => player.name);
  const picks = roster?.picks.map(pickLabel);
  const hasPicks = picks?.length || roster?.source.includes("silver_future_picks");
  const rows: DecisionRow[] = [];
  function row(label: string, current: string, value: (trade: TradeAlternative) => string, numeric = false) {
    rows.push({ label, values: [current, value(a), value(b)], numeric });
  }
  row("Payroll", a.before !== "—" ? a.before : b.before, trade => trade.after, true);
  row("Trade check", "No trade", trade => tradeVerdictLabel({ legal: trade.verdict }));
  row("Players", players?.length ? [`${players.length} listed`, ...players].join("\n") : "—", trade => trade.players || "No players moved");
  row("Draft picks", hasPicks && picks ? [`${picks.length} listed`, ...picks].join("\n") : "—", trade => trade.picks || "No picks moved");
  if (a.exceptions || b.exceptions) row("Exceptions offered", "—", trade => trade.exceptions || "None entered");
  row("Issues and uncertainties", "—", trade => trade.issues || (trade.verdict === true ? "None reported" : "—"));
  row("Matching rule", "—", trade => trade.matching);
  if (a.checked || b.checked) row("Rules checked", "—", trade => trade.checked || "—");
  if (a.skipped || b.skipped) row("Not checked", "—", trade => trade.skipped || "—");
  row("Source", roster?.source ?? "—", trade => trade.source);
  if (a.checkedAt || b.checkedAt) row("Last checked", "—", trade => trade.checkedAt ? `${trade.checkedAt.slice(0, 16).replace("T", " ")} UTC` : "—");
  if (a.disclaimer || b.disclaimer) row("Limits", "—", trade => trade.disclaimer || "—");
  return rows;
}

export function decisionEvidence(a: TradeAlternative, b: TradeAlternative, notes: [string, string]): Evidence {
  const rows = decisionRows(a, b);
  const title = `${a.team} trade comparison, ${a.draft.season}`;
  const sections = ["Current roster", "Trade A", "Trade B"].map((label, index) => {
    const assumption = notes[index - 1]?.trim();
    const lines = rows.flatMap(row => {
      const value = row.values[index];
      return value === "—" ? [] : [`${row.label} · ${value.replaceAll("\n", index ? "  \n" : ", ")}`];
    });
    return [`**${label}**`, ...(assumption ? [`Assumption · ${assumption}`] : []), ...lines].join("  \n");
  });
  return { title, origin: "Trade builder", body: [title, ...sections].join("\n\n") };
}
