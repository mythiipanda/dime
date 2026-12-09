from typing import Any

TPE_ELECTION_POLICY_VERSION = "v1"
TPE_ELECTION_KEY_FIELDS = (
    "violation_cost",
    "hard_cap_cost",
    "subset_size",
    "total_amount",
    "identity",
    "combo",
)
TPE_PRIOR_YEAR_CAUSE_WEIGHT = 2
TPE_SNT_CAUSE_WEIGHT = 1


def _tpe_election_key(rows: list[dict[str, Any]], payroll_after: int,
                      lines: dict[str, Any]) -> tuple[Any, ...]:
    prior = any(item["status"] == "prior_year" for item in rows)
    snt = any(item["kind"] == "sign_and_trade" for item in rows)
    violation_cost = (
        (TPE_PRIOR_YEAR_CAUSE_WEIGHT
         if prior and payroll_after > lines["apron1"] else 0)
        + (TPE_SNT_CAUSE_WEIGHT
           if snt and payroll_after > lines["apron2"] else 0))
    hard_cap_cost = ((TPE_PRIOR_YEAR_CAUSE_WEIGHT if prior else 0)
                     + (TPE_SNT_CAUSE_WEIGHT if snt else 0))
    identity = sorted((int(item["amount"]), str(item["kind"]),
                       str(item["status"]), int(item["origin_year"]))
                      for item in rows)
    parts = {"violation_cost": violation_cost,
             "hard_cap_cost": hard_cap_cost,
             "subset_size": len(rows),
             "total_amount": sum(int(item["amount"]) for item in rows),
             "identity": identity}
    return tuple(parts[field] for field in TPE_ELECTION_KEY_FIELDS
                 if field != "combo")
