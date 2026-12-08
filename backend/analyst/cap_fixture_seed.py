import os
from pathlib import Path

import duckdb


def main():
    warehouse = Path(os.environ["DIME_WAREHOUSE"])
    con = duckdb.connect(str(warehouse))
    try:
        con.execute("CREATE TABLE IF NOT EXISTS silver_salaries "
                    "(PLAYER_NAME VARCHAR, TEAM VARCHAR, PLAYER_ID BIGINT, SALARY BIGINT, "
                    "BREF_SLUG VARCHAR, GUARANTEED BIGINT, SALARY_2026_27 BIGINT, SALARY_2027_28 BIGINT, "
                    "OPTION_2026_27 VARCHAR, OPTION_2027_28 VARCHAR, _season VARCHAR)")
        count = con.execute("SELECT COUNT(*) FROM silver_salaries").fetchone()[0]
        if not count:
            con.execute("INSERT INTO silver_salaries VALUES "
                        "('Jayson Tatum', 'BOS', 1628369, 10000000, 'tatum01', 9000000, 10000000, 11000000, NULL, 'player', '2026-27'), "
                        "('Jalen Brunson', 'NYK', 1628973, 20000000, 'bruns01', 20000000, 20000000, NULL, NULL, NULL, '2026-27')")
        con.execute("CREATE TABLE IF NOT EXISTS silver_cap_history "
                    "(season INTEGER, season_label VARCHAR, salary_cap DOUBLE, "
                    "luxury_tax DOUBLE, apron_1 DOUBLE, apron_2 DOUBLE)")
        count = con.execute("SELECT COUNT(*) FROM silver_cap_history").fetchone()[0]
        if not count:
            con.execute("INSERT INTO silver_cap_history VALUES "
                        "(2027, '2026-27', 160000000, 195000000, 205000000, 215000000)")
    finally:
        con.close()


if __name__ == "__main__":
    main()
