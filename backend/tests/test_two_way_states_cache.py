import shared.tools.league.cba_two_way as tw


def test_two_way_states_computed_once_per_connection_and_season():
    calls = {"n": 0}
    original = tw._all_transaction_rows

    def counting(con, tables):
        calls["n"] += 1
        return original(con, tables)

    class FakeCon:
        pass

    con = FakeCon()
    tw._TWO_WAY_STATES_CACHE.clear()
    try:
        tw._all_transaction_rows = counting
        first = tw.two_way_states(con, "2025-26", set())
        second = tw.two_way_states(con, "2025-26", set())
        other_season = tw.two_way_states(con, "2024-25", set())
    finally:
        tw._all_transaction_rows = original
        tw._TWO_WAY_STATES_CACHE.clear()
    assert first is second
    assert first is not other_season
    assert calls["n"] == 2, f"expected 2 computations (one per season), got {calls['n']}"


def test_static_teams_list_is_cached():
    import shared.tools.competitive as comp

    comp._STATIC_TEAMS = None
    first = comp._static_teams()
    assert first, "static team list non-empty"
    assert comp._static_teams() is first
    assert comp._resolve_team_abbr("denver nuggets") == "DEN"
    assert comp._resolve_team_abbr("den") == "DEN"
    assert comp._resolve_team_abbr("nuggets") == "DEN"
