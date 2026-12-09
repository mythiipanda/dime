import sys

import duckdb
import pytest

from shared.sources.cba_article_vii import (
    CBA_ARTICLE_VII,
    CBA_ARTICLE_VII_SEASONS,
    validate_cba_article_vii,
)
from shared.tools.league.cap_lines import _coerce_lines, resolve_cap_lines


class _FakeCon:
    def __init__(self, tables):
        self.tables = tables

    def execute(self, sql, params=None):
        class _Result:
            def __init__(self, rows):
                self.rows = rows

            def fetchall(self):
                return list(self.rows)

        for table, rows in self.tables.items():
            if table in sql:
                return _Result(rows)
        return _Result([])


VALID_LINES = (140_588_000, 170_814_000, 178_132_000, 188_931_000)


def test_coerce_lines_accepts_valid_ordering():
    lines = _coerce_lines(*VALID_LINES)
    assert lines == dict(zip(("cap", "tax", "apron1", "apron2"), VALID_LINES))


@pytest.mark.parametrize("mutated", [
    (170_814_000, 140_588_000, 178_132_000, 188_931_000),
    (140_588_000, 178_132_000, 170_814_000, 188_931_000),
    (140_588_000, 170_814_000, 188_931_000, 178_132_000),
    (178_132_000, 170_814_000, 140_588_000, 188_931_000),
    (140_588_000, 170_814_000, 178_132_000, 178_132_000),
    (170_814_000, 170_814_000, 178_132_000, 188_931_000),
    (140_588_000, 170_814_000, 178_132_000, 0),
    (140_588_000, 170_814_000, 178_132_000, -5),
])
def test_coerce_lines_rejects_permutation_and_ordering_mutations(mutated):
    assert _coerce_lines(*mutated) is None


def test_resolve_cap_lines_fails_closed_on_ordering_mutation():
    mutated = (VALID_LINES[1], VALID_LINES[0], VALID_LINES[2], VALID_LINES[3])
    con = _FakeCon({
        "silver_cap_history": [("2024-25", *mutated)],
    })
    resolved = resolve_cap_lines(con, "2024-25")
    assert resolved["ok"] is True
    assert resolved["lines"]["cap"] == VALID_LINES[0]


def test_resolve_cap_lines_rejects_when_only_source_is_mutated():
    mutated = (VALID_LINES[3], VALID_LINES[2], VALID_LINES[1], VALID_LINES[0])
    con = _FakeCon({
        "silver_cap_history": [],
        "silver_cap_room": [("2033-34", *mutated)],
    })
    resolved = resolve_cap_lines(con, "2033-34")
    assert resolved["ok"] is False
    assert resolved["lines"] is None


def test_resolve_cap_lines_exact_warehouse_row_accepted():
    con = _FakeCon({
        "silver_cap_history": [("2024-25", *VALID_LINES)],
    })
    resolved = resolve_cap_lines(con, "2024-25")
    assert resolved["ok"] is True
    assert resolved["exact"] is True


def test_article_vii_validation_passes_on_shipped_constants():
    assert validate_cba_article_vii() == []


@pytest.mark.parametrize("key", ["ntmle", "tmle", "bae", "room_exception"])
@pytest.mark.parametrize("delta", [1, -1])
def test_article_vii_plus_minus_one_exception_mutation_detected(key, delta):
    mutated = {season: dict(row) for season, row in CBA_ARTICLE_VII.items()}
    mutated["2025-26"][key] += delta
    problems = validate_cba_article_vii(mutated)
    assert problems, f"±$1 mutation on {key} must be rejected"


EXPECTED_ARTICLE_VII_LINES = {
    "2023-24": (136_021_000, 165_294_000, 172_346_000, 182_794_000),
    "2024-25": (140_588_000, 170_814_000, 178_132_000, 188_931_000),
    "2025-26": (154_647_000, 187_895_000, 195_945_000, 207_824_000),
    "2026-27": (164_961_000, 200_428_000, 209_015_000, 221_686_000),
}


@pytest.mark.parametrize("season", CBA_ARTICLE_VII_SEASONS)
def test_article_vii_cap_line_constants_exact(season):
    row = CBA_ARTICLE_VII[season]
    actual = (row["cap"], row["tax"], row["apron1"], row["apron2"])
    assert actual == EXPECTED_ARTICLE_VII_LINES[season], (
        "any ±$1 mutation on the cap-line constants must fail this exact regression")


@pytest.mark.parametrize("season", CBA_ARTICLE_VII_SEASONS)
def test_article_vii_permutation_mutation_detected(season):
    mutated = {s: dict(row) for s, row in CBA_ARTICLE_VII.items()}
    row = mutated[season]
    row["cap"], row["apron2"] = row["apron2"], row["cap"]
    assert validate_cba_article_vii(mutated)


def test_article_vii_nonpositive_mutation_detected():
    mutated = {s: dict(row) for s, row in CBA_ARTICLE_VII.items()}
    mutated["2024-25"]["tax"] = 0
    assert validate_cba_article_vii(mutated)


def _build_cap_warehouse(path, lines):
    con = duckdb.connect(str(path))
    con.execute(
        "CREATE TABLE silver_cap_history (season_label VARCHAR, "
        "salary_cap DOUBLE, luxury_tax DOUBLE, apron_1 DOUBLE, apron_2 DOUBLE)")
    for season, vals in lines.items():
        con.execute(
            "INSERT INTO silver_cap_history VALUES (?, ?, ?, ?, ?)",
            [season, *[float(v) for v in vals]])
    con.close()


def _cap_invariant_problems(warehouse):
    import warehouse_invariant_runner
    return [
        problem for problem in warehouse_invariant_runner.check_invariants(warehouse, declared=[])
        if "cap_history" in problem or "cap_room" in problem
    ]


@pytest.mark.parametrize("key_index", [0, 1, 2, 3])
def test_invariant_runner_rejects_plus_minus_one_cap_mutation(tmp_path, key_index):
    season = "2025-26"
    good = (154_647_000, 187_895_000, 195_945_000, 207_824_000)
    mutated = list(good)
    mutated[key_index] += 1
    warehouse = tmp_path / "w.duckdb"
    _build_cap_warehouse(warehouse, {season: tuple(mutated)})
    problems = _cap_invariant_problems(warehouse)
    assert any("Article VII" in problem or "ordering" in problem for problem in problems), problems


def test_invariant_runner_accepts_exact_article_vii_lines(tmp_path):
    warehouse = tmp_path / "w.duckdb"
    _build_cap_warehouse(warehouse, {
        "2025-26": (154_647_000, 187_895_000, 195_945_000, 207_824_000),
    })
    problems = _cap_invariant_problems(warehouse)
    assert not [p for p in problems if "disagree" in p], problems


def test_cba_register_uses_single_shared_import_spelling():
    from analyst.tools import cba
    before = {name for name in sys.modules if name.startswith("backend.shared")}
    registry = cba.register()
    assert "get_transactions" in registry
    assert "get_cap_ledger" in registry
    leaked = {name for name in sys.modules if name.startswith("backend.shared")} - before
    assert not leaked, f"cba.register() must not load backend.shared duplicates: {leaked}"
    assert "shared.tools.transactions" in sys.modules
    assert "shared.tools.league" in sys.modules
