def test_get_leaders_source_description_carries_pergame_scope_note():
    from backend.shared.tools.league.leaders import get_leaders
    text = str(getattr(get_leaders, "description", "") or "")
    assert "silver_hist_player_seasons" in text
    assert "per-game" in text
