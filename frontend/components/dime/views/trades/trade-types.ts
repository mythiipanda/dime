export type RosterPlayer = {
  name: string;
  salary: number;
  contract?: {
    years: number;
    remainingSalary: number;
    salaryDollars?: number;
  };
};

export type Pick = {
  year: number;
  round: number;
  orig: string;
  protection: string | null;
  conditional: boolean;
  swap?: boolean;
  summary: string;
};

export type Assets =
  | { state: "loading" }
  | {
      state: "ready";
      players: RosterPlayer[];
      picks: Pick[];
      source: string;
      season: string;
    }
  | { state: "error"; error: string };

export type TradeSideRows = {
  team: string;
  out: number;
  players: string[];
  payroll: number | null;
  payroll_after?: number | null;
  payroll_known?: number | null;
  payroll_after_known?: number | null;
  amount_unknown?: boolean;
  allowed_in: number;
  match_rule: string;
  outgoing_needed: number;
  over_apron1: boolean;
  over_apron2: boolean | null;
  tpe_creation?: {
    amount: number;
    expiry: string;
    condition: string;
    copy: string;
  } | null;
};

type TradeRuleCheck = { rule: string; checked: boolean };

export type TradeCheckRows = {
  legal: boolean | null;
  issues: string[];
  checks?: TradeRuleCheck[];
  possible_issues?: string[];
  team_a: TradeSideRows;
  team_b: TradeSideRows;
  disclaimer: string;
  salary_date?: string;
};

export type LegTeamRows = {
  team: string;
  incoming?: number;
  outgoing?: number;
  payroll_before?: number | null;
  payroll_before_known?: number | null;
  payroll_after?: number | null;
  payroll_after_known?: number | null;
  tpe_used?: number;
  matching_ok?: boolean | null;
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

export type TpeRow = import("@/lib/trade-terms").TradeException;

export type LegsResponse = import("@/lib/trade-terms").TradeVerdict & {
  rows?: LegTeamRows[];
  checks?: TradeRuleCheck[];
  meta?: {
    disclaimer?: string;
    salary_date?: string;
    rules?: unknown;
    cap_lines?: unknown;
    cap_lines_projected?: boolean;
  };
  error?: string;
  ok?: boolean;
};

export type TradeCapLines = {
  cap: number;
  tax: number;
  apron1: number;
  apron2: number;
};

type CheckEvaluationFrame = {
  capLines?: TradeCapLines;
  capLinesProjected?: boolean;
  checkedAt?: string;
};

export type CheckState =
  | ({ state: "idle" } & CheckEvaluationFrame)
  | ({ state: "loading" } & CheckEvaluationFrame)
  | ({ state: "ok"; rows: TradeCheckRows } & CheckEvaluationFrame)
  | ({
      state: "ok-legs";
      rows: LegTeamRows[];
      checks?: TradeRuleCheck[];
      disclaimer: string;
      salary_date?: string;
      legal: boolean | null;
      issues: string[];
    } & CheckEvaluationFrame)
  | ({ state: "error"; error: string } & CheckEvaluationFrame);

export type PartnerRow = {
  team: string;
  players: string;
  package_salary: number;
  legal: boolean;
  match_rule?: string;
};

export type FillersState =
  | { state: "idle" }
  | { state: "loading"; side: number }
  | { state: "ok"; side: number; rows: PartnerRow[] }
  | { state: "error"; side: number; error: string };

export type Package = {
  players: string[];
  picks: string[];
  destinations?: { to: string; players: string[]; picks: string[] }[];
};

export type ScenarioSnapshot = {
  teams: string[];
  packages: Package[];
  season: string;
  verdict: boolean | null;
};

export type ManualEntry = {
  side: number;
  amount: string;
  error?: string;
};

export type PayrollReadout = {
  before: number;
  after: number;
  beforeFloor: boolean;
  afterFloor: boolean;
  out: number;
  allowed: number;
  rule: string;
  needed: number;
  apron1: boolean;
  apron2: boolean;
  tpeCreation: {
    amount: number;
    expiry: string;
    condition: string;
    copy: string;
  } | null;
};
