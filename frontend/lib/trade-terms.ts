import { exactMoney } from "./money";

export type TradeException = {
  team: string;
  amount: number;
  kind?: string;
  origin_year?: number;
  exactness?: string;
};

export function isTradeExceptions(value: unknown): value is TradeException[] {
  return Array.isArray(value) && value.every(row => row && typeof row.team === "string"
    && Number.isInteger(row.amount) && row.amount > 0
    && (row.kind === undefined || typeof row.kind === "string")
    && (row.origin_year === undefined || Number.isInteger(row.origin_year))
    && (row.exactness === undefined || typeof row.exactness === "string"));
}

export type TradeVerdict = {
  legal?: boolean | null;
  issues?: string[];
  possible_issues?: string[];
};

export function tradeVerdict(result: TradeVerdict) {
  return typeof result.legal === "boolean" ? result.legal : null;
}

export function sharedTradeVerdict(result: TradeVerdict) {
  const verdict = tradeVerdict(result);
  return verdict === null ? "Legality cannot be fully determined" : verdict ? "Legal under current trade rules" : "Not legal as constructed";
}

export function tradeVerdictLabel({ legal }: TradeVerdict) {
  return legal === true ? "Legal" : legal === false ? "Illegal" : "Unknown";
}

export function tradePayrollAfter(team: { payrollAfter?: number | null; payrollAfterKnown?: number | null }) {
  if (team.payrollAfter != null) return exactMoney(team.payrollAfter);
  return team.payrollAfterKnown != null ? `at least ${exactMoney(team.payrollAfterKnown)}` : "unknown";
}

export function tradeIssues(result: TradeVerdict): string[] {
  return [result.issues, result.possible_issues].flatMap(values =>
    Array.isArray(values) ? values.filter(value => typeof value === "string") : []);
}

export function tradePickLabel(pick: Record<string, unknown>) {
  const year = typeof pick.year === "number" || typeof pick.year === "string" ? pick.year : "?";
  const round = typeof pick.round === "number" || typeof pick.round === "string" ? pick.round : 1;
  const protection = typeof pick.protection === "string" && pick.protection ? ` (${pick.protection})` : "";
  return `${year} R${round}${pick.swap ? " swap" : ""}${protection}`;
}
