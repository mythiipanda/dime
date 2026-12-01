import duckdb

from backend.shared.tools.league import cba_cap


def _seed(tradee_team_snapshot, tradee_team_live):
    con = duckdb.connect(":memory:")
    con.execute("CREATE TABLE silver_cap_players (player VARCHAR, salary BIGINT, team VARCHAR)")
    con.execute("INSERT INTO silver_cap_players VALUES (?, 50000000, ?)",
                ["Giannis Antetokounmpo", tradee_team_snapshot])
    con.execute("INSERT INTO silver_cap_players VALUES ('Role Player', 5000000, 'MIL')")
    con.execute("CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, TEAM VARCHAR)")
    con.execute("INSERT INTO silver_salaries VALUES (?, ?)",
                ["Giannis Antetokounmpo", tradee_team_live])
    con.execute("INSERT INTO silver_salaries VALUES ('Role Player', 'MIL')")
    return con


def _payroll_names(con, team, monkeypatch):
    monkeypatch.setattr(cba_cap, "_silver_salary_payroll", lambda *a, **k: None)
    _, players, _ = cba_cap._payroll(team, con=con)
    return [p["player"] for p in players]


def test_traded_player_follows_live_team_attribution(monkeypatch):
    con = _seed("MIL", "MIA")
    assert "Giannis Antetokounmpo" in _payroll_names(con, "MIA", monkeypatch)
    assert "Giannis Antetokounmpo" not in _payroll_names(con, "MIL", monkeypatch)


def test_untraded_player_stays_on_snapshot_team(monkeypatch):
    con = _seed("MIL", "MIA")
    assert "Role Player" in _payroll_names(con, "MIL", monkeypatch)
    assert "Role Player" not in _payroll_names(con, "MIA", monkeypatch)
