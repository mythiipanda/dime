import { BACKEND } from "./chat";
import { apiPath } from "./api";

export interface CapLines {
  cap: number;
  tax: number;
  apron1: number;
  apron2: number;
  projected: boolean;
  exact: boolean;
  source?: string | null;
}

export interface ComponentCoverage {
  status?: string;
  true_zero?: boolean;
  detail?: string | null;
}

export interface ExceptionMechanism {
  amount: number;
  money_unit: string;
  max_years: number;
  label: string;
  status: string;
  detail: string;
  hard_cap?: string | null;
  amount_basis?: string | null;
}

export interface ExpiringContract {
  player: string;
  fa_type: string;
  prior_salary: number | null;
  cap_hold_estimate: number | null;
  money_unit: string;
}

export interface LeagueCapTeam {
  team: string;
  team_name: string;
  ok: boolean;
  error?: string;
  payroll?: number;
  roster_payroll?: number;
  dead_money?: number;
  cap_holds?: number;
  incomplete_roster_charges?: number;
  pending_option?: number;
  cap_room?: number;
  tax_room?: number;
  room_under_apron1?: number;
  room_under_apron2?: number;
  over_cap?: boolean;
  over_tax?: boolean;
  over_apron1?: boolean;
  over_apron2?: boolean;
  cap_status?: string;
  payroll_rank?: number | null;
  component_status?: {
    status: string;
    incomplete_components: string[];
    coverage: Record<string, ComponentCoverage>;
  };
  exceptions?: {
    operating_mode: string;
    usage_ledger_status: string;
    usage_detail: string;
    mechanisms: Record<string, ExceptionMechanism>;
  };
  active_tpes: {
    status: string;
    rows: unknown[];
    count: number;
    detail: string;
    source: string;
  };
  expiring_contracts: {
    status: string;
    detail?: string | null;
    fa_year: number | null;
    rows: ExpiringContract[];
    count: number;
    type_counts: Record<string, number>;
    known_salary_total: number;
    unknown_salary_count: number;
    true_zero: boolean;
    source: string;
    as_of?: string | null;
  };
  cap_lines?: CapLines;
  salary_proxy?: {
    basis?: string | null;
    ats_exact?: boolean | null;
    missing_inputs: string[];
  };
  source?: string | null;
  salary_date?: string | null;
}

export interface LeagueCapExplorerResponse {
  ok: boolean;
  error?: string;
  season: string;
  rows: LeagueCapTeam[];
  team_count: number;
  money_unit: string;
  lines: CapLines | null;
  meta: {
    basis?: string;
    expiring_source?: string;
    tpe_inventory_status?: string;
    exception_usage_status?: string;
    missing_teams?: { team?: string; error?: string }[];
  };
}

export async function getLeagueCapExplorer(
  season = "2026-27",
): Promise<LeagueCapExplorerResponse> {
  const res = await fetch(
    `${BACKEND}${apiPath(`/cap/league?season=${encodeURIComponent(season)}`)}`,
  );
  if (!res.ok) throw new Error(`league cap explorer failed: ${res.status}`);
  const data = (await res.json()) as LeagueCapExplorerResponse;
  if (!data.ok)
    throw new Error(data.error || "league cap explorer unavailable");
  return data;
}

export function moneyCompact(value?: number | null): string {
  if (value == null || Number.isNaN(value)) return "—";
  const sign = value < 0 ? "−" : "";
  const absolute = Math.abs(value);
  if (absolute >= 1_000_000)
    return `${sign}$${(absolute / 1_000_000).toFixed(1)}M`;
  if (absolute >= 1_000) return `${sign}$${Math.round(absolute / 1_000)}K`;
  return `${sign}$${absolute}`;
}

export function moneyExact(value?: number | null): string {
  if (value == null || Number.isNaN(value)) return "—";
  return `${value < 0 ? "−" : ""}$${Math.abs(value).toLocaleString("en-US")}`;
}

export function moneySignedCompact(value?: number | null): string {
  if (value == null || Number.isNaN(value)) return "—";
  if (value < 0) return moneyCompact(value);
  if (value > 0) return `+${moneyCompact(value)}`;
  return moneyCompact(value);
}

export function capStatusLabel(value?: string): string {
  const labels: Record<string, string> = {
    below_cap: "Below cap",
    over_cap: "Over cap",
    over_tax: "Taxpayer",
    over_first_apron: "First apron",
    over_second_apron: "Second apron",
  };
  return labels[value || ""] || "Unavailable";
}

export function exceptionShortLabel(key: string): string {
  const labels: Record<string, string> = {
    ntmle: "NTMLE",
    tmle: "TMLE",
    bae: "BAE",
    room_exception: "Room",
  };
  return labels[key] || key;
}
