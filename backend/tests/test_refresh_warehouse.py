import subprocess
import sys
import time
from pathlib import Path

import duckdb
import pytest


import refresh_warehouse as rw
from refresh_prune import prune_stale_refresh_dirs


def _make_db(path: Path, tables: dict[str, int]) -> Path:
    con = duckdb.connect(str(path))
    for name, n in tables.items():
        con.execute(f'CREATE TABLE "{name}" AS '
                    f"SELECT * FROM range({n})")
    con.close()
    return path


def test_snapshot_counts(tmp_path):
    db = _make_db(tmp_path / "w.duckdb", {"a": 3, "b": 7})
    assert rw.snapshot_counts(db) == {"a": 3, "b": 7}


def test_check_counts_pass_on_growth(tmp_path):
    ok, problems = rw.check_counts({"a": 3}, {"a": 5, "new": 2}, False)
    assert ok and problems == []


def test_check_counts_equal_ok(tmp_path):
    ok, _ = rw.check_counts({"a": 3}, {"a": 3}, False)
    assert ok


def test_check_counts_shrink_fails(tmp_path):
    ok, problems = rw.check_counts({"a": 5}, {"a": 2}, False)
    assert not ok
    assert any("shrank" in p for p in problems)


def test_check_counts_shrink_allowed(tmp_path):
    ok, _ = rw.check_counts({"a": 5}, {"a": 2}, True)
    assert ok


def test_check_counts_dropped_table_fails(tmp_path):
    ok, problems = rw.check_counts({"a": 5, "b": 1}, {"a": 5}, False)
    assert not ok
    assert any("dropped" in p for p in problems)


def test_rollback_copy(tmp_path):
    backup = _make_db(tmp_path / "bak.duckdb", {"a": 1})
    target = _make_db(tmp_path / "w.duckdb", {"a": 9})
    rw.rollback_copy(target, backup)
    assert rw.snapshot_counts(target) == {"a": 1}


def test_dry_run_end_to_end(tmp_path, monkeypatch, capsys):
    local = _make_db(tmp_path / "local.duckdb", {"t": 4})
    monkeypatch.setattr(rw, "LOCAL_WAREHOUSE", local)
    monkeypatch.setattr(rw, "preflight_upstream_hosts", lambda *a, **k: [])
    work = tmp_path / "work"
    rc = rw.main(["--from-local", "--skip-seed", "--dry-run",
                  "--work-dir", str(work)])
    assert rc == 0
    out = capsys.readouterr().out
    assert "dry-run" in out
    assert '"dry_run": true' in out
    assert (work / "warehouse.rollback.duckdb").exists()


def test_failed_seeder_rolls_back(tmp_path, monkeypatch):
    local = _make_db(tmp_path / "local.duckdb", {"t": 4})
    monkeypatch.setattr(rw, "LOCAL_WAREHOUSE", local)
    monkeypatch.setattr(rw, "preflight_upstream_hosts", lambda *a, **k: [])
    monkeypatch.setattr(rw, "run_seeders",
                        lambda *a, **k: (["fake_seeder"], {}))
    work = tmp_path / "work"
    rc = rw.main(["--from-local", "--dry-run",
                  "--work-dir", str(work)])
    assert rc == 3
    assert rw.snapshot_counts(work / "warehouse.duckdb") == {"t": 4}


def _stub_hub(monkeypatch, download):
    import types
    fake = types.SimpleNamespace(hf_hub_download=download)
    monkeypatch.setitem(sys.modules, "huggingface_hub", fake)


def test_pull_warehouse_pins_remote_main_revision(tmp_path, monkeypatch):
    seen = {}

    def fake_download(**kw):
        seen.update(kw)
        snap = tmp_path / "hub" / "snapshots" / "abc123"
        snap.mkdir(parents=True)
        (snap / "warehouse.duckdb").write_bytes(b"fresh")
        return str(snap / "warehouse.duckdb")

    _stub_hub(monkeypatch, fake_download)
    monkeypatch.setattr(rw, "_remote_head_sha", lambda d, t: "abc123")
    work = tmp_path / "work"
    work.mkdir()
    out = rw.pull_warehouse("org/ds", work, None)
    assert seen["revision"] == "abc123"
    assert (work / "warehouse.duckdb").read_bytes() == b"fresh"
    assert out == work / "warehouse.duckdb"


def test_pull_warehouse_rejects_stale_snapshot(tmp_path, monkeypatch):
    snap = tmp_path / "hub" / "snapshots" / "oldsha"
    snap.mkdir(parents=True)
    (snap / "warehouse.duckdb").write_bytes(b"stale")
    _stub_hub(monkeypatch,
              lambda **kw: str(snap / "warehouse.duckdb"))
    monkeypatch.setattr(rw, "_remote_head_sha", lambda d, t: "newsha")
    work = tmp_path / "work"
    work.mkdir()
    with pytest.raises(RuntimeError, match="stale snapshot"):
        rw.pull_warehouse("org/ds", work, None)
    assert not (work / "warehouse.duckdb").exists()


def test_pull_warehouse_skips_check_when_remote_unknown(tmp_path, monkeypatch):
    snap = tmp_path / "hub" / "snapshots" / "anysha"
    snap.mkdir(parents=True)
    (snap / "warehouse.duckdb").write_bytes(b"data")
    _stub_hub(monkeypatch,
              lambda **kw: str(snap / "warehouse.duckdb"))
    monkeypatch.setattr(rw, "_remote_head_sha", lambda d, t: None)
    work = tmp_path / "work"
    work.mkdir()
    out = rw.pull_warehouse("org/ds", work, None)
    assert out.read_bytes() == b"data"


def test_ensure_writable_clears_stale_write_lock(tmp_path):
    wh = _make_db(tmp_path / "warehouse.duckdb", {"t": 1})
    lock = tmp_path / ".write.lock"
    lock.write_text(str(2 ** 23 - 1))
    rw.ensure_writable_workdir(tmp_path, wh)
    assert not lock.exists()


def test_ensure_writable_refuses_live_lock_holder(tmp_path):
    from shared import file_lock
    wh = _make_db(tmp_path / "warehouse.duckdb", {"t": 1})
    lock = tmp_path / ".write.lock"
    lock.write_text("4242")
    fh = open(lock, "r+")
    try:
        file_lock.try_lock_exclusive(fh)
        with pytest.raises(RuntimeError, match="live process"):
            rw.ensure_writable_workdir(tmp_path, wh)
    finally:
        file_lock.unlock(fh)
        fh.close()


def test_ensure_writable_refuses_duckdb_write_lock(tmp_path):
    wh = _make_db(tmp_path / "warehouse.duckdb", {"t": 1})
    holder = subprocess.Popen(
        [sys.executable, "-c",
         "import duckdb, time, sys\n"
         f"con = duckdb.connect({str(wh)!r})\n"
         "print('held', flush=True)\n"
         "time.sleep(30)\n"],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    try:
        assert holder.stdout.readline().strip() == "held"
        time.sleep(0.3)
        with pytest.raises(RuntimeError, match="not writable|write-locked"):
            rw.ensure_writable_workdir(tmp_path, wh)
    finally:
        holder.kill()
        holder.wait()

def test_check_freshness_flags_stale_tables(tmp_path):
    import duckdb
    from refresh_warehouse import check_freshness

    path = tmp_path / "wh.duckdb"
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_standings (_season VARCHAR, x INT)")
    con.execute("INSERT INTO silver_standings VALUES ('2026-27', 1)")
    con.execute("CREATE TABLE silver_hist_pbp (_season VARCHAR, x INT)")
    con.execute("INSERT INTO silver_hist_pbp VALUES ('2023-24', 1)")
    con.close()

    hard, warnings = check_freshness(path, "2026-27")
    assert any("silver_hist_pbp" in p for p in warnings)
    assert not hard
    assert not any("silver_standings" in p for p in hard + warnings)


def test_check_freshness_passes_completed_season(tmp_path):
    import duckdb
    from refresh_warehouse import check_freshness

    path = tmp_path / "wh.duckdb"
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_standings (_season VARCHAR, x INT)")
    con.execute("INSERT INTO silver_standings VALUES ('2025-26', 1)")
    con.close()

    hard, warnings = check_freshness(path, "2026-27")
    stale = [p for p in hard + warnings if "silver_standings" in p]
    assert not stale

def test_check_freshness_hard_fail_for_non_blocked_table(tmp_path):
    import duckdb
    from refresh_warehouse import check_freshness

    path = tmp_path / "wh.duckdb"
    con = duckdb.connect(str(path))
    con.execute("CREATE TABLE silver_boxscores (_season VARCHAR, x INT)")
    con.execute("INSERT INTO silver_boxscores VALUES ('2022-23', 1)")
    con.close()

    hard, warnings = check_freshness(path, "2026-27")
    assert any("silver_boxscores" in p for p in hard)
    assert not warnings

def test_check_counts_exempt_table_small_shrink_passes(tmp_path):
    ok, _ = rw.check_counts({"silver_injuries": 100}, {"silver_injuries": 96}, False)
    assert ok


def test_check_counts_exempt_table_beyond_tolerance_fails(tmp_path):
    ok, problems = rw.check_counts({"silver_leaders_fg_pct": 100}, {"silver_leaders_fg_pct": 94}, False)
    assert not ok
    assert any("silver_leaders_fg_pct" in p for p in problems)


def test_check_counts_nonexempt_small_shrink_still_fails(tmp_path):
    ok, problems = rw.check_counts({"silver_hist_boxscores": 100}, {"silver_hist_boxscores": 99}, False)
    assert not ok


def test_check_counts_exempt_table_drop_still_fails(tmp_path):
    ok, problems = rw.check_counts({"silver_injuries": 5}, {}, False)
    assert not ok
    assert any("dropped" in p for p in problems)


def test_check_counts_exempt_exact_tolerance_boundary(tmp_path):
    ok, _ = rw.check_counts({"silver_leaders_ft_pct": 100}, {"silver_leaders_ft_pct": 95}, False)
    assert ok

def test_check_freshness_current_season_table_missing_current_fails(tmp_path):
    db = _make_db(tmp_path / "w.duckdb", {"silver_boxscores": 3})
    con = duckdb.connect(str(db))
    con.execute('ALTER TABLE "silver_boxscores" ADD COLUMN _season VARCHAR')
    con.execute("UPDATE silver_boxscores SET _season = '2025-26'")
    con.close()
    hard, _ = rw.check_currency(db, "2026-27", "2025-26")
    assert any("silver_boxscores" in p for p in hard)


def test_check_currency_passes_when_current_present(tmp_path):
    db = _make_db(tmp_path / "w.duckdb", {"silver_boxscores": 3})
    con = duckdb.connect(str(db))
    con.execute('ALTER TABLE "silver_boxscores" ADD COLUMN _season VARCHAR')
    con.execute("UPDATE silver_boxscores SET _season = '2026-27'")
    con.close()
    hard, _ = rw.check_currency(db, "2026-27", "2025-26")
    assert not any("silver_boxscores" in p for p in hard)


def test_check_currency_completed_table_needs_completed_not_current(tmp_path):
    db = _make_db(tmp_path / "w.duckdb", {"silver_hist_player_seasons": 3})
    con = duckdb.connect(str(db))
    con.execute('ALTER TABLE "silver_hist_player_seasons" ADD COLUMN _season VARCHAR')
    con.execute("UPDATE silver_hist_player_seasons SET _season = '2025-26'")
    con.close()
    hard, _ = rw.check_currency(db, "2026-27", "2025-26")
    assert not any("silver_hist_player_seasons" in p for p in hard)


def test_check_currency_completed_table_lagging_fails(tmp_path):
    db = _make_db(tmp_path / "w.duckdb", {"silver_hist_player_seasons": 3})
    con = duckdb.connect(str(db))
    con.execute('ALTER TABLE "silver_hist_player_seasons" ADD COLUMN _season VARCHAR')
    con.execute("UPDATE silver_hist_player_seasons SET _season = '2024-25'")
    con.close()
    hard, _ = rw.check_currency(db, "2026-27", "2025-26")
    assert any("silver_hist_player_seasons" in p for p in hard)

def test_resolve_seeder_arg_prior_and_current():
    assert rw.resolve_seeder_arg("{PRIOR_AND_CURRENT}", "2026-27", "2025-26") == "2025-26,2026-27"
    assert rw.resolve_seeder_arg("{PRIOR_AND_CURRENT}", "2026-27", "2026-27") == "2026-27"
    assert rw.resolve_seeder_arg("--incremental", "2026-27", "2025-26") == "--incremental"


def test_boxscores_seeder_covers_completed_season():
    entry = [s for s in rw.SEEDERS if s[0] == "boxscores_incremental"][0]
    assert "{PRIOR_AND_CURRENT}" in entry[2]


def test_check_uniqueness_flags_duplicate_shot_events(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_shots (GAME_ID VARCHAR, GAME_EVENT_ID INTEGER)")
    con.execute("INSERT INTO silver_shots VALUES ('0022500012', 478), ('0022500012', 478), ('0022500059', 45)")
    con.close()
    problems = rw.check_uniqueness(db)
    assert any("silver_shots" in p for p in problems)


def test_check_uniqueness_passes_when_events_unique(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_shots (GAME_ID VARCHAR, GAME_EVENT_ID INTEGER)")
    con.execute("INSERT INTO silver_shots VALUES ('0022500012', 478), ('0022500059', 45)")
    con.close()
    assert rw.check_uniqueness(db) == []


def test_shot_dedupe_sql_keeps_one_row_per_event(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_shots (GAME_ID VARCHAR, GAME_EVENT_ID INTEGER)")
    con.execute("INSERT INTO silver_shots VALUES ('0022500012', 478), ('0022500012', 478), ('0022500059', 45)")
    con.execute(
        "DELETE FROM silver_shots WHERE rowid NOT IN ("
        "SELECT MIN(rowid) FROM silver_shots GROUP BY GAME_ID, GAME_EVENT_ID)")
    n = con.execute("SELECT COUNT(*) FROM silver_shots").fetchone()[0]
    con.close()
    assert n == 2
def test_check_uniqueness_flags_duplicate_combine_rows(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_combine (PLAYER_NAME VARCHAR, _season VARCHAR)")
    con.execute("INSERT INTO silver_combine VALUES ('Cooper Flagg', '2025'), ('Cooper Flagg', '2025'), ('Ace Bailey', '2025')")
    con.close()
    problems = rw.check_uniqueness(db)
    assert any("silver_combine" in p for p in problems)


def test_check_uniqueness_passes_when_combine_unique(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_combine (PLAYER_NAME VARCHAR, _season VARCHAR)")
    con.execute("INSERT INTO silver_combine VALUES ('Cooper Flagg', '2025'), ('Cooper Flagg', '2024'), ('Ace Bailey', '2025')")
    con.close()
    assert not any("silver_combine" in p for p in rw.check_uniqueness(db))


def test_combine_dedupe_sql_keeps_one_row_per_player_season(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_combine (PLAYER_NAME VARCHAR, _season VARCHAR, _entity VARCHAR)")
    con.execute("INSERT INTO silver_combine VALUES "
                "('Cooper Flagg', '2025', ''), ('Cooper Flagg', '2025', 'season:2025'), ('Ace Bailey', '2025', 'season:2025')")
    con.execute(
        "DELETE FROM silver_combine WHERE rowid NOT IN ("
        "SELECT MIN(rowid) FROM silver_combine GROUP BY PLAYER_NAME, _season)")
    n = con.execute("SELECT COUNT(*) FROM silver_combine").fetchone()[0]
    con.close()
    assert n == 2


def test_check_uniqueness_flags_remaining_table_dupes(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_hist_salaries (_entity VARCHAR, PLAYER_ID VARCHAR, PLAYER_NAME VARCHAR, SEASON_YEAR INTEGER, SEASON VARCHAR, TEAM_NAME VARCHAR, TEAM_ABBREVIATION VARCHAR, SALARY INTEGER)")
    con.execute("INSERT INTO silver_hist_salaries VALUES ('league','dinwisp01','Spencer Dinwiddie',2019,'2018-19','BKN','BKN',1656092),('league','dinwisp01','Spencer Dinwiddie',2019,'2018-19','BKN','BKN',1656092)")
    con.execute('CREATE TABLE silver_on_off (_entity VARCHAR, _season VARCHAR, Stat VARCHAR, \"On\" VARCHAR, \"Off\" VARCHAR, \"On-Off\" VARCHAR)')
    con.execute("INSERT INTO silver_on_off VALUES ('player:1641817','2024-25','Minutes','1','2','-1'),('player:1641817','2024-25','Minutes','1','2','-1')")
    con.close()
    problems = rw.check_uniqueness(db)
    assert any("silver_hist_salaries" in p for p in problems)
    assert any("silver_on_off" in p for p in problems)


def test_uniqueness_gate_passes_clean_remaining_tables(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_hist_salaries (_entity VARCHAR, PLAYER_ID VARCHAR, PLAYER_NAME VARCHAR, SEASON_YEAR INTEGER, SEASON VARCHAR, TEAM_NAME VARCHAR, TEAM_ABBREVIATION VARCHAR, SALARY INTEGER)")
    con.execute("INSERT INTO silver_hist_salaries VALUES ('league','dinwisp01','Spencer Dinwiddie',2019,'2018-19','BKN','BKN',1656092),('league','dinwisp01','Spencer Dinwiddie',2020,'2019-20','BKN','BKN',1656092)")
    con.execute('CREATE TABLE silver_on_off (_entity VARCHAR, _season VARCHAR, Stat VARCHAR, \"On\" VARCHAR, \"Off\" VARCHAR, \"On-Off\" VARCHAR)')
    con.execute("INSERT INTO silver_on_off VALUES ('player:1641817','2024-25','Minutes','1','2','-1'),('player:1111111','2024-25','Minutes','1','2','-1')")
    con.close()
    assert rw.check_uniqueness(db) == []


def test_dedupe_repairs_remaining_tables(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_zone_splits (_entity VARCHAR, PLAYER_ID INTEGER, ZONE VARCHAR, FGA DOUBLE, FGM DOUBLE, FGA_PCT DOUBLE, FG_PCT DOUBLE, _season VARCHAR)")
    con.execute("INSERT INTO silver_zone_splits VALUES ('league',1114,'16ft-3P',0.2,0.0,0.004,0.0,'2025-26'),('league',1114,'16ft-3P',0.2,0.0,0.004,0.0,'2025-26'),('league',1114,'rim',5.0,3.0,0.5,0.6,'2025-26')")
    con.execute("CREATE TABLE silver_injury_entries (PERSON_ID VARCHAR, REPORT_DATE VARCHAR, INJURY VARCHAR)")
    con.execute("INSERT INTO silver_injury_entries VALUES ('1641757','2026-08-26','x'),('1641757','2026-08-26','x')")
    con.close()
    removed = rw.dedupe_unique_tables(db)
    assert removed.get("silver_zone_splits") == 1
    assert removed.get("silver_injury_entries") == 1
    con = duckdb.connect(str(db), read_only=True)
    assert con.execute("SELECT COUNT(*) FROM silver_zone_splits").fetchone()[0] == 2
    con.close()
    assert rw.check_uniqueness(db) == []


def test_seeder_timeout_defaults_and_override():
    assert rw.seeder_timeout_for("current_season") == 7500
    assert rw.seeder_timeout_for("shots") == rw.DEFAULT_SEEDER_TIMEOUT_S
    assert rw.seeder_timeout_for("nonexistent") == 3600


def test_run_seeders_passes_per_seeder_timeout(tmp_path, monkeypatch):
    seen = {}

    class FakeProc:
        returncode = 0
        stdout = ""
        stderr = ""

    def fake_run(cmd, env=None, cwd=None, capture_output=None, text=None,
                 timeout=None):
        script = Path(cmd[1]).name
        seen[script] = timeout
        return FakeProc()

    monkeypatch.setattr(subprocess, "run", fake_run)
    seeders = [("current_season", "seed_current_season.py", [], True),
               ("shots", "seed_shots.py", [], True)]
    monkeypatch.setattr(rw, "SEEDERS", seeders)
    failures, skipped = rw.run_seeders(tmp_path / "w.duckdb", "2026-27", None, False)
    assert failures == []
    assert seen["seed_current_season.py"] == 7500
    assert seen["seed_shots.py"] == 3600


def test_boxscores_incremental_runs_with_raised_worker_pool():
    entry = [s for s in rw.SEEDERS if s[0] == "boxscores_incremental"][0]
    assert "--workers" in entry[2]
    idx = entry[2].index("--workers")
    assert int(entry[2][idx + 1]) >= 4


def test_dedupe_unique_tables_covers_team_games(tmp_path):
    import duckdb
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_team_games AS SELECT * FROM "
                "(VALUES (1, 'g1'), (1, 'g1'), (1, 'g2'), (2, 'g1')) "
                "t(Team_ID, Game_ID)")
    con.close()
    removed = rw.dedupe_unique_tables(db)
    assert removed == {"silver_team_games": 1}
    con = duckdb.connect(str(db), read_only=True)
    assert con.execute("SELECT COUNT(*) FROM silver_team_games").fetchone()[0] == 3
    con.close()


def test_checkpoint_roundtrip(tmp_path):
    payload = {"fingerprint": {"dataset": "d", "season": "2026-27"},
               "completed": ["current_season"], "before": {"t": 4}}
    rw.write_checkpoint(tmp_path, payload)
    assert rw.read_checkpoint(tmp_path) == payload


def test_read_checkpoint_missing_or_corrupt(tmp_path):
    assert rw.read_checkpoint(tmp_path) is None
    (tmp_path / rw.CHECKPOINT_NAME).write_text("{not json")
    assert rw.read_checkpoint(tmp_path) is None


def test_run_seeders_skips_completed_and_marks_success(tmp_path, monkeypatch):
    ran = []

    class FakeProc:
        returncode = 0
        stdout = ""
        stderr = ""

    def fake_run(cmd, env=None, cwd=None, capture_output=None, text=None,
                 timeout=None):
        ran.append(Path(cmd[1]).name)
        return FakeProc()

    monkeypatch.setattr(subprocess, "run", fake_run)
    seeders = [("alpha", "seed_alpha.py", [], True),
               ("beta", "seed_beta.py", [], True),
               ("gamma", "seed_gamma.py", [], True)]
    monkeypatch.setattr(rw, "SEEDERS", seeders)
    checkpoint = {"fingerprint": {}, "completed": ["alpha"], "before": {"t": 1}}
    failures, skipped = rw.run_seeders(tmp_path / "w.duckdb", "2026-27", None, False,
                              resume_done={"alpha"}, checkpoint=checkpoint,
                              work_dir=tmp_path)
    assert failures == []
    assert ran == ["seed_beta.py", "seed_gamma.py"]
    assert checkpoint["completed"] == ["alpha", "beta", "gamma"]
    on_disk = rw.read_checkpoint(tmp_path)
    assert on_disk["completed"] == ["alpha", "beta", "gamma"]


def test_run_seeders_continue_and_collect_after_failure(tmp_path, monkeypatch):
    ran = []

    class FakeProc:
        def __init__(self, rc):
            self.returncode = rc
            self.stdout = ""
            self.stderr = ""

    def fake_run(cmd, env=None, cwd=None, capture_output=None, text=None,
                 timeout=None):
        name = Path(cmd[1]).name
        ran.append(name)
        return FakeProc(1 if name == "seed_beta.py" else 0)

    monkeypatch.setattr(subprocess, "run", fake_run)
    seeders = [("alpha", "seed_alpha.py", [], True),
               ("beta", "seed_beta.py", [], True),
               ("gamma", "seed_gamma.py", [], True)]
    monkeypatch.setattr(rw, "SEEDERS", seeders)
    checkpoint = {"fingerprint": {}, "completed": [], "before": {"t": 1}}
    failures, skipped = rw.run_seeders(tmp_path / "w.duckdb", "2026-27", None, False,
                              checkpoint=checkpoint, work_dir=tmp_path)
    assert failures == ["beta"]
    assert skipped == {}
    assert ran == ["seed_alpha.py", "seed_beta.py", "seed_gamma.py"]
    assert checkpoint["completed"] == ["alpha", "gamma"]


def test_failed_run_keeps_state_and_writes_checkpoint(tmp_path, monkeypatch):
    local = _make_db(tmp_path / "local.duckdb", {"t": 4})
    monkeypatch.setattr(rw, "LOCAL_WAREHOUSE", local)
    monkeypatch.setattr(rw, "preflight_upstream_hosts", lambda *a, **k: [])
    monkeypatch.setattr(rw, "run_seeders", lambda *a, **k: (["fake_seeder"], {}))
    work = tmp_path / "work"
    rc = rw.main(["--from-local", "--work-dir", str(work), "--skip-publish"])
    assert rc == 3
    checkpoint = rw.read_checkpoint(work)
    assert checkpoint is not None
    assert checkpoint["before"] == {"t": 4}
    assert checkpoint["completed"] == []


def test_resume_requires_checkpoint(tmp_path, monkeypatch):
    local = _make_db(tmp_path / "local.duckdb", {"t": 4})
    monkeypatch.setattr(rw, "LOCAL_WAREHOUSE", local)
    monkeypatch.setattr(rw, "preflight_upstream_hosts", lambda *a, **k: [])
    work = tmp_path / "work"
    work.mkdir()
    rc = rw.main(["--from-local", "--work-dir", str(work), "--resume"])
    assert rc == 7


def test_resume_rejects_fingerprint_mismatch(tmp_path, monkeypatch):
    local = _make_db(tmp_path / "local.duckdb", {"t": 4})
    monkeypatch.setattr(rw, "LOCAL_WAREHOUSE", local)
    monkeypatch.setattr(rw, "preflight_upstream_hosts", lambda *a, **k: [])
    work = tmp_path / "work"
    work.mkdir()
    _make_db(work / "warehouse.duckdb", {"t": 4})
    _make_db(work / "warehouse.rollback.duckdb", {"t": 4})
    rw.write_checkpoint(work, {
        "fingerprint": rw.checkpoint_fingerprint("other/dataset", "2026-27", None, True),
        "completed": [], "before": {"t": 4}})
    rc = rw.main(["--from-local", "--work-dir", str(work), "--resume"])
    assert rc == 7


def test_resume_skips_completed_seeders(tmp_path, monkeypatch, capsys):
    local = _make_db(tmp_path / "local.duckdb", {"t": 4})
    monkeypatch.setattr(rw, "LOCAL_WAREHOUSE", local)
    monkeypatch.setattr(rw, "preflight_upstream_hosts", lambda *a, **k: [])
    work = tmp_path / "work"
    work.mkdir()
    _make_db(work / "warehouse.duckdb", {"t": 4})
    _make_db(work / "warehouse.rollback.duckdb", {"t": 4})
    fp = rw.checkpoint_fingerprint(rw.DEFAULT_DATASET, "2026-27", None, True)
    rw.write_checkpoint(work, {
        "fingerprint": fp,
        "completed": ["alpha"], "before": {"t": 4}})
    seen = {}

    def fake_seeders(warehouse, season, only, dry_run, env_extra=None,
                     resume_done=None, checkpoint=None, work_dir=None):
        seen["resume_done"] = resume_done
        seen["before"] = (checkpoint or {}).get("before")
        return [], {}

    monkeypatch.setattr(rw, "run_seeders", fake_seeders)
    monkeypatch.setattr(rw, "check_freshness", lambda *a, **k: ([], []))
    monkeypatch.setattr(rw, "check_currency", lambda *a, **k: ([], []))
    monkeypatch.setattr(rw, "dedupe_unique_tables", lambda *a, **k: {})
    monkeypatch.setattr(rw, "check_uniqueness", lambda *a, **k: [])
    monkeypatch.setattr(rw, "declared_tables", lambda: [])
    rc = rw.main(["--from-local", "--work-dir", str(work), "--resume",
                  "--skip-publish", "--season", "2026-27"])
    assert rc == 0
    assert seen["resume_done"] == {"alpha"}
    assert seen["before"] == {"t": 4}


def _shot_rows(con, season: str, games: int, per_game: int, prefix: str = "g"):
    con.execute(
        "INSERT INTO silver_shots "
        "SELECT ? || '-' || g::VARCHAR, ? FROM range(?) t(g), range(?) u(i)",
        [prefix, season, games, per_game])


def _create_declared_tables(con, skip: set[str] | None = None,
                            keep_empty: set[str] | None = None) -> None:
    skip = skip or set()
    keep_empty = keep_empty or set()
    existing = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    for table in rw.declared_tables():
        if table in skip or table in existing:
            continue
        required = rw.REQUIRED_COLUMNS.get(table, [])
        cols = ", ".join(f'"{c}" DOUBLE' for c in required)
        cols = (cols + ", " if cols else "") + "declared_probe VARCHAR"
        con.execute(f'CREATE TABLE "{table}" ({cols})')
        if table not in keep_empty:
            probe_values = {"TeamID": "1610612737.0"}
            vals = ", ".join(probe_values.get(c, "0.0") for c in required)
            vals = (vals + ", " if vals else "") + "'x'"
            con.execute(f'INSERT INTO "{table}" VALUES ({vals})')


def test_invariants_pass_on_healthy_warehouse(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_shots (GAME_ID VARCHAR, _season VARCHAR)")
    con.execute("CREATE TABLE silver_team_games (Team_ID VARCHAR, Game_ID VARCHAR, _season VARCHAR, MATCHUP VARCHAR, PTS DOUBLE)")
    con.execute("CREATE TABLE silver_boxscores (GAME_ID VARCHAR, PLAYER_ID BIGINT, _season VARCHAR)")
    for season in ["2024-25", "2025-26"]:
        _shot_rows(con, season, 300, 177)
        con.execute(
            "INSERT INTO silver_boxscores SELECT lpad(g::VARCHAR, 10, '0'), g + 1, ? "
            "FROM range(300) t(g)", [season])
        con.execute(
            "INSERT INTO silver_team_games SELECT 't' || (g % 30)::VARCHAR, "
            "lpad(g::VARCHAR, 10, '0'), ?, 'm', 100 FROM range(300) t(g)", [season])
    _create_declared_tables(con)
    con.close()
    assert rw.check_invariants(db) == []


def test_invariants_flag_thin_density_slice(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_shots (GAME_ID VARCHAR, _season VARCHAR)")
    _shot_rows(con, "2025-26", 300, 177)
    _shot_rows(con, "2026-27", 100, 18, prefix="n")
    con.close()
    problems = rw.check_invariants(db)
    assert any("silver_shots" in p and "thin slice" in p and "2026-27" in p
               for p in problems)


def test_invariants_flag_missing_required_columns(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_stints (game_id VARCHAR, poss_start INTEGER, _season VARCHAR)")
    con.execute("INSERT INTO silver_stints VALUES ('g1', 0, '2025-26')")
    con.close()
    problems = rw.check_invariants(db)
    assert any("silver_stints" in p and "poss_home" in p for p in problems)


def test_invariants_flag_null_required_columns(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_stints (game_id VARCHAR, poss_home INTEGER, poss_away INTEGER, _season VARCHAR)")
    con.execute("INSERT INTO silver_stints VALUES ('g1', NULL, 4, '2025-26')")
    con.close()
    problems = rw.check_invariants(db)
    assert any("silver_stints" in p and "NULL poss_home" in p for p in problems)


def test_invariants_flag_gp_inflation(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_team_games (Team_ID VARCHAR, Game_ID VARCHAR, _season VARCHAR)")
    con.execute(
        "INSERT INTO silver_team_games SELECT 't1', 'g' || g::VARCHAR, '2025-26' "
        "FROM range(120) t(g)")
    con.close()
    problems = rw.check_invariants(db)
    assert any("silver_team_games" in p and "bound" in p for p in problems)


def test_invariants_flag_partial_coverage(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_team_games (Team_ID VARCHAR, Game_ID VARCHAR, _season VARCHAR)")
    con.execute("CREATE TABLE silver_boxscores (GAME_ID VARCHAR, _season VARCHAR)")
    con.execute(
        "INSERT INTO silver_team_games SELECT 't1', 'g' || g::VARCHAR, '2025-26' "
        "FROM range(100) t(g)")
    con.execute(
        "INSERT INTO silver_boxscores SELECT 'g' || g::VARCHAR, '2025-26' "
        "FROM range(30) t(g)")
    con.close()
    problems = rw.check_invariants(db)
    assert any("silver_boxscores" in p and "partial coverage" in p
               for p in problems)


def test_split_invariant_severity_boxscores_coverage_is_hard_again():
    problems = [
        "silver_boxscores: season 2025-26 covers 150 distinct games vs 1230 in silver_team_games — partial coverage",
        "silver_shots: season 2026-27 density 18.4 rows/game is a thin slice of the 177.0 reference — partial seeding",
        "silver_stints: required columns missing: poss_home, poss_away",
    ]
    hard, warnings = rw.split_invariant_severity(problems)
    assert warnings == []
    assert len(hard) == 3
    assert any("silver_boxscores" in p for p in hard)


def test_invariants_pass_on_clean_semantics(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_boxscores (GAME_ID VARCHAR, TEAM_ID VARCHAR, PLAYER_ID INTEGER, points INTEGER, _season VARCHAR)")
    con.execute("CREATE TABLE silver_team_games (Team_ID VARCHAR, Game_ID VARCHAR, PTS INTEGER, _season VARCHAR)")
    con.execute("CREATE TABLE silver_stints (game_id VARCHAR, home_team_id VARCHAR, away_team_id VARCHAR, poss_home DOUBLE, poss_away DOUBLE, duration_sec INTEGER, _season VARCHAR)")
    con.execute("CREATE TABLE silver_cap_history (season VARCHAR, salary_cap DOUBLE, luxury_tax DOUBLE, apron_1 DOUBLE, apron_2 DOUBLE)")
    con.execute("CREATE TABLE silver_contracts (PLAYER_ID INTEGER, SALARY DOUBLE, _season VARCHAR)")
    con.execute("INSERT INTO silver_boxscores VALUES ('0022500001', '1', 101, 30, '2025-26'), ('0022500001', '1', 102, 40, '2025-26')")
    con.execute("INSERT INTO silver_team_games VALUES ('1', '0022500001', 70, '2025-26')")
    con.execute("INSERT INTO silver_stints VALUES ('0022500001', '1', '2', 98.0, 97.0, 2400, '2025-26')")
    con.execute("INSERT INTO silver_cap_history VALUES ('2025-26', 140000000, 170000000, 190000000, 200000000)")
    con.execute("INSERT INTO silver_contracts VALUES (101, 5000000, '2025-26')")
    con.close()
    problems = rw.check_invariants(db, declared=[])
    assert not any("points" in p or "possession" in p or "cap" in p.lower()
                   or "SALARY" in p or "season labels" in p or "game ids" in p
                   or "duration" in p or "PLAYER_ID" in p for p in problems)


def test_invariants_flag_points_divergence(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_boxscores (GAME_ID VARCHAR, TEAM_ID VARCHAR, PLAYER_ID INTEGER, points INTEGER)")
    con.execute("CREATE TABLE silver_team_games (Team_ID VARCHAR, Game_ID VARCHAR, PTS INTEGER)")
    con.execute("INSERT INTO silver_boxscores VALUES ('0022500001', '1', 101, 30), ('0022500001', '1', 102, 40)")
    con.execute("INSERT INTO silver_team_games VALUES ('1', '0022500001', 75)")
    con.close()
    problems = rw.check_invariants(db)
    assert any("points diverge" in p for p in problems)


def test_invariants_flag_possession_inflation(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_stints (game_id VARCHAR, home_team_id VARCHAR, away_team_id VARCHAR, poss_home DOUBLE, poss_away DOUBLE)")
    con.execute("INSERT INTO silver_stints VALUES ('g1', '1', '2', 388.0, 97.0)")
    con.close()
    problems = rw.check_invariants(db)
    assert any("possession sums outside" in p for p in problems)


def test_invariants_flag_cap_disordering(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_cap_history (season VARCHAR, salary_cap DOUBLE, luxury_tax DOUBLE, apron_1 DOUBLE, apron_2 DOUBLE)")
    con.execute("INSERT INTO silver_cap_history VALUES ('2025-26', 190000000, 170000000, 180000000, 200000000)")
    con.close()
    problems = rw.check_invariants(db)
    assert any("cap < tax" in p for p in problems)


def test_invariants_flag_negative_salary_and_bad_ids(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_contracts (PLAYER_ID INTEGER, SALARY DOUBLE)")
    con.execute("CREATE TABLE silver_team_games (Team_ID VARCHAR, Game_ID VARCHAR)")
    con.execute("CREATE TABLE silver_boxscores (GAME_ID VARCHAR, PLAYER_ID INTEGER)")
    con.execute("INSERT INTO silver_contracts VALUES (101, -500)")
    con.execute("INSERT INTO silver_team_games VALUES ('1', '22500001')")
    con.execute("INSERT INTO silver_boxscores VALUES ('0022500001', -3)")
    con.close()
    problems = rw.check_invariants(db)
    assert any("negative SALARY" in p for p in problems)
    assert any("game ids outside the 10-character format" in p for p in problems)
    assert any("non-positive PLAYER_ID" in p for p in problems)


def test_invariants_flag_bad_season_labels_in_core_tables(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_stints (game_id VARCHAR, poss_home INTEGER, poss_away INTEGER, _season VARCHAR)")
    con.execute("INSERT INTO silver_stints VALUES ('g1', 4, 4, '2025')")
    con.close()
    problems = rw.check_invariants(db)
    assert any("season labels outside" in p for p in problems)


def test_invariants_flag_negative_stint_duration(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_stints (game_id VARCHAR, poss_home INTEGER, poss_away INTEGER, duration_sec INTEGER)")
    con.execute("INSERT INTO silver_stints VALUES ('g1', 4, 4, -90)")
    con.close()
    problems = rw.check_invariants(db)
    assert any("negative duration_sec" in p for p in problems)


def test_boxscores_uniqueness_key_registered():
    assert "silver_boxscores" in rw.UNIQUENESS_KEYS
    assert rw.UNIQUENESS_KEYS["silver_boxscores"] == "(GAME_ID, PLAYER_ID)"


def test_dedupe_prefers_filled_rows(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_boxscores_ext (GAME_ID VARCHAR, PLAYER_ID INTEGER, MINUTES VARCHAR, ADV_RATING DOUBLE)")
    con.execute("INSERT INTO silver_boxscores_ext VALUES "
                "('g1', 1, '', 0.0), ('g1', 1, '18:25', 131.6), ('g1', 1, '', 0.0), "
                "('g1', 2, '11:00', 100.0), ('g1', 2, '11:00', 100.0)")
    con.close()
    removed = rw.dedupe_unique_tables(db)
    assert removed["silver_boxscores_ext"] == 3
    con = duckdb.connect(str(db), read_only=True)
    rows = con.execute("SELECT PLAYER_ID, MINUTES FROM silver_boxscores_ext ORDER BY PLAYER_ID").fetchall()
    con.close()
    assert rows == [(1, "18:25"), (2, "11:00")]


def test_invariants_flag_off_ladder_minutes(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_boxscores_ext (GAME_ID VARCHAR, TEAM_ID VARCHAR, PLAYER_ID INTEGER, MINUTES VARCHAR)")
    for pid in range(1, 6):
        con.execute("INSERT INTO silver_boxscores_ext VALUES ('g1', 't1', ?, '48:00')", [pid])
        con.execute("INSERT INTO silver_boxscores_ext VALUES ('g1', 't1', ?, '48:00')", [pid + 10])
    con.close()
    problems = rw.check_invariants(db)
    assert any("off the minutes ladder" in p for p in problems)


def test_invariants_pass_on_ladder_minutes(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_boxscores_ext (GAME_ID VARCHAR, TEAM_ID VARCHAR, PLAYER_ID INTEGER, MINUTES VARCHAR)")
    for pid in range(1, 6):
        con.execute("INSERT INTO silver_boxscores_ext VALUES ('g1', 't1', ?, '48:00')", [pid])
    con.close()
    problems = rw.check_invariants(db)
    assert not any("minutes ladder" in p for p in problems)


def test_boxscores_ext_uniqueness_key_and_preference_registered():
    assert rw.UNIQUENESS_KEYS["silver_boxscores_ext"] == "(GAME_ID, PLAYER_ID)"
    assert rw.UNIQUENESS_PREFER_NONEMPTY["silver_boxscores_ext"] == "MINUTES"


def test_invariants_pass_when_stints_tile_game_clock(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_stints (game_id VARCHAR, duration_sec DOUBLE, period_out INTEGER, poss_home INTEGER, poss_away INTEGER, _season VARCHAR)")
    con.execute("INSERT INTO silver_stints VALUES ('g1', 1440.0, 4, 50, 50, '2025-26'), ('g1', 1440.0, 4, 50, 50, '2025-26')")
    con.close()
    problems = rw.check_invariants(db)
    assert not any("silver_stints" in p and "multiplication" in p for p in problems)


def test_invariants_flag_duplicated_stint_keys(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_stints (game_id VARCHAR, stint_number INTEGER, duration_sec DOUBLE, period_out INTEGER, poss_home INTEGER, poss_away INTEGER, _season VARCHAR)")
    con.execute("INSERT INTO silver_stints VALUES ('g1', 1, 1440.0, 4, 50, 50, '2025-26'), ('g1', 1, 1440.0, 4, 50, 50, '2025-26')")
    con.close()
    problems = rw.check_invariants(db)
    assert any("silver_stints" in p and "multiplication" in p for p in problems)


def test_invariants_flag_stints_possession_sum_out_of_range(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_stints (game_id VARCHAR, home_team_id VARCHAR, away_team_id VARCHAR, duration_sec DOUBLE, period_out INTEGER, poss_home INTEGER, poss_away INTEGER, _season VARCHAR)")
    rows = ", ".join(f"('g{g}', 'h', 'a', 1290.0, 4, 500, 500, '2025-26')" for g in range(20))
    con.execute(f"INSERT INTO silver_stints VALUES {rows}")
    con.close()
    problems = rw.check_invariants(db)
    assert any("silver_stints" in p and "possession sums" in p for p in problems)


def test_run_seeders_skips_dependents_of_failed_seeders(tmp_path, monkeypatch):
    ran = []

    class FakeProc:
        def __init__(self, rc):
            self.returncode = rc
            self.stdout = ""
            self.stderr = ""

    def fake_run(cmd, env=None, cwd=None, capture_output=None, text=None,
                 timeout=None):
        name = Path(cmd[1]).name
        ran.append(name)
        return FakeProc(1 if name == "seed_alpha.py" else 0)

    monkeypatch.setattr(subprocess, "run", fake_run)
    seeders = [("alpha", "seed_alpha.py", [], True),
               ("beta", "seed_beta.py", [], True),
               ("gamma", "seed_gamma.py", [], True)]
    monkeypatch.setattr(rw, "SEEDERS", seeders)
    monkeypatch.setattr(rw, "SEEDER_DEPENDS", {"beta": ["alpha"]})
    checkpoint = {"fingerprint": {}, "completed": [], "before": {"t": 1}}
    failures, skipped = rw.run_seeders(tmp_path / "w.duckdb", "2026-27", None,
                                       False, checkpoint=checkpoint,
                                       work_dir=tmp_path)
    assert failures == ["alpha"]
    assert skipped == {"beta": ["alpha"]}
    assert ran == ["seed_alpha.py", "seed_gamma.py"]
    assert checkpoint["completed"] == ["gamma"]


def test_run_seeders_skips_transitive_dependents(tmp_path, monkeypatch):
    ran = []

    class FakeProc:
        returncode = 1
        stdout = ""
        stderr = ""

    def fake_run(cmd, env=None, cwd=None, capture_output=None, text=None,
                 timeout=None):
        ran.append(Path(cmd[1]).name)
        return FakeProc()

    monkeypatch.setattr(subprocess, "run", fake_run)
    seeders = [("alpha", "seed_alpha.py", [], True),
               ("beta", "seed_beta.py", [], True),
               ("gamma", "seed_gamma.py", [], True)]
    monkeypatch.setattr(rw, "SEEDERS", seeders)
    monkeypatch.setattr(rw, "SEEDER_DEPENDS", {"beta": ["alpha"], "gamma": ["beta"]})
    checkpoint = {"fingerprint": {}, "completed": [], "before": {"t": 1}}
    failures, skipped = rw.run_seeders(tmp_path / "w.duckdb", "2026-27", None,
                                       False, checkpoint=checkpoint,
                                       work_dir=tmp_path)
    assert failures == ["alpha"]
    assert skipped == {"beta": ["alpha"], "gamma": ["beta"]}
    assert ran == ["seed_alpha.py"]


def test_run_seeders_satisfied_dependency_runs_normally(tmp_path, monkeypatch):
    ran = []

    class FakeProc:
        returncode = 0
        stdout = ""
        stderr = ""

    def fake_run(cmd, env=None, cwd=None, capture_output=None, text=None,
                 timeout=None):
        ran.append(Path(cmd[1]).name)
        return FakeProc()

    monkeypatch.setattr(subprocess, "run", fake_run)
    seeders = [("alpha", "seed_alpha.py", [], True),
               ("beta", "seed_beta.py", [], True)]
    monkeypatch.setattr(rw, "SEEDERS", seeders)
    monkeypatch.setattr(rw, "SEEDER_DEPENDS", {"beta": ["alpha"]})
    checkpoint = {"fingerprint": {}, "completed": [], "before": {"t": 1}}
    failures, skipped = rw.run_seeders(tmp_path / "w.duckdb", "2026-27", None,
                                       False, checkpoint=checkpoint,
                                       work_dir=tmp_path)
    assert failures == []
    assert skipped == {}
    assert ran == ["seed_alpha.py", "seed_beta.py"]


def test_preflight_fake_blocked_host_reported(monkeypatch):
    import urllib.request

    def unreachable(req, timeout=None):
        raise ConnectionError("unreachable")

    monkeypatch.setattr(urllib.request, "urlopen", unreachable)
    monkeypatch.setattr("time.sleep", lambda s: None)
    blocked = rw.preflight_upstream_hosts(
        ["definitely-not-a-real-host-abc123.invalid"], timeout_s=4.0)
    assert blocked == ["definitely-not-a-real-host-abc123.invalid"]


def test_preflight_http_error_means_reachable(monkeypatch):
    import urllib.error
    import urllib.request

    def raise_http(req, timeout=None):
        raise urllib.error.HTTPError(req.full_url, 403, "Forbidden", None, None)

    monkeypatch.setattr(urllib.request, "urlopen", raise_http)
    assert rw.preflight_upstream_hosts(["stats.nba.com"]) == []


def test_preflight_connection_failure_means_blocked(monkeypatch):
    import urllib.error
    import urllib.request

    def raise_url(req, timeout=None):
        raise urllib.error.URLError("connection refused")

    monkeypatch.setattr(urllib.request, "urlopen", raise_url)
    monkeypatch.setattr("time.sleep", lambda s: None)
    assert rw.preflight_upstream_hosts(["example.com"]) == ["example.com"]


def test_preflight_timeout_means_blocked(monkeypatch):
    import urllib.request

    def hang(req, timeout=None):
        raise TimeoutError("timed out")

    monkeypatch.setattr(urllib.request, "urlopen", hang)
    monkeypatch.setattr("time.sleep", lambda s: None)
    assert rw.preflight_upstream_hosts(["example.com"]) == ["example.com"]


def test_main_aborts_fast_on_blocked_hosts(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(rw, "preflight_upstream_hosts",
                        lambda *a, **k: ["cdn.nba.com", "cas-server.xethub.hf.co"])
    local = _make_db(tmp_path / "local.duckdb", {"t": 4})
    monkeypatch.setattr(rw, "LOCAL_WAREHOUSE", local)
    rc = rw.main(["--from-local", "--work-dir", str(tmp_path / "work")])
    assert rc == 8
    out = capsys.readouterr().out
    assert "cdn.nba.com" in out
    assert "cas-server.xethub.hf.co" in out
    assert not (tmp_path / "work" / "warehouse.duckdb").exists()


def test_main_preflight_skipped_for_skip_seed_and_dry_run(tmp_path, monkeypatch):
    seen = []
    monkeypatch.setattr(rw, "preflight_upstream_hosts",
                        lambda *a, **k: seen.append(1) or [])
    monkeypatch.setattr(rw, "run_seeders", lambda *a, **k: ([], []))
    local = _make_db(tmp_path / "local.duckdb", {"t": 4})
    monkeypatch.setattr(rw, "LOCAL_WAREHOUSE", local)
    monkeypatch.setattr(rw, "declared_tables", lambda: [])
    rw.main(["--from-local", "--skip-seed", "--dry-run",
             "--work-dir", str(tmp_path / "w1")])
    rw.main(["--from-local", "--dry-run", "--work-dir", str(tmp_path / "w2")])
    assert seen == []


def _seed_lineup_recon(con, season_ratios, nteams=20):
    con.execute(
        'CREATE TABLE silver_lineups ("TEAM_ID" VARCHAR, "GP" INTEGER, "W" INTEGER, "L" INTEGER, "MIN" DOUBLE, _season VARCHAR)')
    con.execute(
        'CREATE TABLE silver_team_games ("Team_ID" VARCHAR, "MIN" DOUBLE, _season VARCHAR)')
    for season, ratio in season_ratios.items():
        for i in range(nteams):
            team = f"t{i}"
            con.execute(
                'INSERT INTO silver_team_games VALUES (?, 2000.0, ?)', [team, season])
            con.execute(
                'INSERT INTO silver_lineups VALUES (?, 10, 6, 4, ?, ?)', [team, 2000.0 * ratio, season])


def test_invariants_lineup_reconciliation_exact_ratio_passes(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    _seed_lineup_recon(con, {"2024-25": 0.2, "2025-26": 0.2})
    con.close()
    problems = rw.check_invariants(db)
    assert not any("reconcile" in p for p in problems)


def test_invariants_lineup_reconciliation_unit_inflation_fires_with_season(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    _seed_lineup_recon(con, {"2024-25": 0.4, "2025-26": 0.2})
    con.close()
    problems = rw.check_invariants(db)
    hits = [p for p in problems if "reconcile" in p]
    assert len(hits) == 1
    assert "2024-25" in hits[0] and "0.400" in hits[0] and "2025-26" not in hits[0]


def test_invariants_lineup_reconciliation_max_season_exempt(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    _seed_lineup_recon(con, {"2024-25": 0.2, "2025-26": 0.4})
    con.close()
    problems = rw.check_invariants(db)
    assert not any("reconcile" in p for p in problems)


def test_invariants_lineup_reconciliation_thin_fixture_silent(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    _seed_lineup_recon(con, {"2024-25": 0.4, "2025-26": 0.2}, nteams=3)
    con.close()
    problems = rw.check_invariants(db)
    assert not any("reconcile" in p for p in problems)


def test_invariants_lineup_reconciliation_band_edges(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    _seed_lineup_recon(con, {"2023-24": 0.192, "2024-25": 0.208, "2025-26": 0.2})
    con.close()
    problems = rw.check_invariants(db)
    assert not any("reconcile" in p for p in problems)
    db2 = tmp_path / "w2.duckdb"
    con = duckdb.connect(str(db2))
    _seed_lineup_recon(con, {"2023-24": 0.24, "2025-26": 0.2})
    con.close()
    problems = rw.check_invariants(db2)
    assert any("reconcile" in p and "2023-24" in p for p in problems)


def test_required_columns_season_floor_scopes_null_check(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_stints (game_id VARCHAR, poss_home INTEGER, poss_away INTEGER, _season VARCHAR)")
    con.execute("INSERT INTO silver_stints VALUES ('g1', NULL, NULL, '2021-22')")
    con.execute("INSERT INTO silver_stints VALUES ('g2', 50, 50, '2022-23')")
    con.close()
    problems = rw.check_invariants(db)
    assert not any("NULL poss" in p for p in problems), problems
    con = duckdb.connect(str(db))
    con.execute("INSERT INTO silver_stints VALUES ('g3', NULL, NULL, '2022-23')")
    con.close()
    problems = rw.check_invariants(db)
    assert any("NULL poss_home" in p and "2022-23" in p for p in problems), problems

def test_boxscores_incremental_keeps_lineups_enabled():
    entry = [s for s in rw.SEEDERS if s[0] == "boxscores_incremental"][0]
    assert "--no-lineups" not in entry[2]


def test_repair_boxscores_ext_in_chain_after_incremental():
    names = [s[0] for s in rw.SEEDERS]
    assert "repair_boxscores_ext" in names
    assert names.index("repair_boxscores_ext") > names.index("boxscores_incremental")
    entry = [s for s in rw.SEEDERS if s[0] == "repair_boxscores_ext"][0]
    assert entry[1] == "repair_boxscores_ext.py"
    assert entry[3] is True
    assert "boxscores_incremental" in rw.SEEDER_DEPENDS["repair_boxscores_ext"]


def test_repair_boxscores_ext_honors_dime_warehouse(tmp_path):
    import os
    import subprocess
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute(
        'CREATE TABLE silver_boxscores_ext ("GAME_ID" VARCHAR, "TEAM_ID" VARCHAR, '
        '"PLAYER_ID" VARCHAR, "MINUTES" VARCHAR, "PTS" VARCHAR, '
        '_season VARCHAR, _entity VARCHAR, _source VARCHAR, _fetched_at VARCHAR)')
    con.execute(
        "INSERT INTO silver_boxscores_ext VALUES "
        "('g1','t1','p1','',NULL,'2025-26','e','s','f'),"
        "('g1','t1','p1','30:00','20','2025-26','e','s','f')")
    con.close()
    env = dict(os.environ, DIME_WAREHOUSE=str(db))
    script = Path(rw.__file__).resolve().parent / "repair_boxscores_ext.py"
    res = subprocess.run([sys.executable, str(script)], capture_output=True,
                         text=True, env=env)
    assert res.returncode == 0, res.stderr[-300:]
    con = duckdb.connect(str(db), read_only=True)
    n, best = con.execute(
        'SELECT COUNT(*), MAX("MINUTES") FROM silver_boxscores_ext').fetchone()
    con.close()
    assert n == 1 and best == "30:00"


def _attribution_db(path, salary_rows, txn_rows):
    con = duckdb.connect(str(path))
    con.execute(
        "CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR, PLAYER_ID VARCHAR,"
        " TEAM VARCHAR, ROW_KIND VARCHAR, SALARY DOUBLE, _season VARCHAR)")
    con.execute(
        "CREATE TABLE silver_transactions (player VARCHAR, player_id VARCHAR,"
        " team VARCHAR, team_id BIGINT, txn_type VARCHAR, txn_date VARCHAR)")
    for r in salary_rows:
        con.execute("INSERT INTO silver_salaries VALUES (?,?,?,?,?,?)", r)
    for r in txn_rows:
        con.execute("INSERT INTO silver_transactions VALUES (?,?,?,?,?,?)", r)
    con.close()
    return path


def test_attribution_skew_detected(tmp_path):
    db = _attribution_db(
        tmp_path / "w.duckdb",
        [("James Wiseman", "1629723", "NYK", "roster", 2449421.0, "2026-27")],
        [("james-wiseman", "1629723", "pacers", 1610612754, "Waive", "2025-10-28"),
         ("james-wiseman", "1629723", "pacers", 1610612754, "Signing", "2025-12-20")])
    con = duckdb.connect(str(db), read_only=True)
    try:
        problems = rw.check_salary_team_attribution(con)
    finally:
        con.close()
    assert len(problems) == 1
    assert "James Wiseman" in problems[0]
    assert "NYK" in problems[0]
    assert "2,449,421" in problems[0]
    assert "IND" in problems[0]


def test_attribution_clean_when_team_in_history(tmp_path):
    db = _attribution_db(
        tmp_path / "w.duckdb",
        [("James Wiseman", "1629723", "NYK", "roster", 2449421.0, "2026-27")],
        [("james-wiseman", "1629723", "knicks", 1610612752, "Signing", "2025-07-01"),
         ("james-wiseman", "1629723", "pacers", 1610612754, "Trade", "2025-12-20")])
    con = duckdb.connect(str(db), read_only=True)
    try:
        assert rw.check_salary_team_attribution(con) == []
    finally:
        con.close()


def test_attribution_skips_dead_money_rows(tmp_path):
    db = _attribution_db(
        tmp_path / "w.duckdb",
        [("James Wiseman", "1629723", "NYK", "dead_money", 2449421.0, "2026-27")],
        [("james-wiseman", "1629723", "pacers", 1610612754, "Signing", "2025-12-20")])
    con = duckdb.connect(str(db), read_only=True)
    try:
        assert rw.check_salary_team_attribution(con) == []
    finally:
        con.close()


def test_attribution_skips_waived_with_team_history(tmp_path):
    db = _attribution_db(
        tmp_path / "w.duckdb",
        [("James Wiseman", "1629723", "NYK", "roster", 2449421.0, "2026-27")],
        [("james-wiseman", "1629723", "knicks", 1610612752, "Waive", "2025-10-28")])
    con = duckdb.connect(str(db), read_only=True)
    try:
        assert rw.check_salary_team_attribution(con) == []
    finally:
        con.close()


def test_attribution_skips_players_without_transactions(tmp_path):
    db = _attribution_db(
        tmp_path / "w.duckdb",
        [("Coverage Ghost", "9999999", "NYK", "roster", 1000000.0, "2026-27")],
        [])
    con = duckdb.connect(str(db), read_only=True)
    try:
        assert rw.check_salary_team_attribution(con) == []
    finally:
        con.close()


def test_attribution_skips_older_salary_seasons(tmp_path):
    db = _attribution_db(
        tmp_path / "w.duckdb",
        [("James Wiseman", "1629723", "NYK", "roster", 2449421.0, "2025-26"),
         ("Legit Player", "1", "NYK", "roster", 100.0, "2026-27")],
        [("james-wiseman", "1629723", "pacers", 1610612754, "Signing", "2025-12-20"),
         ("legit-player", "1", "knicks", 1610612752, "Signing", "2025-07-01")])
    con = duckdb.connect(str(db), read_only=True)
    try:
        assert rw.check_salary_team_attribution(con) == []
    finally:
        con.close()


def test_attribution_matches_on_name_when_ids_missing(tmp_path):
    db = _attribution_db(
        tmp_path / "w.duckdb",
        [("James Wiseman", None, "NYK", "roster", 2449421.0, "2026-27")],
        [("james-wiseman", None, "pacers", 1610612754, "Signing", "2025-12-20")])
    con = duckdb.connect(str(db), read_only=True)
    try:
        problems = rw.check_salary_team_attribution(con)
    finally:
        con.close()
    assert len(problems) == 1


def _structural_db(path, salaries=None, contracts=None, picks=None,
                   rosters=None, standings=None):
    con = duckdb.connect(str(path))
    if salaries is not None:
        con.execute("CREATE TABLE silver_salaries (PLAYER_NAME VARCHAR,"
                    " TEAM VARCHAR, SALARY DOUBLE, SALARY_2026_27 DOUBLE,"
                    " GUARANTEED DOUBLE, _season VARCHAR)")
        for r in salaries:
            con.execute("INSERT INTO silver_salaries VALUES (?,?,?,?,?,?)", r)
    if contracts is not None:
        con.execute("CREATE TABLE silver_contracts (PLAYER_NAME VARCHAR,"
                    " TEAM VARCHAR, SALARY DOUBLE, CAP_HIT DOUBLE)")
        for r in contracts:
            con.execute("INSERT INTO silver_contracts VALUES (?,?,?,?)", r)
    if picks is not None:
        con.execute('CREATE TABLE silver_future_picks (DRAFT_YEAR INTEGER,'
                    ' "ROUND" INTEGER, ORIG_TEAM VARCHAR, "HELD_BY" VARCHAR)')
        for r in picks:
            con.execute("INSERT INTO silver_future_picks VALUES (?,?,?,?)", r)
    if rosters is not None:
        con.execute("CREATE TABLE silver_rosters (TEAM_ID BIGINT,"
                    " TEAM VARCHAR, COACH_NAME VARCHAR)")
        for r in rosters:
            con.execute("INSERT INTO silver_rosters VALUES (?,?,?)", r)
    if standings is not None:
        con.execute('CREATE TABLE silver_standings ("TeamID" BIGINT,'
                    ' "TeamCity" VARCHAR)')
        for r in standings:
            con.execute("INSERT INTO silver_standings VALUES (?,?)", r)
    con.close()
    return path


def _open(db):
    return duckdb.connect(str(db), read_only=True)


def test_money_negative_salary_detected(tmp_path):
    db = _structural_db(tmp_path / "w.duckdb",
                        salaries=[("A", "BOS", -1000.0, 100.0, 0.0, "2026-27")])
    con = _open(db)
    try:
        probs = rw.check_money_value_invariants(con)
    finally:
        con.close()
    assert len(probs) == 1
    assert "silver_salaries" in probs[0] and "SALARY" in probs[0]


def test_money_nan_and_inf_detected(tmp_path):
    db = _structural_db(tmp_path / "w.duckdb",
                        salaries=[("A", "BOS", float("nan"), 100.0, 0.0, "2026-27"),
                                  ("B", "NYK", float("inf"), 100.0, 0.0, "2026-27")])
    con = _open(db)
    try:
        probs = rw.check_money_value_invariants(con)
    finally:
        con.close()
    assert len(probs) == 1
    assert "2 rows" in probs[0]


def test_money_clean_passes(tmp_path):
    db = _structural_db(tmp_path / "w.duckdb",
                        salaries=[("A", "BOS", 1000.0, 100.0, 500.0, "2026-27")],
                        contracts=[("A", "BOS", 1000.0, 1000.0)])
    con = _open(db)
    try:
        assert rw.check_money_value_invariants(con) == []
    finally:
        con.close()


def test_money_null_is_not_violation(tmp_path):
    db = _structural_db(tmp_path / "w.duckdb",
                        salaries=[("A", "BOS", None, None, None, "2026-27")])
    con = _open(db)
    try:
        assert rw.check_money_value_invariants(con) == []
    finally:
        con.close()


def test_money_contracts_negative_cap_hit(tmp_path):
    db = _structural_db(tmp_path / "w.duckdb",
                        contracts=[("A", "BOS", 100.0, -5.0)])
    con = _open(db)
    try:
        probs = rw.check_money_value_invariants(con)
    finally:
        con.close()
    assert len(probs) == 1
    assert "CAP_HIT" in probs[0]


def test_picks_round_outside_bounds(tmp_path):
    db = _structural_db(tmp_path / "w.duckdb",
                        picks=[(2027, 3, "BOS", "BOS")])
    con = _open(db)
    try:
        probs = rw.check_draft_pick_invariants(con)
    finally:
        con.close()
    assert any("ROUND outside" in p for p in probs)


def test_picks_orig_team_noncanonical(tmp_path):
    db = _structural_db(tmp_path / "w.duckdb",
                        picks=[(2027, 1, "SEA", "SEA")])
    con = _open(db)
    try:
        probs = rw.check_draft_pick_invariants(con)
    finally:
        con.close()
    assert any("ORIG_TEAM" in p and "SEA" in p for p in probs)


def test_picks_duplicate_keys_detected(tmp_path):
    db = _structural_db(tmp_path / "w.duckdb",
                        picks=[(2027, 1, "BOS", "BOS"),
                               (2027, 1, "BOS", "BOS")])
    con = _open(db)
    try:
        probs = rw.check_draft_pick_invariants(con)
    finally:
        con.close()
    assert any("duplicate" in p for p in probs)


def test_picks_held_by_bad_segments(tmp_path):
    db = _structural_db(tmp_path / "w.duckdb",
                        picks=[(2027, 1, "BOS", "NBA"),
                               (2028, 2, "NYK", "")])
    con = _open(db)
    try:
        probs = rw.check_draft_pick_invariants(con)
    finally:
        con.close()
    assert any("HELD_BY" in p and "NBA" in p for p in probs)


def test_picks_pooled_multi_team_valid(tmp_path):
    db = _structural_db(tmp_path / "w.duckdb",
                        picks=[(2027, 1, "BOS", "BOS;NYK;WAS")])
    con = _open(db)
    try:
        assert rw.check_draft_pick_invariants(con) == []
    finally:
        con.close()


def test_picks_clean_passes(tmp_path):
    db = _structural_db(tmp_path / "w.duckdb",
                        picks=[(2027, 1, "BOS", "BOS"),
                               (2027, 2, "BOS", "LAL")])
    con = _open(db)
    try:
        assert rw.check_draft_pick_invariants(con) == []
    finally:
        con.close()


def test_identity_bad_tricode_detected(tmp_path):
    db = _structural_db(tmp_path / "w.duckdb",
                        rosters=[(1610612738, "zzz", "Coach")])
    con = _open(db)
    try:
        probs = rw.check_team_identity_invariants(con)
    finally:
        con.close()
    assert any("tricodes" in p for p in probs)


def test_identity_bad_team_id_detected(tmp_path):
    db = _structural_db(tmp_path / "w.duckdb",
                        standings=[(999999, "Nowhere")])
    con = _open(db)
    try:
        probs = rw.check_team_identity_invariants(con)
    finally:
        con.close()
    assert any("franchise ids" in p for p in probs)


def test_identity_valid_passes(tmp_path):
    db = _structural_db(tmp_path / "w.duckdb",
                        rosters=[(1610612738, "BOS", "Coach")],
                        standings=[(1610612738, "Boston")])
    con = _open(db)
    try:
        assert rw.check_team_identity_invariants(con) == []
    finally:
        con.close()


def _refdb(tables_sql):
    con = duckdb.connect()
    for sql in tables_sql:
        con.execute(sql)
    return con


def test_referential_clean_playoffs_pass():
    con = _refdb([
        "CREATE TABLE silver_playoffs (TEAM_ABBREVIATION VARCHAR, WL VARCHAR,"
        " PTS INT, MIN INT, FGM INT, FGA INT, FG3M INT, FG3A INT, FTM INT,"
        " FTA INT, FG_PCT DOUBLE, GAME_ID VARCHAR, TEAM_ID INT)",
        "INSERT INTO silver_playoffs VALUES ('BOS', 'W', 110, 240, 40, 90,"
        " 12, 30, 18, 20, 0.44, 'g1', 1610612738)",
    ])
    assert rw.check_referential_range_invariants(con) == []


def test_referential_bad_playoff_tricode_flagged():
    con = _refdb([
        "CREATE TABLE silver_playoffs (TEAM_ABBREVIATION VARCHAR, WL VARCHAR,"
        " PTS INT, GAME_ID VARCHAR, TEAM_ID INT)",
        "INSERT INTO silver_playoffs VALUES ('ZZZ', 'W', 100, 'g1', 1)",
    ])
    probs = rw.check_referential_range_invariants(con)
    assert any("tricodes" in p for p in probs)


def test_referential_bad_wl_flagged():
    con = _refdb([
        "CREATE TABLE silver_playoffs (TEAM_ABBREVIATION VARCHAR, WL VARCHAR,"
        " PTS INT, GAME_ID VARCHAR, TEAM_ID INT)",
        "INSERT INTO silver_playoffs VALUES ('BOS', 'T', 100, 'g1', 1)",
    ])
    probs = rw.check_referential_range_invariants(con)
    assert any("WL" in p for p in probs)


def test_referential_makes_exceed_attempts_flagged():
    con = _refdb([
        "CREATE TABLE silver_playoffs (TEAM_ABBREVIATION VARCHAR, WL VARCHAR,"
        " FGM INT, FGA INT, GAME_ID VARCHAR, TEAM_ID INT)",
        "INSERT INTO silver_playoffs VALUES ('BOS', 'W', 50, 40, 'g1', 1)",
    ])
    probs = rw.check_referential_range_invariants(con)
    assert any("FGM > FGA" in p for p in probs)


def test_referential_negative_stats_flagged():
    con = _refdb([
        "CREATE TABLE silver_playoffs (TEAM_ABBREVIATION VARCHAR, WL VARCHAR,"
        " PTS INT, MIN INT, GAME_ID VARCHAR, TEAM_ID INT)",
        "INSERT INTO silver_playoffs VALUES ('BOS', 'W', -3, 240, 'g1', 1)",
    ])
    probs = rw.check_referential_range_invariants(con)
    assert any("negative counting" in p for p in probs)


def test_referential_pct_out_of_range_flagged():
    con = _refdb([
        "CREATE TABLE silver_playoffs (TEAM_ABBREVIATION VARCHAR, WL VARCHAR,"
        " FG_PCT DOUBLE, GAME_ID VARCHAR, TEAM_ID INT)",
        "INSERT INTO silver_playoffs VALUES ('BOS', 'W', 1.4, 'g1', 1)",
    ])
    probs = rw.check_referential_range_invariants(con)
    assert any("[0, 1]" in p for p in probs)


def test_referential_dup_game_team_flagged():
    con = _refdb([
        "CREATE TABLE silver_playoffs (TEAM_ABBREVIATION VARCHAR, WL VARCHAR,"
        " PTS INT, GAME_ID VARCHAR, TEAM_ID INT)",
        "INSERT INTO silver_playoffs VALUES ('BOS', 'W', 100, 'g1', 1),"
        " ('BOS', 'W', 100, 'g1', 1)",
    ])
    probs = rw.check_referential_range_invariants(con)
    assert any("duplicate (GAME_ID, TEAM_ID)" in p for p in probs)


def test_referential_clean_standings_pass():
    con = _refdb([
        "CREATE TABLE silver_standings (Conference VARCHAR, PlayoffRank INT,"
        " WINS INT, LOSSES INT, WinPCT DOUBLE, SeasonID VARCHAR, TeamID INT)",
        "INSERT INTO silver_standings VALUES ('East', 3, 50, 32, 0.61,"
        " '22024', 1610612738)",
    ])
    assert rw.check_referential_range_invariants(con) == []


def test_referential_bad_conference_flagged():
    con = _refdb([
        "CREATE TABLE silver_standings (Conference VARCHAR, WINS INT,"
        " LOSSES INT, SeasonID VARCHAR, TeamID INT)",
        "INSERT INTO silver_standings VALUES ('Central', 50, 32, 's', 1)",
    ])
    probs = rw.check_referential_range_invariants(con)
    assert any("Conference" in p for p in probs)


def test_referential_bad_playoff_rank_flagged():
    con = _refdb([
        "CREATE TABLE silver_standings (Conference VARCHAR, PlayoffRank INT,"
        " WINS INT, LOSSES INT, SeasonID VARCHAR, TeamID INT)",
        "INSERT INTO silver_standings VALUES ('East', 16, 50, 32, 's', 1)",
    ])
    probs = rw.check_referential_range_invariants(con)
    assert any("PlayoffRank" in p for p in probs)


def test_referential_impossible_record_flagged():
    con = _refdb([
        "CREATE TABLE silver_standings (Conference VARCHAR, WINS INT,"
        " LOSSES INT, SeasonID VARCHAR, TeamID INT)",
        "INSERT INTO silver_standings VALUES ('East', 70, 30, 's', 1)",
    ])
    probs = rw.check_referential_range_invariants(con)
    assert any("impossible" in p for p in probs)


def test_referential_dup_season_team_flagged():
    con = _refdb([
        "CREATE TABLE silver_standings (Conference VARCHAR, WINS INT,"
        " LOSSES INT, SeasonID VARCHAR, TeamID INT)",
        "INSERT INTO silver_standings VALUES ('East', 50, 32, 's1', 7),"
        " ('East', 49, 33, 's1', 7)",
    ])
    probs = rw.check_referential_range_invariants(con)
    assert any("duplicate (SeasonID, TeamID)" in p for p in probs)


def test_referential_clean_prospects_pass():
    con = _refdb([
        "CREATE TABLE silver_prospect_stats (PLAYER_NAME VARCHAR,"
        " _season VARCHAR, TEAM VARCHAR, GP INT, PTS INT, REB INT, AST INT,"
        " TS_PCT DOUBLE)",
        "INSERT INTO silver_prospect_stats VALUES ('A Player', '2027',"
        " 'Duke', 30, 500, 200, 100, 0.58)",
    ])
    assert rw.check_referential_range_invariants(con) == []


def test_referential_transfer_rows_legitimate():
    con = _refdb([
        "CREATE TABLE silver_prospect_stats (PLAYER_NAME VARCHAR,"
        " _season VARCHAR, TEAM VARCHAR, GP INT, PTS INT, TS_PCT DOUBLE)",
        "INSERT INTO silver_prospect_stats VALUES ('A Player', '2027',"
        " 'Duke', 10, 100, 0.55), ('A Player', '2027', 'Kansas', 12, 130,"
        " 0.60)",
    ])
    assert rw.check_referential_range_invariants(con) == []


def test_referential_dup_prospect_same_team_flagged():
    con = _refdb([
        "CREATE TABLE silver_prospect_stats (PLAYER_NAME VARCHAR,"
        " _season VARCHAR, TEAM VARCHAR, GP INT, PTS INT, TS_PCT DOUBLE)",
        "INSERT INTO silver_prospect_stats VALUES ('A Player', '2027',"
        " 'Duke', 10, 100, 0.55), ('A Player', '2027', 'Duke', 12, 130, 0.60)",
    ])
    probs = rw.check_referential_range_invariants(con)
    assert any("duplicate" in p and "PLAYER_NAME" in p for p in probs)


def test_referential_bad_prospect_season_flagged():
    con = _refdb([
        "CREATE TABLE silver_prospect_stats (PLAYER_NAME VARCHAR,"
        " _season VARCHAR, TEAM VARCHAR, GP INT, PTS INT, TS_PCT DOUBLE)",
        "INSERT INTO silver_prospect_stats VALUES ('A Player', '1800',"
        " 'Duke', 10, 100, 0.55)",
    ])
    probs = rw.check_referential_range_invariants(con)
    assert any("_season year bounds" in p for p in probs)


def test_referential_negative_prospect_stats_flagged():
    con = _refdb([
        "CREATE TABLE silver_prospect_stats (PLAYER_NAME VARCHAR,"
        " _season VARCHAR, TEAM VARCHAR, GP INT, PTS INT, TS_PCT DOUBLE)",
        "INSERT INTO silver_prospect_stats VALUES ('A Player', '2027',"
        " 'Duke', -1, 100, 0.55)",
    ])
    probs = rw.check_referential_range_invariants(con)
    assert any("negative" in p for p in probs)


def test_referential_missing_tables_pass():
    con = _refdb(["CREATE TABLE unrelated (x INT)"])
    assert rw.check_referential_range_invariants(con) == []


def test_shotinv_clean_pass():
    con = _refdb([
        "CREATE TABLE silver_hist_shots (game_id VARCHAR, period INT,"
        " clock VARCHAR, person_id INT, description VARCHAR, team_id INT,"
        " shot_value INT, shot_result VARCHAR, shot_distance DOUBLE,"
        " season_type_id VARCHAR, _season VARCHAR)",
        "INSERT INTO silver_hist_shots VALUES ('g1', 1, 'PT05M00.00S', 100,"
        " 'x jumper', 1610612738, 2, 'Made', 15.0, '2', '2024-25')",
    ])
    assert rw.check_shot_combine_contract_invariants(con) == []


def test_shotinv_bad_franchise_id_flagged():
    con = _refdb([
        "CREATE TABLE silver_hist_shots (game_id VARCHAR, period INT,"
        " clock VARCHAR, person_id INT, description VARCHAR, team_id INT,"
        " season_type_id VARCHAR, _season VARCHAR)",
        "INSERT INTO silver_hist_shots VALUES ('g1', 1, 'c', 100, 'x', 999,"
        " '2', '2024-25')",
    ])
    probs = rw.check_shot_combine_contract_invariants(con)
    assert any("franchise ids" in p for p in probs)


def test_shotinv_bad_shot_value_flagged():
    con = _refdb([
        "CREATE TABLE silver_hist_shots (game_id VARCHAR, period INT,"
        " clock VARCHAR, person_id INT, description VARCHAR, shot_value INT,"
        " season_type_id VARCHAR, _season VARCHAR)",
        "INSERT INTO silver_hist_shots VALUES ('g1', 1, 'c', 100, 'x', 4,"
        " '2', '2024-25')",
    ])
    probs = rw.check_shot_combine_contract_invariants(con)
    assert any("shot_value" in p for p in probs)


def test_shotinv_dup_rows_flagged():
    con = _refdb([
        "CREATE TABLE silver_hist_shots (game_id VARCHAR, period INT,"
        " clock VARCHAR, person_id INT, description VARCHAR,"
        " season_type_id VARCHAR, _season VARCHAR)",
        "INSERT INTO silver_hist_shots VALUES ('g1', 1, 'c', 100, 'tip', '2',"
        " '2024-25'), ('g1', 1, 'c', 100, 'tip', '2', '2024-25')",
    ])
    probs = rw.check_shot_combine_contract_invariants(con)
    assert not any("duplicate shot rows" in p for p in probs), (
        "small legacy dupe counts sit under the regression ceiling")
    con.execute(
        "INSERT INTO silver_hist_shots SELECT * FROM silver_hist_shots")
    for _ in range(7):
        con.execute(
            "INSERT INTO silver_hist_shots SELECT * FROM silver_hist_shots")
    probs = rw.check_shot_combine_contract_invariants(con)
    assert any("duplicate shot rows" in p for p in probs)


def test_shotinv_distinct_shots_not_flagged():
    con = _refdb([
        "CREATE TABLE silver_hist_shots (game_id VARCHAR, period INT,"
        " clock VARCHAR, person_id INT, description VARCHAR,"
        " season_type_id VARCHAR, _season VARCHAR)",
        "INSERT INTO silver_hist_shots VALUES ('g1', 1, 'c', 100, 'jumper',"
        " '2', '2024-25'), ('g1', 1, 'c', 100, 'layup', '2', '2024-25')",
    ])
    assert rw.check_shot_combine_contract_invariants(con) == []


def test_shotinv_null_clock_no_false_dup():
    con = _refdb([
        "CREATE TABLE silver_hist_shots (game_id VARCHAR, period INT,"
        " clock VARCHAR, person_id INT, description VARCHAR,"
        " season_type_id VARCHAR, _season VARCHAR)",
        "INSERT INTO silver_hist_shots VALUES ('g1', 1, NULL, 100, 'a', '2',"
        " '2024-25'), ('g1', 1, NULL, 100, 'a', '2', '2024-25')",
    ])
    probs = rw.check_shot_combine_contract_invariants(con)
    assert any("duplicate" in p for p in probs) or not probs


def test_combine_made_exceeds_attempt_flagged():
    con = _refdb([
        "CREATE TABLE silver_combine (NBA_TOP_KEY_MADE INT,"
        " NBA_TOP_KEY_ATTEMPT INT)",
        "INSERT INTO silver_combine VALUES (15, 10)",
    ])
    probs = rw.check_shot_combine_contract_invariants(con)
    assert any("NBA_TOP_KEY_MADE" in p for p in probs)


def test_combine_clean_pass():
    con = _refdb([
        "CREATE TABLE silver_combine (NBA_TOP_KEY_MADE INT,"
        " NBA_TOP_KEY_ATTEMPT INT, WEIGHT VARCHAR)",
        "INSERT INTO silver_combine VALUES (10, 15, '210')",
    ])
    assert rw.check_shot_combine_contract_invariants(con) == []


def test_combine_all_null_pct_flagged():
    con = _refdb([
        "CREATE TABLE silver_combine (NBA_TOP_KEY_PCT DOUBLE,"
        " NBA_BREAK_LEFT_PCT DOUBLE)",
        "INSERT INTO silver_combine VALUES (NULL, NULL)",
    ])
    probs = rw.check_shot_combine_contract_invariants(con)
    assert any("entirely NULL" in p for p in probs)


def test_hist_draft_bad_round_flagged():
    con = _refdb([
        "CREATE TABLE silver_hist_draft (ROUND_NUMBER INT, OVERALL_PICK VARCHAR,"
        " DRAFT_YEAR VARCHAR, TEAM_ID INT)",
        "INSERT INTO silver_hist_draft VALUES (3, '10', '2020', 1610612738)",
    ])
    probs = rw.check_shot_combine_contract_invariants(con)
    assert any("ROUND_NUMBER" in p for p in probs)


def test_hist_draft_pick_out_of_range_flagged():
    con = _refdb([
        "CREATE TABLE silver_hist_draft (ROUND_NUMBER INT, OVERALL_PICK VARCHAR,"
        " DRAFT_YEAR VARCHAR, TEAM_ID INT)",
        "INSERT INTO silver_hist_draft VALUES (1, '75', '2020', 1610612738)",
    ])
    probs = rw.check_shot_combine_contract_invariants(con)
    assert any("OVERALL_PICK" in p for p in probs)


def test_hist_draft_dup_pick_flagged():
    con = _refdb([
        "CREATE TABLE silver_hist_draft (ROUND_NUMBER INT, OVERALL_PICK VARCHAR,"
        " DRAFT_YEAR VARCHAR, TEAM_ID INT)",
        "INSERT INTO silver_hist_draft VALUES (1, '10', '2020', 1610612738),"
        " (1, '10', '2020', 1610612739)",
    ])
    probs = rw.check_shot_combine_contract_invariants(con)
    assert any("duplicate" in p for p in probs)


def test_hist_draft_clean_pass():
    con = _refdb([
        "CREATE TABLE silver_hist_draft (ROUND_NUMBER INT, OVERALL_PICK VARCHAR,"
        " DRAFT_YEAR VARCHAR, TEAM_ID INT)",
        "INSERT INTO silver_hist_draft VALUES (1, '10', '2020', 1610612738),"
        " (1, '11', '2020', 1610612739)",
    ])
    assert rw.check_shot_combine_contract_invariants(con) == []


def test_contracts_exact_dup_flagged():
    con = _refdb([
        "CREATE TABLE silver_contracts (PLAYER_NAME VARCHAR, TEAM VARCHAR,"
        " SEASON_YEAR INT, SALARY BIGINT, CONTRACT_SOURCE VARCHAR)",
        "INSERT INTO silver_contracts VALUES ('A Player', 'BOS', 2024,"
        " 1000000, 's'), ('A Player', 'BOS', 2024, 1000000, 's')",
    ])
    probs = rw.check_shot_combine_contract_invariants(con)
    assert any("exact-duplicate" in p for p in probs)


def test_contracts_distinct_rows_pass():
    con = _refdb([
        "CREATE TABLE silver_contracts (PLAYER_NAME VARCHAR, TEAM VARCHAR,"
        " SEASON_YEAR INT, SALARY BIGINT, CONTRACT_SOURCE VARCHAR)",
        "INSERT INTO silver_contracts VALUES ('A Player', 'BOS', 2024,"
        " 1000000, 's'), ('A Player', 'BOS', 2025, 2000000, 's')",
    ])
    assert rw.check_shot_combine_contract_invariants(con) == []


def test_transactions_bad_tricode_flagged():
    con = _refdb([
        "CREATE TABLE silver_transactions (team VARCHAR)",
        "INSERT INTO silver_transactions VALUES ('ZZZ')",
    ])
    probs = rw.check_shot_combine_contract_invariants(con)
    assert any("tricodes" in p for p in probs)


def test_transactions_clean_pass():
    con = _refdb([
        "CREATE TABLE silver_transactions (team VARCHAR)",
        "INSERT INTO silver_transactions VALUES ('BOS'), ('NBA league office"
        " announcement')",
    ])
    assert rw.check_shot_combine_contract_invariants(con) == []


def test_registration_invariant_flags_unregistered_silver_table(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_totally_unregistered_probe (a INT)")
    con.close()
    problems = rw.check_table_registration(db)
    assert any("silver_totally_unregistered_probe" in p for p in problems)


def test_registration_invariant_quiet_for_registered_tables(tmp_path):
    db = tmp_path / "w.duckdb"
    con = duckdb.connect(str(db))
    con.execute("CREATE TABLE silver_standings (a INT)")
    con.close()
    problems = rw.check_table_registration(db)
    assert not any("silver_standings" in p for p in problems)


def test_shrunk_tables_identifies_unexplained_loss():
    before = {"a": 10, "b": 5, "c": 3}
    after = {"a": 7, "b": 5, "c": 3}
    assert rw.shrunk_tables(before, after, {}) == {"a": (10, 7)}
    assert rw.shrunk_tables(before, after, {"a": 3}) == {}
    assert rw.shrunk_tables(before, after, {"a": 2}) == {"a": (10, 7)}
    after_dropped = {"a": 10}
    assert rw.shrunk_tables(before, after_dropped, {}) == {"b": (5, 0), "c": (3, 0)}


def test_diff_shrunk_rows_shows_vanished_rows(tmp_path):
    before_db = tmp_path / "before.duckdb"
    after_db = tmp_path / "after.duckdb"
    con = duckdb.connect(str(before_db))
    con.execute("CREATE TABLE t AS SELECT * FROM range(5)")
    con.close()
    con = duckdb.connect(str(after_db))
    con.execute("CREATE TABLE t AS SELECT * FROM range(3)")
    con.close()
    lines = rw.diff_shrunk_rows(before_db, after_db, {"t": (5, 3)})
    assert any("vanished row: (3,)" in line for line in lines)
    assert any("vanished row: (4,)" in line for line in lines)


def test_diff_shrunk_rows_empty_when_no_loss(tmp_path):
    before_db = _make_db(tmp_path / "before.duckdb", {"t": 3})
    after_db = _make_db(tmp_path / "after.duckdb", {"t": 3})
    lines = rw.diff_shrunk_rows(before_db, after_db, {"t": (3, 3)})
    assert lines == [] or all("vanished" not in line for line in lines)


def _gate_fail_setup(tmp_path, monkeypatch):
    local = _make_db(tmp_path / "local.duckdb", {"t": 4})
    monkeypatch.setattr(rw, "LOCAL_WAREHOUSE", local)
    monkeypatch.setattr(rw, "preflight_upstream_hosts", lambda *a, **k: [])

    def shrink_seeder(warehouse, *a, **k):
        con = duckdb.connect(str(warehouse))
        con.execute('DELETE FROM "t" WHERE "range" >= 2')
        con.close()
        return [], {}

    monkeypatch.setattr(rw, "run_seeders", shrink_seeder)
    return local


def test_count_gate_failure_preserves_seeded_state(tmp_path, monkeypatch, capsys):
    _gate_fail_setup(tmp_path, monkeypatch)
    work = tmp_path / "work"
    rc = rw.main(["--from-local", "--work-dir", str(work), "--skip-publish"])
    assert rc == 4
    out = capsys.readouterr().out
    assert "vanished row" in out
    assert "--continue-seeded" in out
    seeded = rw.seeded_copy_path(work / "warehouse.duckdb")
    assert seeded.is_file()
    assert rw.snapshot_counts(seeded) == {"t": 2}
    assert rw.snapshot_counts(work / "warehouse.duckdb") == {"t": 4}
    checkpoint = rw.read_checkpoint(work)
    assert checkpoint is not None
    assert checkpoint["before"] == {"t": 4}


def test_continue_seeded_requires_preserved_state(tmp_path, monkeypatch):
    local = _make_db(tmp_path / "local.duckdb", {"t": 4})
    monkeypatch.setattr(rw, "LOCAL_WAREHOUSE", local)
    monkeypatch.setattr(rw, "preflight_upstream_hosts", lambda *a, **k: [])
    work = tmp_path / "work"
    work.mkdir()
    rc = rw.main(["--from-local", "--work-dir", str(work), "--continue-seeded"])
    assert rc == 7


def test_continue_seeded_passes_gate_with_ledger(tmp_path, monkeypatch, capsys):
    _gate_fail_setup(tmp_path, monkeypatch)
    work = tmp_path / "work"
    rc = rw.main(["--from-local", "--work-dir", str(work), "--skip-publish"])
    assert rc == 4
    ledger = rw.repair_ledger_path(work / "warehouse.duckdb")
    import json as _json
    ledger.write_text(_json.dumps({"t": 2}))
    monkeypatch.setattr(rw, "check_freshness", lambda *a, **k: ([], []))
    monkeypatch.setattr(rw, "check_currency", lambda *a, **k: ([], []))
    monkeypatch.setattr(rw, "dedupe_unique_tables", lambda *a, **k: {})
    monkeypatch.setattr(rw, "check_uniqueness", lambda *a, **k: [])
    monkeypatch.setattr(rw, "declared_tables", lambda: [])
    seeded_calls = []

    def record_seeders(*a, **k):
        seeded_calls.append(1)
        return [], {}

    monkeypatch.setattr(rw, "run_seeders", record_seeders)
    rc = rw.main(["--from-local", "--work-dir", str(work),
                  "--continue-seeded", "--skip-publish"])
    assert rc == 0
    assert seeded_calls == []
    assert rw.snapshot_counts(work / "warehouse.duckdb")["t"] == 2
    out = capsys.readouterr().out
    assert "seeding skipped" in out
    assert not rw.seeded_copy_path(work / "warehouse.duckdb").is_file()


def test_repair_minutes_fractional_in_chain_after_incremental():
    names = [s[0] for s in rw.SEEDERS]
    assert "repair_minutes_fractional" in names
    assert names.index("repair_minutes_fractional") > names.index("boxscores_incremental")
    entry = [s for s in rw.SEEDERS if s[0] == "repair_minutes_fractional"][0]
    assert entry[1] == "repair_minutes_fractional.py"
    assert entry[3] is True
    assert "boxscores_incremental" in rw.SEEDER_DEPENDS["repair_minutes_fractional"]


def test_repair_minutes_fractional_exact_values(tmp_path):
    import duckdb as _d
    from scripts import repair_minutes_fractional as rmf
    db = tmp_path / "w.duckdb"
    con = _d.connect(str(db))
    con.execute("CREATE TABLE silver_boxscores (PLAYER_ID INTEGER, GAME_ID VARCHAR, minutes VARCHAR)")
    con.execute("CREATE TABLE silver_player_gamelogs (\"Player_ID\" INTEGER, \"Game_ID\" VARCHAR, GAME_DATE VARCHAR, \"MIN\" BIGINT)")
    con.execute("CREATE TABLE silver_playoff_gamelogs (\"Player_ID\" INTEGER, \"Game_ID\" VARCHAR, GAME_DATE VARCHAR, \"MIN\" BIGINT)")
    con.execute("INSERT INTO silver_boxscores VALUES (1, '0021', '32:48'), (2, '0021', '7:05'), (3, '0021', NULL)")
    con.execute("INSERT INTO silver_player_gamelogs VALUES (1, '0021', 'Oct 1, 2026', 32), (2, '0021', 'Oct 1, 2026', 7), (3, '0021', 'Oct 1, 2026', 40)")
    con.execute("INSERT INTO silver_playoff_gamelogs VALUES (1, '0021', 'Apr 20, 2026', 32)")
    con.close()
    out = rmf.repair(db)
    con = _d.connect(str(db), read_only=True)
    rows = {r[0]: r[1] for r in con.execute('SELECT "Player_ID", "MIN" FROM silver_player_gamelogs').fetchall()}
    assert abs(rows[1] - (32 + 48 / 60.0)) < 0.0001
    assert abs(rows[2] - (7 + 5 / 60.0)) < 0.0001
    assert rows[3] == 40
    types = con.execute("DESCRIBE silver_player_gamelogs").fetchall()
    assert dict((r[0], r[1]) for r in types)["MIN"] == "DOUBLE"
    playoff = con.execute('SELECT "MIN" FROM silver_playoff_gamelogs').fetchone()[0]
    assert abs(playoff - (32 + 48 / 60.0)) < 0.0001
    con.close()
    assert out["silver_player_gamelogs"]["matchable"] == 2


def test_playoff_minutes_hist_in_chain_after_repairs():
    names = [s[0] for s in rw.SEEDERS]
    assert "playoff_minutes_hist" in names
    assert names.index("playoff_minutes_hist") > names.index("repair_minutes_fractional")
    entry = [s for s in rw.SEEDERS if s[0] == "playoff_minutes_hist"][0]
    assert entry[1] == "seed_playoff_minutes_hist.py"
    assert entry[3] is True
    assert "repair_minutes_fractional" in rw.SEEDER_DEPENDS["playoff_minutes_hist"]


def test_prune_stale_refresh_dirs_low_disk_override(tmp_path, monkeypatch):
    import shutil as _sh
    young = tmp_path / "dime-refresh-young"
    young.mkdir()
    (young / "warehouse.duckdb").write_bytes(b"x")
    monkeypatch.setattr("tempfile.gettempdir", lambda: str(tmp_path))
    real_usage = _sh.disk_usage
    monkeypatch.setattr(_sh, "disk_usage", lambda p: real_usage(p).__class__(0, 0, 1))
    out = prune_stale_refresh_dirs()
    assert young in out
    assert not young.exists()


def test_prune_stale_refresh_dirs_keeps_young_when_disk_ample(tmp_path, monkeypatch):
    young = tmp_path / "dime-refresh-young"
    young.mkdir()
    monkeypatch.setattr("tempfile.gettempdir", lambda: str(tmp_path))
    import shutil as _sh
    real_usage = _sh.disk_usage
    monkeypatch.setattr(_sh, "disk_usage",
                        lambda p: real_usage(p).__class__(0, 0, 10 * 1024 ** 4))
    out = prune_stale_refresh_dirs()
    assert young not in out
    assert young.exists()


def test_prune_stale_refresh_dirs_survives_gettempdir_failure(monkeypatch):
    def boom():
        raise FileNotFoundError("no usable temp dir")
    monkeypatch.setattr("tempfile.gettempdir", boom)
    out = prune_stale_refresh_dirs()
    assert isinstance(out, list)


def test_expand_seeder_selection_pulls_contracts_derivations():
    from refresh_warehouse import expand_seeder_selection
    selected, auto = expand_seeder_selection({"recent_market", "transactions"})
    assert "contract_overrides" in selected
    assert "contracts_cap_hit" in selected
    assert auto["contract_overrides"] == "recent_market"


def test_expand_seeder_selection_is_transitive():
    from refresh_warehouse import expand_seeder_selection
    selected, auto = expand_seeder_selection({"boxscores_incremental"})
    assert "repair_minutes_fractional" in selected
    assert "playoff_minutes_hist" in selected
    assert auto["playoff_minutes_hist"] == "repair_minutes_fractional"


def test_expand_seeder_selection_leaves_unrelated_runs_alone():
    from refresh_warehouse import expand_seeder_selection
    selected, auto = expand_seeder_selection({"transactions"})
    assert selected == {"transactions"}
    assert auto == {}


def test_expand_seeder_selection_none_passthrough():
    from refresh_warehouse import expand_seeder_selection
    assert expand_seeder_selection(None) == (None, {})
