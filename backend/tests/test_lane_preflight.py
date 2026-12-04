import importlib.util
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "lane_preflight.py"
spec = importlib.util.spec_from_file_location("lane_preflight", SCRIPT)
lp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lp)


def triggers(*paths):
    return lp.diff_triggers(list(paths))


def test_lockfile_checks_trigger_on_manifest_or_either_lockfile():
    for path in (
        "frontend/package.json",
        "frontend/bun.lock",
        "frontend/package-lock.json",
    ):
        assert triggers(path)["lockfiles"] is True
    assert triggers("frontend/app/page.tsx")["lockfiles"] is False


def test_skill_pin_trigger_covers_pinned_catalog_and_pin_machinery():
    for path in (
        "backend/analyst/skills/verify-dime/SKILL.md",
        "backend/tests/skill_content_pins.json",
        "backend/tests/test_skill_content_pins.py",
        "backend/scripts/write_skill_content_pins.py",
    ):
        assert triggers(path)["skill"] is True


def test_skill_pin_trigger_ignores_unpinned_skill_files():
    for path in (
        ".devin/skills/verify-dime/SKILL.md",
        "SKILL.md",
        "frontend/SKILL.md",
        "backend/analyst/skills/nested/deeper/SKILL.md",
    ):
        assert triggers(path)["skill"] is False


def test_schema_trigger_covers_tool_inputs_and_golden_contract():
    for path in (
        "backend/shared/tools/example_tool.py",
        "backend/analyst/tools/example_tool.py",
        "backend/tests/test_tool_schema_golden.py",
        "backend/tests/test_tool_schema_payload_budget.py",
        "backend/scripts/write_tool_schema_golden.py",
        "backend/tests/tool_schema_golden.json",
    ):
        assert triggers(path)["schema"] is True
    assert triggers("backend/scripts/write_skill_content_pins.py")["schema"] is False


def test_critical_trigger_covers_explicit_cba_and_cap_ownership():
    for path in (
        "backend/shared/sources/cba_article_vii.py",
        "backend/shared/tools/cap_rules.py",
        "backend/shared/tools/signing_rules.py",
        "backend/shared/tools/signing_contract_rules.py",
        "backend/shared/tools/league/cap_lines.py",
        "backend/shared/tools/league/cba_cap.py",
        "backend/shared/tools/league/cba_two_way.py",
        "backend/shared/tools/league/cap_sheet.py",
        "backend/shared/tools/league/trade_legality.py",
        "backend/shared/tools/league/trade_value.py",
        "backend/shared/tools/league/cap_projection.py",
        "backend/shared/tools/league/cap_projection_moves.py",
        "backend/shared/tools/league/cap_projection_output.py",
        "backend/shared/tools/league/cap_projection_rules.py",
        "backend/shared/tools/league/cap_projection_state.py",
        "backend/shared/tools/league/cap_scenario.py",
    ):
        assert triggers(path)["critical"] == [path]


def test_critical_trigger_retains_possession_wpa_and_clutch_without_substrings():
    for path in (
        "backend/shared/possessions.py",
        "backend/shared/tools/possessions.py",
        "backend/shared/tools/wpa.py",
        "backend/shared/tools/wpamodel.py",
        "backend/shared/tools/league/clutch.py",
        "backend/shared/tools/player/clutch_splits.py",
    ):
        assert triggers(path)["critical"] == [path]
    for path in (
        "backend/shared/tools/league/draft_capital.py",
        "backend/shared/tools/league/capital_assets.py",
        "backend/shared/tools/not_a_cap_module.py",
    ):
        assert triggers(path)["critical"] == []


def test_schema_contract_check_invokes_golden_test_without_network(monkeypatch):
    captured = {}

    def fake_run(command, cwd, timeout):
        captured["command"] = command
        captured["timeout"] = timeout
        return {
            "command": command,
            "returncode": 0,
            "stdout": "",
            "stderr": "",
            "duration_ms": 1,
        }

    monkeypatch.setattr(lp, "run_process", fake_run)
    result = lp.schema_contract_check(True)
    assert result["status"] == lp.PASS
    assert "backend/tests/test_tool_schema_golden.py" in captured["command"]
    assert captured["timeout"] == lp.VALIDATION_TIMEOUT


def test_bun_download_budget_is_separate_from_validation_budget():
    assert lp.BUN_DOWNLOAD_TIMEOUT > lp.VALIDATION_TIMEOUT


def test_regeneration_probe_restores_original_bytes(tmp_path, monkeypatch):
    artifact = tmp_path / "backend" / "tests" / "fixture_golden.json"
    artifact.parent.mkdir(parents=True)
    artifact.write_bytes(b"original")
    monkeypatch.setattr(lp, "ROOT", tmp_path)
    monkeypatch.setattr(lp, "artifact_status", lambda path: "")

    def fake_run(command, cwd, timeout):
        artifact.write_bytes(b"regenerated")
        return {
            "command": command,
            "returncode": 0,
            "stdout": "",
            "stderr": "",
            "duration_ms": 1,
        }

    monkeypatch.setattr(lp, "run_process", fake_run)
    result = lp.regeneration_check(
        "fixture-regeneration",
        "backend/tests/fixture_golden.json",
        "backend/scripts/write_fixture.py",
        "--write",
        True,
        "not applicable",
    )
    assert result["status"] == lp.FAIL
    assert result["regeneration_changed"] is True
    assert artifact.read_bytes() == b"original"
