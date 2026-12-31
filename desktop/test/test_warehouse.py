import tempfile
import unittest
from pathlib import Path

import duckdb

from desktop.check_warehouse import check


class WarehouseCheck(unittest.TestCase):
    def database(self, sql):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        path = Path(work.name) / "NBA ratings.duckdb"
        with duckdb.connect(str(path)) as con:
            con.execute(sql)
        return path

    def test_accepts_team_ids_or_names_without_requiring_other_datasets(self):
        for team in ("1 team_id", "'Boston' TEAM_NAME"):
            with self.subTest(team=team):
                path = self.database(f"""
                    CREATE TABLE silver_team_ratings AS
                    SELECT {team}, '2025-26' _season, 0.0 NET_RATING
                """)
                original = path.read_bytes()
                self.assertTrue(check(str(path)))
                self.assertEqual(path.read_bytes(), original)

    def test_rejects_unusable_warehouses(self):
        for sql in (
            "CREATE TABLE silver_other AS SELECT 1 id",
            "CREATE TABLE silver_team_ratings AS SELECT 1 id",
            "CREATE TABLE silver_team_ratings(team_id BIGINT, _season VARCHAR, net_rating DOUBLE)",
            "CREATE TABLE silver_team_ratings AS SELECT 1 team_id, '2025-26' _season, NULL net_rating",
            "CREATE VIEW silver_team_ratings AS SELECT 1 team_id, '2025-26' _season, 1 net_rating",
            "CREATE SCHEMA other; CREATE TABLE other.silver_team_ratings AS "
            "SELECT 1 team_id, '2025-26' _season, 1 net_rating",
        ):
            with self.subTest(sql=sql):
                self.assertFalse(check(str(self.database(sql))))

    def test_rejects_invalid_duckdb_files(self):
        with tempfile.TemporaryDirectory() as work:
            path = Path(work) / "invalid.duckdb"
            path.write_bytes(b"invalid")
            self.assertFalse(check(str(path)))
            self.assertEqual(path.read_bytes(), b"invalid")
