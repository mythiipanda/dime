import sys
import threading
from pathlib import Path

import duckdb
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import importlib.util as iu

spec = iu.spec_from_file_location(
    "seed_stints",
    Path(__file__).resolve().parent.parent / "scripts" / "seed_stints.py")
ss = iu.module_from_spec(spec)
spec.loader.exec_module(ss)

WAREHOUSE = Path(__file__).resolve().parent.parent / "data" / "warehouse-runtime.duckdb"


@pytest.mark.skipif(not WAREHOUSE.exists(), reason="canonical warehouse fixture not present")
def test_parallel_compute_matches_serial_content_on_sample_games():
    source_db = str(WAREHOUSE)
    con = duckdb.connect(str(source_db), read_only=True)
    try:
        games = con.execute(
            "SELECT DISTINCT game_id FROM silver_stints "
            "ORDER BY game_id DESC LIMIT 12").fetchall()
        assert games, "no possession games in source"
        checked = 0
        for row in games:
            gid = row[0]
            rows_s, row_season = ss.load_possessions(con, gid)
            if not rows_s:
                continue
            placed = ss.resolve_home_away(con, gid)
            if placed is None:
                continue
            serial_frame = ss.stints_frame(gid, rows_s, row_season, placed)
            local = threading.local()
            ok, note, frame, useason = ss._compute_game(source_db, gid, "", local)
            assert ok, note
            assert useason == row_season
            assert frame.shape == serial_frame.shape, (frame.shape, serial_frame.shape)
            sort_cols = [c for c in ("game_id", "period", "clock_start", "team_id") if c in frame.columns] or frame.columns[:3]
            assert frame.sort(sort_cols).equals(serial_frame.sort(sort_cols)), \
                f"parallel compute diverges on {row_season} {gid}"
            checked += 1
            if checked >= 3:
                break
        assert checked >= 2, "insufficient sample games verified"
    finally:
        con.close()
