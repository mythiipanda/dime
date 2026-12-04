from shared.tools.league import standings as st


def _reset():
    st._injuries_cache.clear()


def test_injuries_repeated_calls_cached(monkeypatch):
    _reset()
    calls = []
    fake_rows = [{"display_name": "X", "status": "Out"}]
    monkeypatch.setattr(st, "_injury_rows", lambda rows: rows)
    pkg = st._pkg()

    def fake_wol(table, where, params, live, season):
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

    def fake_wol(table, where, params, live, season):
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
