import polars as pl

from shared.contracts import resolve_player_ids


def _frame(rows):
    return pl.DataFrame([{**r, "_season": "2023-24"} for r in rows])


def test_resolve_exact_names_against_static_list():
    frame = _frame([
        {"PLAYER_NAME": "Jayson Tatum", "TEAM": "BOS"},
        {"PLAYER_NAME": "Patty Mills", "TEAM": "ATL"},
    ])
    out = resolve_player_ids(frame, None)
    ids = {r["PLAYER_NAME"]: r["PLAYER_ID"] for r in out.to_dicts()}
    assert ids["Jayson Tatum"] == 1628369
    assert ids["Patty Mills"] == 201988, (
        "static-list exact resolution must not depend on warehouse stat-table presence")


def test_resolve_name_variants_fuzzily():
    frame = _frame([
        {"PLAYER_NAME": "Dennis Schroeder", "TEAM": "BKN"},
        {"PLAYER_NAME": "Patty Mills", "TEAM": "ATL"},
    ])
    out = resolve_player_ids(frame, None)
    ids = {r["PLAYER_NAME"]: r["PLAYER_ID"] for r in out.to_dicts()}
    assert ids["Dennis Schroeder"] == 203471, (
        "Schroeder/Schröder spelling variant must resolve to the canonical id")
    assert ids["Patty Mills"] == 201988, (
        "official static name must resolve to the canonical id")


def test_unknown_player_stays_null():
    frame = _frame([{"PLAYER_NAME": "Zzyzx Fictional", "TEAM": "BOS"}])
    out = resolve_player_ids(frame, None)
    assert out.to_dicts()[0]["PLAYER_ID"] is None, (
        "unresolvable players stay null rather than receiving a wrong fuzzy id")


def test_suffix_variant_resolves():
    frame = _frame([{"PLAYER_NAME": "Kevin Porter Jr.", "TEAM": "HOU"}])
    out = resolve_player_ids(frame, None)
    assert out.to_dicts()[0]["PLAYER_ID"] == 1629645


def test_first_name_compatibility_rejects_false_positives():
    from shared.contracts import _first_name_compatible
    assert not _first_name_compatible('chaney', 'charlie')
    assert not _first_name_compatible('andersson', 'alex')
    assert _first_name_compatible('cameron', 'cameron')
    assert _first_name_compatible('dennis', 'dennis')


def test_resolution_rejects_wrong_fuzzy_match():
    import polars as pl
    from shared.contracts import resolve_player_ids
    frame = pl.DataFrame({'PLAYER_NAME': ['Chaney Johnson', 'Andersson Garcia'], 'TEAM': ['BOS', 'BOS'], '_season': ['x', 'x']})
    out = resolve_player_ids(frame, None)
    assert out['PLAYER_ID'].to_list() == [None, None]


def test_nickname_bridge_requires_roster_evidence():
    import duckdb
    con = duckdb.connect()
    try:
        con.execute('CREATE TABLE silver_leaders_pts (PLAYER_ID BIGINT, PLAYER VARCHAR, TEAM VARCHAR, _season VARCHAR)')
        con.execute("INSERT INTO silver_leaders_pts VALUES (201988, 'Patty Mills', 'ATL', '2023-24')")
        frame = _frame([
            {"PLAYER_NAME": "Patrick Mills", "TEAM": "ATL"},
            {"PLAYER_NAME": "Chaney Johnson", "TEAM": "BOS"},
        ])
        out = resolve_player_ids(frame, con)
        ids = {r["PLAYER_NAME"]: r["PLAYER_ID"] for r in out.to_dicts()}
        assert ids["Patrick Mills"] == 201988, (
            "nickname bridge resolves when the candidate has roster evidence for that team-season")
        assert ids["Chaney Johnson"] is None, (
            "loose fuzzy candidates without roster evidence stay null")
    finally:
        con.close()
