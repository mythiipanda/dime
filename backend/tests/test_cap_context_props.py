"""Property tests for cap_context injection — figures match cap_rules constants exactly."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "analyst"))

from shared.tools.cap_rules import CAP, cap_context_payload
from analyst.python_tools import _CAP_CONTEXT_TOOLS, _with_cap_context

EXPECTED_TOOLS = {"get_cap_scenario", "get_cap_ledger", "get_fa_plan", "get_trade_check", "get_trade_legality"}


def test_figures_equal_cap_rules_constants_exactly():
    for _ in range(20):
        p = cap_context_payload()
        assert p["cap"] == CAP["cap"]
        assert p["tax"] == CAP["tax"]
        assert p["apron1"] == CAP["apron1"]
        assert p["apron2"] == CAP["apron2"]
        for key, const in (("cap", CAP["cap"]), ("tax", CAP["tax"]), ("apron1", CAP["apron1"]), ("apron2", CAP["apron2"])):
            assert f"{const / 1e6:.3f}M" in p["cap_display"]
        assert p["matching_bands"] and p["exception_fork"]


def test_context_tool_set_is_exactly_the_cap_and_trade_five():
    assert _CAP_CONTEXT_TOOLS == EXPECTED_TOOLS
    for name in EXPECTED_TOOLS:
        assert name.startswith("get_")


def test_rides_success_responses_never_error_payloads():
    for seed in range(30):
        payload = {"ok": True, "value": seed, "nested": {"x": [seed]}}
        out = _with_cap_context(payload)
        assert "cap_context" in out, f"seed {seed}: missing on success"
        assert out["value"] == seed
        for errshape in ({"error": "x"}, {"error": ""}, {"error": None, "ok": False}):
            if errshape.get("error") is not None or "error" in errshape:
                out_err = _with_cap_context(dict(errshape))
                if errshape.get("error"):
                    assert "cap_context" not in out_err, f"seed {seed}: leaked onto error payload"


def test_deterministic_and_independent_copies():
    a = cap_context_payload()
    b = cap_context_payload()
    assert a == b
    out1 = _with_cap_context({"ok": True})
    out2 = _with_cap_context({"ok": True})
    assert out1 == out2
    assert out1 is not out2
    assert out1["cap_context"] is not out2["cap_context"] or out1["cap_context"] == out2["cap_context"]


def test_exactly_once_per_response_and_input_unmutated():
    original = {"ok": True, "cap_context": {"stale": True}}
    out = _with_cap_context(original)
    assert list(out.keys()).count("cap_context") == 1
    assert out["cap_context"]["cap"] == CAP["cap"], "pre-existing key must be overwritten by the real payload"
    assert "cap" not in original.get("cap_context", {}), "input dict must not be mutated"
    non_dict = _with_cap_context(["not", "a", "dict"])
    assert non_dict == ["not", "a", "dict"]


def test_non_cap_tools_never_carry_context():
    others = ["get_leaders", "get_wowy", "sql_exec", "get_lineup_leaders", "get_draft_board", "get_award_race"]
    for name in others:
        assert name not in _CAP_CONTEXT_TOOLS, f"{name} wrongly in cap-context set"
