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


def test_annotation_keys_stripped_and_disclosed():
    tool = _tool(["sql"])
    out = common.call_sync(tool, "sql_exec",
                           {"sql": "select 1", "description": "noise", "note": "x"})
    assert out["ok"] is True
    assert out["echo"] == {"sql": "select 1"}
    assert out["stripped_input_keys"] == ["description", "note"]


def test_single_param_tool_strips_any_extra_key_when_primary_present():
    tool = _tool(["sql"])
    out = common.call_sync(tool, "sql_exec",
                           {"sql": "select 1", "anything_else": 1, "tables": ["a"]})
    assert out["echo"] == {"sql": "select 1"}
    assert sorted(out["stripped_input_keys"]) == ["anything_else", "tables"]


def test_single_param_tool_keeps_unknown_key_when_primary_missing():
    tool = _tool(["sql"])
    out = common.call_sync(tool, "sql_exec", {"query": "select 1"})
    assert out["ok"] is False
    assert out["reason"] == "unknown_input_keys"


def test_annotation_key_not_in_allowlist_still_errors():
    tool = _tool(["player", "season"])
    out = common.call_sync(tool, "get_impact_rank", {"player": "x", "team": "BOS"})
    assert out["ok"] is False
    assert out["reason"] == "unknown_input_keys"


class _RowsTool:

    def __init__(self, fields, rows):
        self.args_schema = _FakeSchema(fields)
        self.name = "rows_tool"
        self.description = "fake"
        self._rows = rows

    def invoke(self, args):
        return {"tool": "rows_tool", "ok": True, "rows": list(self._rows), "echo": args}


def test_row_cap_key_truncates_rows():
    rows = [{"i": i} for i in range(30)]
    tool = _RowsTool(["stat_category"], rows)
    out = common.call_sync(tool, "get_leaders", {"stat_category": "PTS", "limit": 5})
    assert out["ok"] is True
    assert len(out["rows"]) == 5
    assert out["applied_row_cap"] == 5
    assert out["stripped_input_keys"] == ["limit"]


def test_row_cap_string_coerced():
    rows = [{"i": i} for i in range(10)]
    tool = _RowsTool(["stat_category"], rows)
    out = common.call_sync(tool, "get_leaders", {"stat_category": "PTS", "limit": "3"})
    assert len(out["rows"]) == 3
    assert out["applied_row_cap"] == 3


def test_row_cap_uncoercible_strips_without_truncation():
    rows = [{"i": i} for i in range(10)]
    tool = _RowsTool(["stat_category"], rows)
    out = common.call_sync(tool, "get_leaders", {"stat_category": "PTS", "limit": "lots"})
    assert len(out["rows"]) == 10
    assert "applied_row_cap" not in out
    assert out["stripped_input_keys"] == ["limit"]


def test_row_cap_above_length_noop():
    rows = [{"i": i} for i in range(3)]
    tool = _RowsTool(["stat_category"], rows)
    out = common.call_sync(tool, "get_leaders", {"stat_category": "PTS", "limit": 50})
    assert len(out["rows"]) == 3
    assert "applied_row_cap" not in out


def test_row_cap_bounded():
    rows = [{"i": i} for i in range(600)]
    tool = _RowsTool(["stat_category"], rows)
    out = common.call_sync(tool, "get_leaders", {"stat_category": "PTS", "limit": 99999})
    assert len(out["rows"]) == 500
    assert out["applied_row_cap"] == 500


def test_row_cap_negative_strips_without_truncation():
    rows = [{"i": i} for i in range(10)]
    tool = _RowsTool(["stat_category"], rows)
    out = common.call_sync(tool, "get_leaders", {"stat_category": "PTS", "limit": -4})
    assert len(out["rows"]) == 10
    assert "applied_row_cap" not in out


def test_row_cap_key_in_schema_passes_through():
    rows = [{"i": i} for i in range(10)]
    tool = _RowsTool(["stat_category", "limit"], rows)
    out = common.call_sync(tool, "get_lineup_leaders", {"stat_category": "PTS", "limit": 2})
    assert out["echo"].get("limit") == 2
    assert len(out["rows"]) == 10
    assert "stripped_input_keys" not in out


def test_table_name_alias_rewrites_to_table():
    tool = _tool(["tables", "table"])
    out = common.call_sync(tool, "warehouse_schema", {"table_name": "silver_boxscores"})
    assert out["echo"] == {"table": "silver_boxscores"}


def test_stat_alias_rewrites_to_stat_category():
    tool = _tool(["stat_category"])
    out = common.call_sync(tool, "get_leaders", {"stat": "PTS"})
    assert out["echo"] == {"stat_category": "PTS"}


def test_draft_year_per_tool_alias():
    tool = _tool(["season"])
    out = common.call_sync(tool, "get_draft_board", {"draft_year": "2026"})
    assert out["echo"] == {"season": "2026"}


def test_draft_year_alias_scoped_to_draft_tools():
    tool = _tool(["season"])
    out = common.call_sync(tool, "get_leaders", {"draft_year": "2026"})
    assert out["ok"] is False
    assert out["reason"] == "unknown_input_keys"


def test_error_result_still_discloses_stripped_keys():
    class _ErrTool:
        def __init__(self):
            self.args_schema = _FakeSchema(["sql"])
            self.name = "err"
            self.description = "fake"

        def invoke(self, args):
            return {"tool": "err", "ok": False, "error": "boom"}

    out = common.call_sync(_ErrTool(), "sql_exec", {"sql": "select 1", "tag": "x"})
    assert out["ok"] is False
    assert out["stripped_input_keys"] == ["tag"]


def test_non_allowlisted_single_param_tool_still_rejects_unknown_keys():
    tool = _tool(["season"])
    out = common.call_sync(tool, "probe", {"season": "2026-27", "kicker": True})
    assert out["ok"] is False
    assert out["reason"] == "unknown_input_keys"
