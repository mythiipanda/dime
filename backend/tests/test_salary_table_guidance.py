from pathlib import Path


def test_warehouse_guide_documents_silver_salaries():
    text = Path("backend/analyst/skills/warehouse-guide/SKILL.md").read_text()
    assert "silver_salaries" in text
    assert "trade matching-band math" in text


def test_hist_seasons_redirects_salary_asks():
    text = Path("backend/analyst/skills/warehouse-guide/SKILL.md").read_text()
    assert "no salary columns" in text


def test_canonical_map_routes_salary_asks_to_silver_salaries():
    text = Path("backend/analyst/skills/tool-routing-detail/SKILL.md").read_text()
    assert "silver_salaries via sql_exec" in text
    assert "never silver_hist_player_seasons" in text
