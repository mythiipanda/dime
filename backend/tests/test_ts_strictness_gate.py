import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import ts_strictness_gate as gate


def test_parse_error_counts_exact():
    output = (
        "alpha.ts(3,11): error TS2532: Object is possibly 'undefined'.\n"
        "alpha.ts(9,5): error TS18048: 'x' is possibly 'undefined'.\n"
        "beta.ts(1,1): error TS2345: Argument of type 'string | undefined' is not assignable.\n"
        "  Type 'undefined' is not assignable to type 'string'.\n"
        "nothing to see here\n"
    )
    counts = gate.parse_error_counts(output)
    assert counts == {"alpha.ts": 2, "beta.ts": 1}
    assert list(counts) == ["alpha.ts", "beta.ts"]


def test_parse_error_counts_ignores_continuation_lines():
    output = "  Type 'undefined' is not assignable to type 'string'.\n\n"
    assert gate.parse_error_counts(output) == {}


def test_compare_counts_flags_growth_with_exact_message():
    failures = gate.compare_counts({"alpha.ts": 3}, {"alpha.ts": 2})
    assert failures == [
        "alpha.ts: strictness errors grew from ratchet baseline 2 to 3; the count may only shrink"
    ]


def test_compare_counts_flags_new_file_with_exact_message():
    failures = gate.compare_counts({"gamma.ts": 1}, {})
    assert failures == [
        "gamma.ts: 1 strictness error(s) in a file with no baseline entry; fix them or stop introducing indexed-access/optional-property sloppiness"
    ]


def test_compare_counts_accepts_shrinkage_and_removal():
    assert gate.compare_counts({"alpha.ts": 1}, {"alpha.ts": 2}) == []
    assert gate.compare_counts({}, {"alpha.ts": 2}) == []
    assert gate.compare_counts({"alpha.ts": 2}, {"alpha.ts": 2}) == []


def test_compare_counts_collects_every_failure_sorted():
    failures = gate.compare_counts({"b.ts": 5, "a.ts": 2}, {"a.ts": 1, "b.ts": 1})
    assert len(failures) == 2
    assert failures[0].startswith("a.ts:")
    assert failures[1].startswith("b.ts:")


def test_self_test_passes():
    assert gate.self_test() == 0


def test_baseline_file_is_wellformed_ratchet_shape():
    baseline = gate.load_baseline()
    assert baseline, "baseline must not be empty while errors remain"
    for name, count in baseline.items():
        assert name.endswith(".ts"), name
        assert "/" not in name, f"baseline keys are analyst-relative file names: {name}"
        assert isinstance(count, int) and count >= 1, (name, count)


def test_strict_config_enables_both_flags():
    config = json.loads((gate.ANALYST / "tsconfig.strict.json").read_text(encoding="utf-8"))
    assert config["compilerOptions"]["noUncheckedIndexedAccess"] is True
    assert config["compilerOptions"]["exactOptionalPropertyTypes"] is True
    assert config["compilerOptions"]["noEmit"] is True


def test_base_tsconfig_has_no_allowjs():
    config = json.loads((gate.ANALYST / "tsconfig.json").read_text(encoding="utf-8"))
    assert "allowJs" not in config["compilerOptions"]
    assert config["compilerOptions"]["strict"] is True
