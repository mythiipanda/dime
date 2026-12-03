import json

import duckdb

from shared import store
from shared.tools.league import standings as st


def _reset():
    st._injuries_cache.clear()


def _injury_blob(player):
    return json.dumps([{"athlete": {"displayName": player}, "status": "Out"}])


def _seed_league_report_after_cap(monkeypatch, tmp_path):
    path = tmp_path / "injuries.duckdb"
    monkeypatch.setattr(store, "DB_PATH", path)
    monkeypatch.setattr(store, "LOCK_PATH", tmp_path / ".write.lock")
    store.warehouse_tables_cache_clear()
    store.warehouse_pool_clear()
    con = duckdb.connect(str(path))
    try:
        con.execute(
            "CREATE TABLE silver_injuries (display_name VARCHAR, "
            "injuries VARCHAR, _season VARCHAR)"
        )
        rows = [
            (f"Filler Team {index}", _injury_blob(f"Filler Player {index}"), "2026-27")
            for index in range(29)
        ]
        rows.append(("Boston Celtics", _injury_blob("Target Player"), "2026-27"))
        con.executemany("INSERT INTO silver_injuries VALUES (?, ?, ?)", rows)
    finally:
        con.close()


def test_injuries_repeated_calls_cached(monkeypatch):
    _reset()
    calls = []
    fake_rows = [{"display_name": "X", "status": "Out"}]
    monkeypatch.setattr(st, "_injury_rows", lambda rows: rows)
    pkg = st._pkg()

    def fake_wol(table, where, params, live, season, **kwargs):
        calls.append(1)
        return list(fake_rows), {"source": "test"}

    monkeypatch.setattr(pkg, "_warehouse_or_live", fake_wol)
    st.get_injuries.invoke({"team": "BOS", "season": "2026-27"})
    st.get_injuries.invoke({"team": "BOS", "season": "2026-27"})
    st.get_injuries.invoke({"team": "LAL", "season": "2026-27"})
    assert len(calls) == 1
    _reset()


def test_injuries_cache_expires(monkeypatch):
    _reset()
    monkeypatch.setattr(st, "_INJURIES_TTL_S", -1.0)
    calls = []
    monkeypatch.setattr(st, "_injury_rows", lambda rows: rows)
    pkg = st._pkg()

    def fake_wol(table, where, params, live, season, **kwargs):
        calls.append(1)
        return [], {"source": "test"}

    monkeypatch.setattr(pkg, "_warehouse_or_live", fake_wol)
    st.get_injuries.invoke({"team": "BOS", "season": "2026-27"})
    st.get_injuries.invoke({"team": "BOS", "season": "2026-27"})
    assert len(calls) == 2
    _reset()


def test_injuries_cache_bounded(monkeypatch):
    _reset()
    monkeypatch.setattr(st, "_injury_rows", lambda rows: rows)
    pkg = st._pkg()
    monkeypatch.setattr(pkg, "_warehouse_or_live", lambda *a, **k: ([], {}))
    for i in range(20):
        st.get_injuries.invoke({"team": "BOS", "season": f"20{i:02d}-99"})
    assert len(st._injuries_cache) <= 16
    _reset()


def test_injuries_player_beyond_default_cap_found(monkeypatch, tmp_path):
    _reset()
    _seed_league_report_after_cap(monkeypatch, tmp_path)
    out = st.get_injuries.invoke({"player": "Target Player", "season": "2026-27"})
    assert out["ok"] is True
    assert [row["display_name"] for row in out["rows"]] == ["Boston Celtics"]
    assert "player_note" not in out
    _reset()


def test_injuries_team_beyond_default_cap_found(monkeypatch, tmp_path):
    _reset()
    _seed_league_report_after_cap(monkeypatch, tmp_path)
    out = st.get_injuries.invoke({"team": "BOS", "season": "2026-27"})
    assert out["ok"] is True
    assert [row["display_name"] for row in out["rows"]] == ["Boston Celtics"]
    _reset()


def test_injuries_missing_player_beyond_cap_report_stays_honest(monkeypatch, tmp_path):
    _reset()
    _seed_league_report_after_cap(monkeypatch, tmp_path)
    out = st.get_injuries.invoke({"player": "Absent Player", "season": "2026-27"})
    assert out["ok"] is True
    assert out["rows"] == []
    assert "NOT on the current injury report" in out["player_note"]
    _reset()
