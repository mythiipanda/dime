from backend.shared.tools.league import cba_cap


def test_cap_ledger_redirects_player_salary_asks():
    d = cba_cap.get_cap_ledger.description
    assert "no player salaries" in d
    assert "silver_salaries" in d
    assert "SALARY for the row-season cap hit" in d
    assert "SALARY_2025_26" not in d
    assert "get_trade_check" in d


def test_cap_table_redirects_player_salary_asks():
    d = cba_cap.get_cap_table.description
    assert "no player salaries" in d
    assert "report that season unavailable" in d
    assert "salary_column_unmatched" in d
    assert "substituting another year" in d
    assert "get_trade_check" in d


def test_normalize_name_memoized_consistent():
    from shared.contracts import normalize_name, _normalize_name_cached
    samples = ["Jrue Holiday", "Jrue Holiday", "Nikola Jokić", "Boban Marjanović", "X"*400]
    for s in samples:
        assert normalize_name(s) == normalize_name(s)
    assert _normalize_name_cached.cache_info().hits > 0


def test_warehouse_digest_sidecar_roundtrip(tmp_path):
    from shared.store.schema import _digest_sidecar_read, _digest_sidecar_write
    fake = tmp_path / "w.duckdb"
    fake.write_bytes(b"x" * 100)
    freshness = (1, 2, 100, 12345, 678)
    assert _digest_sidecar_read(fake, freshness) is None
    _digest_sidecar_write(fake, freshness, "abc")
    assert _digest_sidecar_read(fake, freshness) == "abc"
    assert _digest_sidecar_read(fake, (1, 2, 100, 99999, 678)) is None
    assert _digest_sidecar_read(fake, (1, 2, 200, 12345, 678)) is None
    assert _digest_sidecar_read(fake, (1, 2, 100, 12345, 999)) is None
