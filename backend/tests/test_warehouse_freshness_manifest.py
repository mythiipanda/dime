import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

pytestmark = [pytest.mark.canonical_warehouse]

KNOWN_VIOLATIONS = {
    "silver_advanced": {"stale"},
    "silver_contracts": {"stale"},
    "silver_transactions": {"stale"},
    "silver_games_missed": {"missing_in_progress_season"},
    "silver_wowy_derived": {"missing_in_progress_season"},
}

CORE_TABLES = (
    "silver_boxscores",
    "silver_stints",
    "silver_lineups",
    "silver_hist_lineups",
    "silver_injury_entries",
    "silver_games_missed",
    "silver_scoreboard",
    "silver_schedule",
    "silver_standings",
)


@pytest.fixture()
def manifest(canonical_warehouse):
    from warehouse_freshness_manifest import collect_manifest
    return collect_manifest(canonical_warehouse)


def test_manifest_structure(manifest):
    assert manifest["schema_version"] == 1
    assert manifest["freshness_rules_loaded"], (
        "FRESHNESS_RULES import failed; stale/coverage evaluation silently degraded")
    assert manifest["as_of"], "warehouse has no parseable _fetched_at timestamps"
    assert manifest["current_season"] == "2026-27"
    assert manifest["table_count"] >= 70


def test_core_tables_present_and_described(manifest):
    tables = manifest["tables"]
    for name in CORE_TABLES:
        assert name in tables, f"{name} missing from manifest"
        entry = tables[name]
        assert entry["row_count"] > 0, f"{name} empty"
        assert entry["seasons"], f"{name} has no season tagging"
        assert entry["freshness_rule"] != "unknown", f"{name} lacks a freshness rule"


def test_season_counts_sum_to_row_count(manifest):
    for name, entry in manifest["tables"].items():
        if entry["seasons"]:
            total = sum(entry["seasons"].values())
            assert total == entry["row_count"], (
                f"{name}: season counts {total} disagree with row count {entry['row_count']}")


def test_stints_and_lineups_coverage_recorded(manifest):
    stints = manifest["tables"]["silver_stints"]
    assert "2025-26" in stints["seasons"]
    lineups = manifest["tables"]["silver_lineups"]
    assert "2026-27" in lineups["seasons"]


def test_no_violations_beyond_known_set(manifest):
    violations = manifest["violations"]
    unexpected = {
        table: sorted(set(v) - KNOWN_VIOLATIONS.get(table, set()))
        for table, v in violations.items()
    }
    unexpected = {t: v for t, v in unexpected.items() if v}
    assert not unexpected, (
        f"new warehouse freshness/coverage violations beyond the known set: {unexpected}")


def test_manifest_emits_valid_json(manifest, tmp_path):
    import json
    payload = json.dumps(manifest, sort_keys=True)
    reloaded = json.loads(payload)
    assert reloaded["table_count"] == manifest["table_count"]
