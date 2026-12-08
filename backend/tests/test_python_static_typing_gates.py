import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import python_lint_gate as lint_gate
import python_typing_gate as typing_gate

from shared.tools import signing_contract_rules, signing_rules
from shared.tools.league import trade_legality


def test_lint_parse_error_counts_exact():
    output = (
        "backend/alpha.py:3:11: F401 `os` imported but unused\n"
        "backend/alpha.py:9:5: E741 ambiguous variable name `l`\n"
        "backend/beta.py:1:1: F841 local variable `x` is assigned to but never used\n"
        "Found 3 errors.\n"
        "backend/notviolent.py but no location tokens\n"
        "\n"
    )
    counts = lint_gate.parse_error_counts(output)
    assert counts == {"backend/alpha.py": 2, "backend/beta.py": 1}
    assert list(counts) == ["backend/alpha.py", "backend/beta.py"]


def test_lint_parse_ignores_blank_and_summary_lines():
    assert lint_gate.parse_error_counts("Found 3 errors.\n[*] 2 fixable with `--fix`.\n") == {}


def test_lint_compare_flags_growth_with_exact_message():
    failures = lint_gate.compare_counts({"backend/alpha.py": 3}, {"backend/alpha.py": 2})
    assert failures == [
        "backend/alpha.py: ruff violations grew from ratchet baseline 2 to 3; the count may only shrink"
    ]


def test_lint_compare_flags_new_file_with_exact_message():
    failures = lint_gate.compare_counts({"backend/gamma.py": 1}, {})
    assert failures == [
        "backend/gamma.py: 1 ruff violation(s) in a file with no baseline entry; fix them instead of introducing new lint debt"
    ]


def test_lint_compare_accepts_shrinkage_removal_and_flat():
    assert lint_gate.compare_counts({"backend/alpha.py": 1}, {"backend/alpha.py": 2}) == []
    assert lint_gate.compare_counts({}, {"backend/alpha.py": 2}) == []
    assert lint_gate.compare_counts({"backend/alpha.py": 2}, {"backend/alpha.py": 2}) == []


def test_lint_compare_collects_every_failure_sorted():
    failures = lint_gate.compare_counts(
        {"backend/b.py": 5, "backend/a.py": 2},
        {"backend/a.py": 1, "backend/b.py": 1},
    )
    assert len(failures) == 2
    assert failures[0].startswith("backend/a.py")
    assert failures[1].startswith("backend/b.py")


def test_lint_baseline_file_is_parseable_and_nonnegative():
    baseline = lint_gate.load_baseline()
    assert isinstance(baseline, dict)
    assert baseline, "ruff baseline should pin the repo-wide lint debt"
    assert all(isinstance(count, int) and count >= 0 for count in baseline.values())
    assert all(name.endswith(".py") for name in baseline)


def test_typing_parse_error_counts_exact():
    output = (
        "backend/alpha.py:3: error: Incompatible types in assignment [assignment]\n"
        "backend/alpha.py:9: error: Missing type arguments for generic type \"dict\"  [type-arg]\n"
        "backend/alpha.py:9: note: this hint line must not count\n"
        "backend/beta.py:1: error: Call to untyped function \"x\" in typed context  [no-untyped-call]\n"
        "Found 3 errors in 2 files (checked 2 source files)\n"
    )
    counts = typing_gate.parse_error_counts(output)
    assert counts == {"backend/alpha.py": 2, "backend/beta.py": 1}


def test_typing_parse_ignores_notes_and_success():
    assert typing_gate.parse_error_counts(
        "backend/alpha.py:9: note: only a note\nSuccess: no issues found in 5 source files\n"
    ) == {}


def test_typing_compare_flags_growth_with_exact_message():
    failures = typing_gate.compare_counts({"backend/alpha.py": 3}, {"backend/alpha.py": 2})
    assert failures == [
        "backend/alpha.py: mypy strict errors grew from ratchet baseline 2 to 3; the count may only shrink"
    ]


def test_typing_compare_flags_new_file_with_exact_message():
    failures = typing_gate.compare_counts({"backend/gamma.py": 1}, {})
    assert failures == [
        "backend/gamma.py: 1 mypy strict error(s) in a money-path file with no baseline entry; fix the typing instead of introducing debt"
    ]


def test_typing_compare_accepts_shrinkage_removal_and_flat():
    assert typing_gate.compare_counts({"backend/alpha.py": 1}, {"backend/alpha.py": 2}) == []
    assert typing_gate.compare_counts({}, {"backend/alpha.py": 2}) == []
    assert typing_gate.compare_counts({"backend/alpha.py": 2}, {"backend/alpha.py": 2}) == []


def test_money_path_file_list_matches_audit_scope():
    assert tuple(sorted(typing_gate.MONEY_PATH_FILES)) == tuple(sorted((
        "backend/shared/tools/cap_rules.py",
        "backend/shared/tools/hard_cap_fsm.py",
        "backend/shared/tools/signing_rules.py",
        "backend/shared/tools/signing_contract_rules.py",
        "backend/shared/tools/league/trade_legality.py",
        "backend/shared/tools/league/cap_scenario.py",
    )))


def test_money_path_files_exist_and_typing_baseline_is_zero_or_shrinking():
    root = Path(__file__).resolve().parents[2]
    for name in typing_gate.MONEY_PATH_FILES:
        assert (root / name).is_file(), f"missing money-path file {name}"
    baseline = typing_gate.load_baseline()
    assert all(count == 0 for count in baseline.values() if isinstance(count, int)) or not baseline
    assert set(baseline) <= set(typing_gate.MONEY_PATH_FILES)


def test_strict_integer_consolidated_identity():
    assert signing_rules._strict_integer is signing_contract_rules._strict_integer


def test_strict_integer_accepts_plain_ints():
    for fn in (signing_rules._strict_integer, signing_contract_rules._strict_integer):
        assert fn(0) == 0
        assert fn(12_500_000) == 12_500_000
        assert fn(-7) == -7


def test_strict_integer_rejects_bool_even_though_bool_is_int():
    for fn in (signing_rules._strict_integer, signing_contract_rules._strict_integer,
               trade_legality._strict_integer):
        assert fn(True) is None
        assert fn(False) is None


def test_strict_integer_float_semantics_pinned_per_module():
    assert signing_rules._strict_integer(3.0) == 3
    assert signing_contract_rules._strict_integer(3.0) == 3
    assert signing_rules._strict_integer(3.5) is None
    assert trade_legality._strict_integer(3.0) is None


def test_strict_integer_rejects_non_numeric_types():
    for fn in (signing_rules._strict_integer, signing_contract_rules._strict_integer,
               trade_legality._strict_integer):
        assert fn(None) is None
        assert fn("5") is None
        assert fn([5]) is None
        assert fn({"x": 5}) is None
