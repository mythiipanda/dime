import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))

import gate


def test_line_length_ratchet_fails_on_violating_fixture_with_exact_message():
    text = "short\n" + "x" * (gate.MAX_LINE_LENGTH + 1) + "\nshort again"
    failure = gate.long_line_failure("fixture/prompt.ts", text, gate.MAX_LINE_LENGTH)
    assert failure == (
        "fixture/prompt.ts: longest line is 1401 chars, above the line-length ratchet allowance 1400; "
        "split generated source or lower the baseline only by shrinking the content"
    )


def test_line_length_ratchet_is_location_independent():
    violating = "z" * (gate.MAX_LINE_LENGTH + 1)
    assert gate.long_line_failure("fixture.ts", violating + "\n" + "ok" * 900, gate.MAX_LINE_LENGTH)
    assert gate.long_line_failure("fixture.ts", "ok" * 900 + "\n" + violating, gate.MAX_LINE_LENGTH)


def test_line_length_ratchet_accepts_exact_boundary_and_empty_files():
    assert gate.long_line_failure("fixture.ts", "x" * gate.MAX_LINE_LENGTH, gate.MAX_LINE_LENGTH) is None
    assert gate.long_line_failure("fixture.ts", "", gate.MAX_LINE_LENGTH) is None


def test_line_length_baseline_is_file_scoped_and_shrinks_from_prior_line_keys():
    baseline = json.loads((gate.BASELINE_PATH).read_text(encoding="utf-8"))
    assert "markdown_long_lines" not in baseline
    allowances = baseline["max_line_lengths"]
    assert allowances == {"backend/analyst/skills/tool-routing-detail/SKILL.md": 16639}
    assert set(allowances) <= set(gate.LINE_LENGTH_SURFACES)
    assert all(isinstance(value, int) and value > gate.MAX_LINE_LENGTH for value in allowances.values())
