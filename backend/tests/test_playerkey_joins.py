import duckdb

from shared.contracts import normalize_name, player_name_key_sql
from shared.tools import history


def test_python_and_sql_name_keys_are_byte_identical():
    names = [
        "Nikola Jokić", "Luka Dončić", "Gary Payton II", "Tim Hardaway Jr.",
        "Marcus Morris Sr.", "Nene", "P.J. Washington", "Juancho Hernangómez",
        "Vít Krejčí", "Michael Porter Jr.", "Kenyon Martin Jr.", "J. R. Smith",
        "Wenyen Gabriel", "DŽan Musa", "Dāvis Bertāns", "Stephen Curry",
        "  spaces  everywhere  ", "Möätä Ûnïcödé III", "A'ja Wilson",
    ]
    con = duckdb.connect(":memory:")
    sql = player_name_key_sql("n")
    try:
        for name in names:
            row = con.execute(
                f"SELECT {sql} FROM (VALUES (?)) t(n)", [name]).fetchone()
            assert normalize_name(name) == row[0], (
                f"key drift for {name!r}: python {normalize_name(name)!r} "
                f"vs sql {row[0]!r}")
    finally:
        con.close()


def _con_with_keys(with_keys: bool):
    con = duckdb.connect(":memory:")
    pk = "VARCHAR, " if with_keys else ""
    con.execute(
        "CREATE TABLE silver_raptor_player (PLAYER_NAME VARCHAR, "
        f"{'PLAYER_KEY VARCHAR,' if with_keys else ''} SEASON INTEGER)")
    con.execute(
        "CREATE TABLE silver_hist_player_seasons (player_name VARCHAR, "
        f"{'PLAYER_KEY VARCHAR,' if with_keys else ''} season INTEGER)")
    return con


class _NoClose:
    def __init__(self, con):
        self.con = con

    def execute(self, query, params=None):
        return self.con.execute(query, params) if params else self.con.execute(query)

    def close(self):
        pass


def _patched_join(monkeypatch, with_keys, tmp_path):
    inner = _NoClose(_con_with_keys(with_keys))
    monkeypatch.setattr(history.store, "connect", lambda **_: inner)
    anchor = tmp_path / "warehouse.duckdb"
    anchor.write_bytes(b"x")
    monkeypatch.setattr(history.store, "DB_PATH", anchor)
    history._RAPTOR_JOIN_CACHE.clear()
    return history._raptor_join()


def test_raptor_join_uses_materialized_player_key_when_present(monkeypatch, tmp_path):
    join = _patched_join(monkeypatch, True, tmp_path)
    assert join == history.RAPTOR_JOIN_KEYED
    assert "PLAYER_KEY" in join
    assert "regexp_replace" not in join
    history._RAPTOR_JOIN_CACHE.clear()


def test_raptor_join_falls_back_to_inline_normalize_without_keys(monkeypatch, tmp_path):
    join = _patched_join(monkeypatch, False, tmp_path)
    assert join == history.RAPTOR_JOIN
    assert "regexp_replace" in join
    history._RAPTOR_JOIN_CACHE.clear()


def test_keyed_and_legacy_joins_return_identical_rows():
    con = duckdb.connect(":memory:")
    try:
        con.execute(
            "CREATE TABLE h (player_name VARCHAR, PLAYER_KEY VARCHAR,"
            " season INTEGER, gp INTEGER, min DOUBLE, pts DOUBLE)")
        con.execute(
            "CREATE TABLE r (PLAYER_NAME VARCHAR, PLAYER_KEY VARCHAR,"
            " SEASON INTEGER, RAPTOR_TOTAL DOUBLE)")
        rows = [("Nikola Jokić", 2024), ("Tim Hardaway Jr.", 2024),
                ("Gary Payton II", 2023)]
        for name, season in rows:
            con.execute("INSERT INTO h VALUES (?, ?, ?, 70, 30.0, 20.0)",
                        [name, normalize_name(name), season])
        for name, season in rows:
            con.execute("INSERT INTO r VALUES (?, ?, ?, 5.5)",
                        [name.upper().replace("Ć", "C"), normalize_name(name), season])
        legacy = con.execute(
            "SELECT h.player_name, r.RAPTOR_TOTAL FROM h "
            + history.RAPTOR_JOIN.replace("silver_raptor_player r", "r").replace("h.player_name", "h.player_name")
            + " WHERE r.RAPTOR_TOTAL IS NOT NULL ORDER BY h.player_name").fetchall()
        keyed = con.execute(
            "SELECT h.player_name, r.RAPTOR_TOTAL FROM h "
            + history.RAPTOR_JOIN_KEYED.replace("silver_raptor_player r", "r")
            + " WHERE r.RAPTOR_TOTAL IS NOT NULL ORDER BY h.player_name").fetchall()
        assert legacy == keyed
        assert len(keyed) == 3
    finally:
        con.close()
