import datetime
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared import store

OVERRIDE_VERSION = 1

OVERRIDES = [
    {
        "player": "Julian Champagnie",
        "team": "SAS",
        "season": "2026-27",
        "kind": "correction",
        "upstream_value": 15_350_000,
        "corrected_value": 13_888_889,
        "citation": "https://www.spotrac.com/nba/san-antonio-spurs/julian-champagnie/",
        "proof": ("reported 4-year $60M extension with standard 8% escalators: "
                  "year-1 = 60000000 / (1 + 1.08 + 1.08^2 + 1.08^3) = "
                  "60000000 / 4.32 = 13888888.89; HoopsHype's 15350000 matches "
                  "no standard structure"),
        "date": "2026-11-30",
    },
    {
        "player": "Kam Jones",
        "team": "CHI",
        "season": "2026-27",
        "kind": "exemption",
        "upstream_value": 1_075_459,
        "corrected_value": None,
        "citation": "https://www.hoopsrumors.com/2026/02/contract-details-gardner-highsmith-houstan-jones-two-ways.html",
        "proof": ("second-round rookie deal; cap sheet carries 2150917 while "
                  "contracts carries exactly half (1075459) — same two-way/"
                  "promotion structural divergence class as Myron Gardner; "
                  "flagged uncertain pending reconciliation"),
        "date": "2026-12-01",
    },
    {
        "player": "Myron Gardner",
        "team": "MIA",
        "season": "2026-27",
        "kind": "exemption",
        "upstream_value": 2_150_917,
        "corrected_value": None,
        "citation": "https://www.hoopsrumors.com/2026/02/contract-details-gardner-highsmith-houstan-jones-two-ways.html",
        "proof": ("promoted from two-way 2026-02 at rest-of-season minimum; "
                  "2026-27 terms unverifiable — sources disagree "
                  "(2584539 vs 2150917) with no independent evidence; "
                  "salary flagged uncertain rather than picking a side"),
        "date": "2026-11-30",
    },
]

TABLE = "silver_contract_overrides"


def apply_overrides(con) -> dict:
    con.execute(
        f"CREATE TABLE IF NOT EXISTS {TABLE} ("
        "player VARCHAR, team VARCHAR, season VARCHAR, kind VARCHAR, "
        "upstream_value BIGINT, corrected_value BIGINT, citation VARCHAR, "
        "proof VARCHAR, override_date VARCHAR, override_version INTEGER, "
        "applied_status VARCHAR, _season VARCHAR, _source VARCHAR, "
        "_fetched_at VARCHAR, _entity VARCHAR)")
    present = {r[0] for r in con.execute(f'DESCRIBE "{TABLE}"').fetchall()}
    for col in ("_season", "_source", "_fetched_at", "_entity"):
        if col not in present:
            con.execute(f'ALTER TABLE "{TABLE}" ADD COLUMN "{col}" VARCHAR')
    con.execute(f"DELETE FROM {TABLE}")
    results = []
    for row in OVERRIDES:
        match = con.execute(
            "SELECT COUNT(*), MAX(SALARY) FROM silver_contracts "
            "WHERE PLAYER_NAME = ? AND TEAM = ? AND _season = ?",
            [row["player"], row["team"], row["season"]]).fetchone()
        if not match[0]:
            status = "absent"
        elif row["kind"] == "correction":
            current = con.execute(
                "SELECT SALARY FROM silver_contracts "
                "WHERE PLAYER_NAME = ? AND TEAM = ? AND _season = ? "
                "LIMIT 1",
                [row["player"], row["team"], row["season"]]).fetchone()[0]
            if current == row["corrected_value"]:
                status = "applied"
            elif current == row["upstream_value"]:
                con.execute(
                    "UPDATE silver_contracts SET SALARY = ? "
                    "WHERE PLAYER_NAME = ? AND TEAM = ? AND _season = ?",
                    [row["corrected_value"], row["player"], row["team"],
                     row["season"]])
                status = "applied"
            else:
                status = "stale"
        else:
            current = con.execute(
                "SELECT SALARY FROM silver_contracts "
                "WHERE PLAYER_NAME = ? AND TEAM = ? AND _season = ? "
                "LIMIT 1",
                [row["player"], row["team"], row["season"]]).fetchone()[0]
            status = "documented" if current == row["upstream_value"] else "stale"
        con.execute(
            f"INSERT INTO {TABLE} (player, team, season, kind, "
            "upstream_value, corrected_value, citation, proof, "
            "override_date, override_version, applied_status, _season, "
            "_source, _fetched_at, _entity) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [row["player"], row["team"], row["season"], row["kind"],
             row["upstream_value"], row["corrected_value"], row["citation"],
             row["proof"], row["date"], OVERRIDE_VERSION, status,
             row["season"], "manual-override",
             datetime.datetime.now(datetime.timezone.utc).isoformat(),
             f"player:{row['player']}"])
        results.append((row["player"], row["kind"], status))
    return {"rows": len(OVERRIDES), "results": results}


def main() -> int:
    con = store.connect(read_only=False)
    outcome = apply_overrides(con)
    con.close()
    for player, kind, status in outcome["results"]:
        print(f"override {player}: {kind} {status}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
