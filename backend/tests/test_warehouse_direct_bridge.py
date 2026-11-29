from pathlib import Path


def test_warehouse_direct_bridge_interception_exists():
    src = Path("backend/analyst/pi-execution.ts").read_text()
    assert 'name: "warehouse_direct_bridge"' in src
    assert "was executed anyway" in src
    assert "do not re-run this same query" in src
    assert "bridge?.tools ?? []" in src
    assert "tool_not_found_correction" in src
    assert "never direct tool_calls" in src
    assert 'c.type === "toolCall"' in src
    assert "callBlock?.arguments" in src


def test_bridge_truncation_discloses_read_source_path():
    src = Path("backend/analyst/pi-execution.ts").read_text()
    assert "truncated" in src
    assert "tools.read_source" in src
