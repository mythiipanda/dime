import type { CheckState, PayrollReadout } from "./trade-types";
import { tradeIssues } from "@/lib/trade-terms";

export function legalVerdict(check: CheckState): boolean | null {
  if (check.state === "ok") return check.rows.legal;
  if (check.state === "ok-legs") return check.legal;
  return null;
}

export function checkIssues(check: CheckState): string[] {
  if (check.state === "ok") return tradeIssues(check.rows);
  if (check.state === "ok-legs") return check.issues;
  return [];
}

export function payrollReadout(
  check: CheckState,
  side: number,
): PayrollReadout | null {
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
}
