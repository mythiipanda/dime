import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))
sys.path.insert(0, str(BACKEND / "analyst"))

from analyst.tools import common


class _FakeSchema:

    def __init__(self, fields):
        self.model_fields = {k: None for k in fields}


class _FakeTool:

    def __init__(self, fields):
        self.args_schema = _FakeSchema(fields)
        self.name = "fake_tool"
        self.description = "fake"

    def invoke(self, args):
        return {"tool": "fake_tool", "ok": True, "echo": args}


def _tool(fields):
    return _FakeTool(fields)


def test_category_alias_rewrites_to_stat_category():
    tool = _tool(["stat_category", "season"])
    out = common.call_sync(tool, "fake_tool", {"category": "PTS"})
    assert out["ok"] is True
    assert out["echo"] == {"stat_category": "PTS"}


def test_alias_does_not_fire_when_target_absent():
    tool = _tool(["season"])
    out = common.call_sync(tool, "fake_tool", {"category": "PTS"})
    assert out["ok"] is False
    assert out["reason"] == "unknown_input_keys"


def test_alias_does_not_overwrite_explicit_target():
    tool = _tool(["stat_category", "season"])
    out = common.call_sync(tool, "fake_tool",
                           {"category": "PTS", "stat_category": "REB"})
    assert out["ok"] is False
    assert out["reason"] == "unknown_input_keys"


def test_real_key_passes_through_untouched():
    tool = _tool(["stat_category", "season"])
    out = common.call_sync(tool, "fake_tool",
                           {"stat_category": "PTS", "season": "2026-27"})
    assert out["echo"] == {"stat_category": "PTS", "season": "2026-27"}


def test_player_and_team_aliases():
    tool = _tool(["player", "team"])
    out = common.call_sync(tool, "fake_tool",
                           {"player_name": "Luka Doncic", "team_name": "Lakers"})
    assert out["echo"] == {"player": "Luka Doncic", "team": "Lakers"}


def test_unlisted_unknown_key_still_errors():
    tool = _tool(["stat_category"])
    out = common.call_sync(tool, "fake_tool", {"categry": "PTS"})
    assert out["ok"] is False
    assert out["reason"] == "unknown_input_keys"
