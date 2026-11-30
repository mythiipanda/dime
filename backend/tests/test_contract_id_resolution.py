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

def _evidence_con(rows):
    import duckdb
    con = duckdb.connect()
    con.execute('CREATE TABLE silver_leaders_pts (PLAYER_ID BIGINT, PLAYER VARCHAR, TEAM VARCHAR, _season VARCHAR)')
    for pid, name, team, season in rows:
        con.execute("INSERT INTO silver_leaders_pts VALUES (?, ?, ?, ?)", [pid, name, team, season])
    return con


def test_positive_team_season_evidence_resolves_despite_contemporary_rivals():
    con = _evidence_con([
        (1631466, "Nate Williams", "POR", "2022-23"),
        (1631466, "Nate Williams", "HOU", "2024-25"),
        (999999, "Cody Williams", "UTA", "2024-25"),
    ])
    try:
        import polars as pl
        frame = pl.DataFrame([
            {"PLAYER_NAME": "Jeenathan Williams", "TEAM": "POR", "_season": "2022-23"},
            {"PLAYER_NAME": "Jeenathan Williams", "TEAM": "HOU", "_season": "2024-25"},
        ])
        out = resolve_player_ids(frame, con)
        ids = {(r["PLAYER_NAME"], r["TEAM"]): r["PLAYER_ID"] for r in out.to_dicts()}
        assert ids[("Jeenathan Williams", "POR")] == 1631466, (
            "unique positive team-season playing evidence resolves even when a contemporary same-surname player exists elsewhere")
        assert ids[("Jeenathan Williams", "HOU")] == 1631466
    finally:
        con.close()


||||||| parent of 8402c105 (contracts: compound-surname evidence tokens + rare-surname career-window elimination — resolves David Jones Garcia / Moe Harkless classes)


def test_compound_surname_resolves_via_first_family_token():
    con = _evidence_con([
        (1642357, "David Jones Garcia", "SAS", "2025-26"),
    ])
    try:
        import polars as pl
        frame = pl.DataFrame([
            {"PLAYER_NAME": "David Jones", "TEAM": "SAS", "_season": "2025-26"},
        ])
        out = resolve_player_ids(frame, con)
        ids = {r["PLAYER_NAME"]: r["PLAYER_ID"] for r in out.to_dicts()}
        assert ids["David Jones"] == 1642357, (
            "compound surnames key on first family token so positive team-season evidence can resolve them")
    finally:
        con.close()


def test_unique_surname_alias_resolves_by_career_window_elimination():
    con = _evidence_con([
        (203090, "Maurice Harkless", "MIA", "2020-21"),
        (203090, "Maurice Harkless", "SAC", "2021-22"),
    ])
    try:
        import polars as pl
        frame = pl.DataFrame([
            {"PLAYER_NAME": "Moe Harkless", "TEAM": "HOU", "_season": "2022-23"},
        ])
        out = resolve_player_ids(frame, con)
        ids = {r["PLAYER_NAME"]: r["PLAYER_ID"] for r in out.to_dicts()}
        assert ids["Moe Harkless"] == 203090, (
            "unique-surname alias with era-consistent career window resolves even without team-season playing evidence")
    finally:
        con.close()


def test_suffix_entry_tokens_key_on_family_name():
    from shared.contracts import _static_player_index
    _, tokens, _ = _static_player_index()
    holland = [pid for pid, first, full in tokens.get('holland') or [] if 'Ronald' in full]
    assert 1641842 in holland, (
        "Ronald Holland II must be tokenized under 'holland', not the suffix 'ii'")


def test_evidence_backed_resolution_ignores_first_name_mismatch():
    con = _evidence_con([(1642267, 'Bub Carrington', 'WAS', '2024-25')])
    try:
        frame = pl.DataFrame([{"PLAYER_NAME": "Carlton Carrington", "TEAM": "WAS", "_season": "2024-25"}])
        out = resolve_player_ids(frame, con)
        assert out.to_dicts()[0]["PLAYER_ID"] == 1642267, (
            "team-season roster evidence proves identity even when the static "
            "first name is a nickname sharing nothing with the contract name")
    finally:
        con.close()


def test_evidence_backed_resolution_rejects_ambiguity():
    con = _evidence_con([
        (1631114, 'Zach Williams', 'HOU', '2024-25'),
        (1631119, 'Zed Williams', 'HOU', '2024-25'),
    ])
    try:
        frame = pl.DataFrame([{"PLAYER_NAME": "Zeke Williams", "TEAM": "HOU", "_season": "2024-25"}])
        out = resolve_player_ids(frame, con)
        assert out.to_dicts()[0]["PLAYER_ID"] is None, (
            "two same-last candidates with equal team-season evidence stay null")
    finally:
        con.close()


def test_unique_last_name_resolves_without_exact_season_evidence():
    con = _evidence_con([(1630563, 'Josh Primo', 'SAS', '2022-23')])
    try:
        frame = pl.DataFrame([{"PLAYER_NAME": "Josh Primo", "TEAM": "SAS", "_season": "2023-24"}])
        out = resolve_player_ids(frame, con)
        assert out.to_dicts()[0]["PLAYER_ID"] == 1630563, (
            "a globally unique last name with any warehouse existence evidence "
            "resolves career-edge rows that lack exact-season evidence")
    finally:
        con.close()


def test_unique_last_name_requires_existence_evidence():
    import duckdb
    con = duckdb.connect()
    try:
        con.execute('CREATE TABLE silver_leaders_pts (PLAYER_ID BIGINT, PLAYER VARCHAR, TEAM VARCHAR, _season VARCHAR)')
        frame = pl.DataFrame([{"PLAYER_NAME": "Josh Primo", "TEAM": "SAS", "_season": "2023-24"}])
        out = resolve_player_ids(frame, con)
        assert out.to_dicts()[0]["PLAYER_ID"] is None, (
            "a unique-last-name candidate with zero warehouse evidence stays null")
    finally:
        con.close()


def test_extra_players_supplement_resolves_static_missing_rookies():
    frame = pl.DataFrame([{"PLAYER_NAME": "Ugonna Onyenso", "TEAM": "DET", "_season": "2026-27"}])
    supplement = [{'id': 1642391, 'full_name': 'Ugonna Onyenso', 'team': 'DET'}]
    out = resolve_player_ids(frame, None, extra_players=supplement)
    assert out.to_dicts()[0]["PLAYER_ID"] == 1642391, (
        "the live-player supplement resolves exact names missing from the static index")
    out = resolve_player_ids(frame, None)
    assert out.to_dicts()[0]["PLAYER_ID"] is None, (
        "without the supplement the static-missing rookie stays null")


def test_ambiguous_common_names_stay_null_with_mismatched_evidence():
    con = _evidence_con([(1641794, 'D. Jones', 'NYK', '2025-26')])
    try:
        frame = pl.DataFrame([{"PLAYER_NAME": "David Jones", "TEAM": "SAS", "_season": "2025-26"}])
        out = resolve_player_ids(frame, con)
        assert out.to_dicts()[0]["PLAYER_ID"] is None, (
            "a common-name row whose team-season evidence does not match stays null "
            "rather than risking a wrong-id assignment")
    finally:
        con.close()

