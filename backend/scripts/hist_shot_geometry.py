import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import duckdb

ZONE_CASE_SQL = """
CASE
  WHEN y_legacy >= 419 THEN 'Backcourt'
  WHEN abs(x_legacy) >= 220 AND y_legacy <= 87.5
    THEN CASE WHEN x_legacy < 0 THEN 'Left Corner 3' ELSE 'Right Corner 3' END
  WHEN shot_value = 3 THEN 'Above the Break 3'
  WHEN x_legacy * x_legacy + y_legacy * y_legacy <= 1600 AND y_legacy <= 39
    THEN 'Restricted Area'
  WHEN abs(x_legacy) <= 80 AND y_legacy <= 138 THEN 'In The Paint (Non-RA)'
  ELSE 'Mid-Range'
END
"""

DISTANCE_SQL = "CAST(round(sqrt(x_legacy * x_legacy + y_legacy * y_legacy) / 10.0) AS BIGINT)"


def migrate(con: duckdb.DuckDBPyConnection, table: str = "silver_hist_shots") -> dict:
    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if table not in tables:
        return {}
    cols = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
    report = {}
    if "shot_zone_basic" not in cols:
        con.execute(
            f'ALTER TABLE "{table}" ADD COLUMN shot_zone_basic VARCHAR')
    null_zones = con.execute(
        f'SELECT COUNT(*) FROM "{table}" WHERE shot_zone_basic IS NULL'
    ).fetchone()[0]
    if null_zones:
        con.execute(
            f'UPDATE "{table}" SET shot_zone_basic = {ZONE_CASE_SQL} '
            f'WHERE shot_zone_basic IS NULL')
        report["zone_rows_labeled"] = null_zones
    zero_dist = con.execute(
        f'SELECT COUNT(*) FROM "{table}" WHERE shot_distance = 0').fetchone()[0]
    if zero_dist:
        con.execute(
            f'UPDATE "{table}" SET shot_distance = {DISTANCE_SQL} '
            f'WHERE shot_distance = 0')
        report["zero_distances_patched"] = zero_dist
    return report


def migrate_db(db_path, table: str = "silver_hist_shots") -> dict:
    con = duckdb.connect(str(db_path), read_only=False)
    try:
        return migrate(con, table)
    finally:
        con.close()


def zone_label_expression() -> str:
    return ZONE_CASE_SQL


def patch_zero_distances(frame):
    import polars as pl
    if "shot_distance" not in frame.columns or "x_legacy" not in frame.columns:
        return frame
    derived = ((pl.col("x_legacy") ** 2 + pl.col("y_legacy") ** 2).sqrt()
               / 10.0).round(0).cast(pl.Int64)
    return frame.with_columns(
        pl.when(pl.col("shot_distance") == 0).then(derived)
        .otherwise(pl.col("shot_distance")).alias("shot_distance"))
