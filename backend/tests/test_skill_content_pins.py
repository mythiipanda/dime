import re
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
SKILLS = BACKEND / "analyst" / "skills"


def _skill_paths():
    return sorted(SKILLS.glob("*/SKILL.md"))


def _frontmatter(path):
    text = path.read_text(encoding="utf-8")
    match = re.match(r"---\n(.*?)\n---\n", text, re.S)
    assert match, f"{path} lacks YAML frontmatter"
    return dict(re.findall(r"^(\w+):\s*(.+)$", match.group(1), re.M))


def test_every_skill_has_a_routing_contract():
    assert _skill_paths(), "backend/analyst/skills must not be empty"
    for path in _skill_paths():
        meta = _frontmatter(path)
        assert meta.get("name") == path.parent.name, f"{path}: frontmatter name must match its directory"
        assert len(meta.get("description", "")) >= 80, f"{path}: description must state when the skill is authoritative"


def test_tool_routing_keeps_canonical_on_off_and_impact_routes():
    text = (SKILLS / "tool-routing-detail" / "SKILL.md").read_text(encoding="utf-8")
    assert "single player's on/off split" in text
    assert "sql_exec over silver_on_off" in text
    assert "get_lineup_on_off" in text
    assert "sql_exec over silver_rapm" in text
