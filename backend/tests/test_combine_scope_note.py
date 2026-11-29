def test_get_combine_source_description_and_truncation_meta():
    from backend.shared.tools.league.draft_contracts import get_combine
    text = str(getattr(get_combine, "description", "") or "")
    assert "silver_combine via sql_exec" in text
