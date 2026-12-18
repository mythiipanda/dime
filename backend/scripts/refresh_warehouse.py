import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from warehouse_invariants import *
from warehouse_invariant_runner import *

SCRIPTS_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPTS_DIR.parent.parent
LOCAL_WAREHOUSE = REPO_ROOT / "backend" / "data" / "warehouse.duckdb"
DEFAULT_DATASET = "mythiix/dime-warehouse"
def default_season() -> str:
    from shared.tools._core import current_season
    return current_season() or "2025-26"

sys.path.insert(0, str(SCRIPTS_DIR.parent))

SEEDERS = [
    ("current_season", "seed_current_season.py", ["--season"], True),
    ("bulk_history", "seed_bulk_history.py", [], True),
    ("recent_market", "seed_recent_market.py", [], True),
    ("transactions", "seed_transactions.py", [], True),
    ("injuries_news", "seed_injury_news.py", ["--season"], True),
    ("injury_entries", "normalize_injuries.py", [], True),
    ("tracking", "seed_tracking.py", [], True),
    ("schedule", "seed_schedule.py", [], True),
    ("hist_pbp", "seed_hist_pbp.py", [], False),
    ("playtypes", "seed_playtypes.py", [], False),
    ("hist_sdv_core", "seed_history.py", [], False),
    ("hist_player_seasons", "seed_player_season_stats.py", [], False),
    ("sdv_history", "seed_sdv_history.py", [], False),
    ("tracking_history", "seed_tracking.py", ["--seasons", "2013-14,2014-15,2015-16,2016-17,2017-18,2018-19,2019-20,2020-21,2021-22,2022-23,2023-24"], False),
    ("playoffs", "seed_historical_playoffs.py", ["--season"], False),
    ("playoff_gamelogs", "seed_playoff_gamelogs.py", [], True),
    ("player_dimension", "seed_player_dimension.py", [], True),
    ("team_ratings", "seed_team_ratings.py", [], True),
    ("impact", "seed_bref_impact.py", [], True),
    ("awards", "seed_bbref_awards.py", [], False),
    ("salaries", "seed_salaries.py", [], False),
    ("cap_history", "seed_cap_history.py", [], False),
    ("hist_salaries", "seed_hist_salaries.py", [], False),
    ("games_missed", "seed_games_missed.py", [], False),
    ("combine_history", "seed_combine_history.py", [], False),
    ("stints", "seed_stints.py", ["--budget-seconds", "5400"], True),
    ("contract_overrides", "contract_overrides.py", [], False),
    ("contracts_cap_hit", "seed_contracts_cap_hit.py", [], False),
    ("scoreboard", "seed_scoreboard_2025_26.py", [], False),
    ("boxscores_incremental", "backfill.py", ["--seasons", "{PRIOR_AND_CURRENT}", "--incremental", "--max-games", "600", "--workers", "4"], True),
    ("repair_boxscores_ext", "repair_boxscores_ext.py", [], True),
    ("repair_minutes_fractional", "repair_minutes_fractional.py", [], True),
    ("playoff_minutes_hist", "seed_playoff_minutes_hist.py", [], True),
    ("wowy_derived", "seed_wowy_derived.py", [], False),
    ("rookie_extensions", "seed_rookie_extensions.py", ["--season"], False),
    ("four_factors", "seed_four_factors.py", ["--season"], True),
    ("shots", "seed_shots_2025_26.py", [], False),
    ("repair_shot_names", "repair_shot_names.py", [], False),
    ("draft", "seed_draft.py", [], False),
    ("draft_capital", "seed_draft_capital.py", [], False),
    ("free_agents", "seed_free_agents.py", [], True),
    ("prospects", "seed_prospects.py", [], True),
    ("four_factors_team", "build_team_four_factors.py", [], False),
    ("rapm", "rapm.py", ["--season"], False),
    ("rapm_priors", "seed_rapm_priors.py", [], False),
    ("vendor_cap", "vendor_cap.py", [], False),
    ("hustle_team", "seed_hustle_team.py", [], False),
    ("zone_splits", "seed_bbref_league_pages.py", [], False),
    ("rosters", "seed_rosters.py", ["--season"], False),
    ("hustle_player", "seed_hustle_player.py", ["--season"], False),
    ("clutch", "seed_clutch.py", ["--season"], False),
    ("wowy", "seed_wowy.py", ["--season"], True),
    ("on_off_derived", "seed_on_off_derived.py", [], False),
    ("player_impact", "seed_player_impact.py", [], False),
    ("warehouse_inventory", "build_warehouse_inventory.py", [], False),
]


def _remote_head_sha(dataset: str, token: str | None) -> str | None:
    try:
        from huggingface_hub import HfApi
        return HfApi(token=token).dataset_info(dataset, revision="main").sha
    except Exception as exc:
        print(f"remote main resolution failed ({exc!r}); "
              "downloading default revision")
        return None


def _snapshot_sha(path: Path) -> str | None:
    p = Path(path)
    if p.parent.parent.name == "snapshots":
        return p.parent.name
    return None


def _pid_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except OSError:
        return True


def _pid_cmdline(pid: int) -> str:
    try:
        raw = Path(f"/proc/{pid}/cmdline").read_bytes()
        return raw.replace(b"\0", b" ").decode(errors="replace").strip()
    except OSError:
        return ""


def pull_warehouse(dataset: str, work_dir: Path, token: str | None) -> Path:
    target = work_dir / "warehouse.duckdb"
    remote_sha = _remote_head_sha(dataset, token)
    try:
        from huggingface_hub import hf_hub_download
        from net_retry import retry_call
        got = retry_call(
            lambda: hf_hub_download(repo_id=dataset, filename="warehouse.duckdb",
                                    repo_type="dataset",
                                    revision=remote_sha or "main", token=token),
            what="warehouse pull")
    except Exception as exc:
        print(f"hub pull failed ({exc!r}); falling back to local warehouse")
        if not LOCAL_WAREHOUSE.is_file():
            raise RuntimeError(
                f"no pull source: {exc!r} and {LOCAL_WAREHOUSE} missing")
        shutil.copy2(LOCAL_WAREHOUSE, target)
        print(f"copied local warehouse -> {target}")
        return target
    got_sha = _snapshot_sha(got)
    print(f"serving snapshot {got_sha or 'unknown'} "
          f"(remote main {remote_sha or 'unknown'})")
    if remote_sha and got_sha and got_sha != remote_sha:
        raise RuntimeError(
            f"stale snapshot served: hub cache returned {got_sha} but "
            f"remote main is {remote_sha}; refusing to seed a stale baseline")
    shutil.copy2(got, target)
    print(f"pulled {dataset} warehouse -> {target}")
    return target


def ensure_writable_workdir(work_dir: Path, warehouse: Path) -> None:
    lock_path = work_dir / ".write.lock"
    if lock_path.exists():
        from shared import file_lock
        holder = lock_path.read_text().strip()
        fh = open(lock_path, "r+")
        try:
            try:
                file_lock.try_lock_exclusive(fh)
            except BlockingIOError:
                detail = (f"pid {holder} ({_pid_cmdline(int(holder))})"
                          if holder.isdigit() else "unknown holder")
                raise RuntimeError(
                    f"write lock {lock_path} held by a live process: "
                    f"{detail}; stop it or use a fresh --work-dir")
            file_lock.unlock(fh)
        finally:
            fh.close()
        lock_path.unlink()
        note = (f" (recorded pid {holder} is gone)" if holder else "")
        print(f"cleared stale write lock {lock_path}{note}")
    try:
        import duckdb
        con = duckdb.connect(str(warehouse))
        con.close()
    except Exception as exc:
        msg = str(exc)
        m = re.search(r"PID (\d+)", msg)
        if m and _pid_alive(int(m.group(1))):
            holder = f"pid {m.group(1)} ({_pid_cmdline(int(m.group(1)))})"
            raise RuntimeError(
                f"warehouse {warehouse} write-locked by a live process: "
                f"{holder}; stop it or use a fresh --work-dir") from exc
        raise RuntimeError(
            f"warehouse {warehouse} not writable at refresh start: {msg}; "
            "clear the stale process or use a fresh --work-dir") from exc


def pull_manifest(dataset: str, token: str | None) -> dict:
    try:
        from huggingface_hub import hf_hub_download
        from net_retry import retry_call
        path = retry_call(
            lambda: hf_hub_download(repo_id=dataset, filename="manifest.json",
                                    repo_type="dataset", token=token),
            what="manifest pull", attempts=2)
        return json.loads(Path(path).read_text())
    except Exception as exc:
        print(f"manifest pull failed ({exc!r}); continuing without baseline")
        return {}


def snapshot_counts(warehouse: Path) -> dict[str, int]:
    import duckdb
    con = duckdb.connect(str(warehouse), read_only=True)
    try:
        tables = [r[0] for r in con.execute("SHOW TABLES").fetchall()]
        return {t: con.execute(f'SELECT count(*) FROM "{t}"').fetchone()[0]
                for t in tables}
    finally:
        con.close()


CHECKPOINT_NAME = "refresh-checkpoint.json"


def checkpoint_fingerprint(dataset: str, season: str, only: set[str] | None,
                           from_local: bool) -> dict:
    return {
        "dataset": dataset,
        "season": season,
        "seeders": sorted(only) if only else None,
        "from_local": from_local,
    }


def write_checkpoint(work_dir: Path, payload: dict) -> Path:
    path = work_dir / CHECKPOINT_NAME
    tmp = work_dir / (CHECKPOINT_NAME + ".tmp")
    tmp.write_text(json.dumps(payload, indent=2, sort_keys=True))
    tmp.replace(path)
    return path


def read_checkpoint(work_dir: Path) -> dict | None:
    path = work_dir / CHECKPOINT_NAME
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text())
    except (json.JSONDecodeError, OSError):
        return None


SHRINK_TOLERANCE = {
    "silver_injuries": 0.05,
    "silver_injury_entries": 0.10,
    "silver_leaders_fg_pct": 0.05,
    "silver_leaders_ft_pct": 0.05,
}

HISTORICAL_SEASON_TABLES = {
    "silver_bbref_awards",
    "silver_bbref_gamelogs_2024_25",
    "silver_coaches_history",
    "silver_hist_draft",
    "silver_hist_gamelogs",
    "silver_hist_hustle",
    "silver_hist_lineups",
    "silver_hist_pbp",
    "silver_hist_player_seasons",
    "silver_hist_possessions",
    "silver_hist_shots",
    "silver_hist_standings",
    "silver_hist_team_seasons",
    "silver_impact",
    "silver_officials",
    "silver_playoff_gamelogs",
}


def snapshot_season_counts(warehouse: Path,
                           tables: set[str] | None = None) -> dict[str, dict[str, int]]:
    import duckdb
    tables = tables or HISTORICAL_SEASON_TABLES
    con = duckdb.connect(str(warehouse), read_only=True)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        out: dict[str, dict[str, int]] = {}
        for table in sorted(tables & present):
            cols = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
            if "_season" not in cols:
                continue
            rows = con.execute(
                f'SELECT CAST(_season AS VARCHAR), COUNT(*) FROM "{table}" '
                "WHERE _season ~ '^[0-9]{4}-[0-9]{2}$' GROUP BY 1"
            ).fetchall()
            out[table] = {str(season): int(count) for season, count in rows}
        return out
    finally:
        con.close()


def check_historical_season_counts(
        before: dict[str, dict[str, int]],
        after: dict[str, dict[str, int]],
        intentional: dict[str, int] | None = None) -> list[str]:
    intentional = intentional or {}
    problems: list[str] = []
    for table in sorted(before):
        prior = before[table]
        current = after.get(table, {})
        repair_credit = int(intentional.get(table) or 0)
        for season in sorted(prior):
            before_n = int(prior[season])
            after_n = int(current.get(season, 0))
            if after_n >= before_n:
                continue
            loss = before_n - after_n
            if repair_credit >= loss:
                repair_credit -= loss
                print(f"  season-slice gate: {table} {season} carries {loss} "
                      "documented repair removals")
                continue
            unexplained = loss - repair_credit
            if repair_credit:
                repair_credit = 0
            problems.append(
                f"{table}: {season} rows shrank {before_n} -> {after_n} "
                f"({unexplained} unexplained after documented repairs) — "
                "immutable historical season slices must accumulate "
                "monotonically; aggregate table counts can mask one season's "
                "loss with another season's growth")
    return problems


def check_counts(before: dict[str, int], after: dict[str, int],
                 allow_shrink: bool,
                 intentional: dict[str, int] | None = None) -> tuple[bool, list[str]]:
    intentional = intentional or {}
    problems = []
    missing = sorted(set(before) - set(after))
    for t in missing:
        problems.append(f"table dropped: {t}")
    for t in sorted(set(before) & set(after)):
        if after[t] >= before[t]:
            continue
        documented = int(intentional.get(t) or 0)
        if documented:
            effective_before = before[t] - documented
            print(f"  shrink gate: {t} carries {documented} documented "
                  f"intentional repair removals — baseline adjusted "
                  f"{before[t]} -> {effective_before}")
            if after[t] >= effective_before:
                continue
            problems.append(
                f"{t}: rows shrank {before[t]} -> {after[t]} beyond the "
                f"{documented} documented repair removals — unexplained loss")
            continue
        tolerance = SHRINK_TOLERANCE.get(t)
        if not allow_shrink and tolerance is None:
            problems.append(
                f"{t}: rows shrank {before[t]} -> {after[t]}")
        elif not allow_shrink and tolerance is not None:
            shrink_frac = (before[t] - after[t]) / before[t]
            if shrink_frac > tolerance:
                problems.append(
                    f"{t}: rows shrank {before[t]} -> {after[t]} "
                    f"({shrink_frac:.1%} beyond {tolerance:.0%} tolerance)")
            else:
                print(f"  tolerated shrink {t}: {before[t]} -> {after[t]} "
                      f"({shrink_frac:.1%} within {tolerance:.0%} tolerance)")
    grew = sorted(t for t in set(before) & set(after) if after[t] > before[t])
    added = sorted(set(after) - set(before))
    print(f"check: {len(grew)} tables grew, {len(added)} added, "
          f"{len(missing)} dropped")
    for t in grew:
        print(f"  grew {t}: {before[t]} -> {after[t]}")
    for t in added:
        print(f"  added {t}: {after[t]} rows")
    return not problems, problems


def resolve_seeder_arg(arg: str, season: str, completed: str) -> str:
    if arg == "{PRIOR_AND_CURRENT}":
        return f"{completed},{season}" if completed and completed != season else season
    return arg


DEFAULT_SEEDER_TIMEOUT_S = 3600

SEEDER_TIMEOUTS = {
    "current_season": 7500,
    "boxscores_incremental": 7500,
    "wowy": 7500,
}


def seeder_timeout_for(name: str) -> int:
    return SEEDER_TIMEOUTS.get(name, DEFAULT_SEEDER_TIMEOUT_S)



SEEDER_DEPENDS = {
    "injury_entries": ["injuries_news"],
    "wowy_derived": ["stints", "boxscores_incremental"],
    "on_off_derived": ["current_season", "boxscores_incremental"],
    "four_factors_team": ["current_season"],
    "repair_shot_names": ["shots", "current_season"],
    "repair_boxscores_ext": ["boxscores_incremental"],
    "repair_minutes_fractional": ["boxscores_incremental"],
    "playoff_minutes_hist": ["repair_minutes_fractional", "playoff_gamelogs"],
    "draft_capital": ["draft"],
}
SLICE_PARALLEL_SEEDERS = {"stints": 4}


def _stints_season_plan(warehouse: Path) -> list[str]:
    sys.path.insert(0, str(SCRIPTS_DIR.parent))
    import duckdb as _ddb
    try:
        con = _ddb.connect(str(warehouse), read_only=True)
    except Exception:
        return []
    try:
        if "silver_hist_possessions" not in [
                r[0] for r in con.execute(
                    "SELECT table_name FROM information_schema.tables").fetchall()]:
            return []
        return [r[0] for r in con.execute(
            "SELECT DISTINCT _season FROM silver_hist_possessions "
            "ORDER BY _season").fetchall() if r[0]]
    finally:
        con.close()


def _merge_stints_scratch(warehouse: Path, scratch_files: list[Path]) -> None:
    import duckdb as _ddb
    con = _ddb.connect(str(warehouse))
    try:
        for i, scratch in enumerate(scratch_files):
            con.execute(f"ATTACH '{scratch}' AS slice{i}")
            try:
                games = [r[0] for r in con.execute(
                    f"SELECT DISTINCT game_id FROM slice{i}.silver_stints").fetchall()]
            except Exception:
                games = []
            if games:
                cur = con.execute(
                    f"SELECT * FROM slice{i}.silver_stints LIMIT 0")
                slice_cols = {d[0]: d[1] for d in cur.description}
                cur = con.execute("SELECT * FROM silver_stints LIMIT 0")
                main_cols = {d[0] for d in cur.description}
                for col, ctype in slice_cols.items():
                    if col not in main_cols:
                        con.execute(
                            f'ALTER TABLE silver_stints ADD COLUMN "{col}" {ctype}')
                        print(f"merge: added column {col} {ctype} to silver_stints", flush=True)
                con.execute(
                    f"DELETE FROM silver_stints WHERE game_id IN "
                    f"(SELECT game_id FROM slice{i}.silver_stints)")
                con.execute(
                    f"INSERT INTO silver_stints BY NAME "
                    f"SELECT * FROM slice{i}.silver_stints")
            try:
                log_rows = con.execute(
                    f"SELECT COUNT(*) FROM slice{i}.fetch_log").fetchone()[0]
            except Exception:
                log_rows = 0
            if log_rows:
                con.execute(
                    f"DELETE FROM fetch_log WHERE (dataset, season, entity) IN "
                    f"(SELECT dataset, season, entity FROM slice{i}.fetch_log)")
                con.execute(
                    f"INSERT INTO fetch_log BY NAME SELECT * FROM slice{i}.fetch_log")
            con.execute(f"DETACH slice{i}")
    finally:
        con.close()


def run_stints_parallel(warehouse: Path, workers: int, budget_seconds: str,
                        work_dir: Path, env: dict) -> int:
    seasons = _stints_season_plan(warehouse)
    if not seasons:
        print("stints parallel: no seasons resolvable; falling back to serial")
        return -1
    slices = [seasons[i::workers] for i in range(workers)]
    slices = [s for s in slices if s]
    scratch_files = []
    procs = []
    per_slice_budget = max(60, int(float(budget_seconds or 5400) / max(1, len(slices)) * 1.5))
    import duckdb as _ddb
    for i, slice_seasons in enumerate(slices):
        scratch = work_dir / f"stints-slice-{i}.duckdb"
        if scratch.exists():
            scratch.unlink()
        scon = _ddb.connect(str(scratch))
        try:
            scon.execute(f"ATTACH '{warehouse}' AS mainwh (READ_ONLY)")
            try:
                scon.execute(
                    "CREATE TABLE fetch_log AS SELECT * FROM mainwh.fetch_log "
                    "WHERE dataset = 'silver_stints'")
            except Exception as exc:
                print(f"stints slice {i}: fetch_log copy unavailable: {exc}")
            scon.execute("DETACH mainwh")
        finally:
            scon.close()
        scratch_files.append(scratch)
        cmd = [sys.executable, str(SCRIPTS_DIR / "seed_stints.py"),
               "--season", ",".join(slice_seasons),
               "--db", str(scratch),
               "--source-db", str(warehouse),
               "--budget-seconds", str(per_slice_budget)]
        print(f"=== stints slice {i}: {len(slice_seasons)} seasons -> {scratch.name}", flush=True)
        procs.append(subprocess.Popen(cmd, env=env, cwd=str(SCRIPTS_DIR.parent),
                                      stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                      text=True))
    rc = 0
    for i, proc in enumerate(procs):
        out, _ = proc.communicate()
        print("\n".join((out or "").splitlines()[-4:]))
        if proc.returncode != 0:
            print(f"stints slice {i} failed rc={proc.returncode}")
            rc = 1
    if rc == 0:
        _merge_stints_scratch(warehouse, scratch_files)
        print(f"stints parallel merge: {len(scratch_files)} slices merged", flush=True)
    return rc

def run_seeders(warehouse: Path, season: str, only: set[str] | None,
                dry_run: bool, env_extra: dict | None = None,
                resume_done: set[str] | None = None,
                checkpoint: dict | None = None,
                work_dir: Path | None = None) -> list[str]:
    failures: list[str] = []
    skipped: dict[str, list[str]] = {}
    env = dict(os.environ)
    env["DIME_WAREHOUSE"] = str(warehouse)
    env.setdefault("DIME_ENV", "dev")
    if env_extra:
        env.update(env_extra)
    from datetime import date
    from shared.tools._core import completed_season_for_date
    completed = completed_season_for_date(date.today()) or ""
    for name, script, args, supports_dry in SEEDERS:
        if only and name not in only:
            continue
        if resume_done and name in resume_done:
            print(f"=== seeder {name}: skipped (completed before interruption)", flush=True)
            continue
        unmet = [d for d in SEEDER_DEPENDS.get(name, [])
                 if d in failures or d in skipped]
        if unmet:
            skipped[name] = unmet
            print(f"=== seeder {name}: skipped (dependency failed: {', '.join(unmet)})", flush=True)
            continue
        cmd = [sys.executable, str(SCRIPTS_DIR / script)]
        if "--season" in args:
            cmd += ["--season", season]
        cmd += [resolve_seeder_arg(a, season, completed)
                for a in args if a != "--season"]
        if dry_run and supports_dry:
            cmd.append("--dry-run")
        if name in SLICE_PARALLEL_SEEDERS and not dry_run:
            slice_started = time.monotonic()
            print(f"=== seeder {name}: parallel season slices x{SLICE_PARALLEL_SEEDERS[name]}", flush=True)
            budget = "5400"
            for j, a in enumerate(args):
                if a == "--budget-seconds" and j + 1 < len(args):
                    budget = resolve_seeder_arg(args[j + 1], season, completed)
            try:
                prc = run_stints_parallel(warehouse=warehouse,
                                          workers=SLICE_PARALLEL_SEEDERS[name],
                                          budget_seconds=budget,
                                          work_dir=work_dir or warehouse.parent,
                                          env=env)
            except Exception as exc:
                print(f"stints parallel crashed: {str(exc)[:200]}", flush=True)
                prc = 1
            print(f"=== seeder {name}: {time.monotonic() - slice_started:.1f}s wall (parallel)", flush=True)
            if prc == 0:
                if checkpoint is not None and work_dir is not None:
                    checkpoint.setdefault("completed", []).append(name)
                    write_checkpoint(work_dir, checkpoint)
                continue
            if prc > 0:
                failures.append(name)
                continue
        print(f"=== seeder {name}: {' '.join(cmd)}", flush=True)
        seeder_started = time.monotonic()
        proc = None
        for attempt in (1, 2):
            try:
                proc = subprocess.run(cmd, env=env, cwd=str(SCRIPTS_DIR.parent),
                                      capture_output=True, text=True,
                                      timeout=seeder_timeout_for(name))
            except subprocess.TimeoutExpired:
                print(f"seeder {name} timed out after {seeder_timeout_for(name)}s")
                proc = None
                break
            output = proc.stdout + proc.stderr
            if proc.returncode != 0 and attempt == 1:
                from net_retry import is_transient
                if is_transient("\n".join(output.splitlines()[-12:])):
                    print(f"seeder {name}: transient network signature in failure "
                          "output; retrying once in 60s", flush=True)
                    time.sleep(60)
                    continue
            break
        if proc is None:
            failures.append(name)
            continue
        tail = "\n".join((proc.stdout + proc.stderr).splitlines()[-8:])
        print(tail)
        print(f"=== seeder {name}: {time.monotonic() - seeder_started:.1f}s wall rc={proc.returncode}", flush=True)
        if proc.returncode != 0:
            print(f"seeder {name} failed rc={proc.returncode}")
            failures.append(name)
            continue
        if checkpoint is not None and work_dir is not None and not dry_run:
            checkpoint.setdefault("completed", []).append(name)
            write_checkpoint(work_dir, checkpoint)
    if failures or skipped:
        print(f"seeder summary: {len(failures)} failed ({', '.join(failures) or 'none'}); "
              f"{len(skipped)} skipped ({'; '.join(f'{k} <- {v}' for k, v in skipped.items()) or 'none'})", flush=True)
    return failures, skipped




def check_table_registration(warehouse) -> list[str]:
    import duckdb
    try:
        from shared.tools.league import _SQL_TABLES, FRESHNESS_RULES
    except ImportError:
        return []
    con = duckdb.connect(str(warehouse), read_only=True)
    try:
        silver = sorted(r[0] for r in con.execute("SHOW TABLES").fetchall()
                        if r[0].startswith("silver_"))
    finally:
        con.close()
    problems = []
    unregistered_sql = [t for t in silver if t not in _SQL_TABLES]
    unregistered_fresh = [t for t in silver if t not in FRESHNESS_RULES]
    if unregistered_sql:
        problems.append(
            f"silver tables missing from _SQL_TABLES (sql_exec allowlist) — "
            f"publishing breaks canonical-warehouse CI fleet-wide: "
            f"{unregistered_sql}")
    if unregistered_fresh:
        problems.append(
            f"silver tables missing from FRESHNESS_RULES — publishing breaks "
            f"canonical-warehouse CI fleet-wide: {unregistered_fresh}")
    return problems


def check_freshness(warehouse: Path, season: str) -> tuple[bool, list[str]]:
    import duckdb
    from datetime import date
    from shared.tools._core import completed_season_for_date
    completed = completed_season_for_date(date.today()) or ""
    con = duckdb.connect(str(warehouse), read_only=True)
    try:
        declared = sorted(set(re.findall(
            r'"(silver_[a-z0-9_]+)"',
            (Path(__file__).resolve().parent.parent
             / "shared" / "tools" / "league" / "sql_schema.py").read_text())))
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        problems = []
        for table in declared:
            if table in FRESHNESS_ALLOWLIST or table not in present:
                continue
            cols = {r[0] for r in con.execute(
                f'DESCRIBE "{table}"').fetchall()}
            if "_season" not in cols:
                continue
            seasons = {r[0] for r in con.execute(
                f"SELECT DISTINCT _season FROM \"{table}\" "
                f"WHERE _season IN ('{season}', '{completed}')").fetchall()}
            if not seasons:
                n = con.execute(
                    f'SELECT COUNT(*) FROM "{table}"').fetchone()[0]
                if n:
                    problems.append(
                        f"{table}: {n} rows but none for current "
                        f"({season}) or completed ({completed}) season")
        hard = [p for p in problems
                if p.split(":")[0] not in UPSTREAM_BLOCKED_WARN]
        warnings = [p for p in problems
                    if p.split(":")[0] in UPSTREAM_BLOCKED_WARN]
        return (hard, warnings)
    finally:
        con.close()


def prune_stale_refresh_dirs(max_age_s: float = 48 * 3600,
                             exclude: Path | None = None,
                             min_free_bytes: int = 4 * 1024 ** 3) -> list[Path]:
    import tempfile as _tf
    try:
        root = Path(_tf.gettempdir())
    except (FileNotFoundError, OSError):
        root = Path("/tmp")
    now = time.time()
    try:
        free = shutil.disk_usage(root).free
    except OSError:
        free = min_free_bytes
    low_disk = free < min_free_bytes
    pruned: list[Path] = []
    for child in sorted(root.glob("dime-refresh-*")):
        if not child.is_dir():
            continue
        if exclude is not None and child.resolve() == exclude.resolve():
            continue
        try:
            age = now - child.stat().st_mtime
        except OSError:
            continue
        if age < max_age_s and not low_disk:
            continue
        try:
            shutil.rmtree(child)
            pruned.append(child)
        except OSError:
            continue
    if pruned:
        reason = "low disk" if low_disk else f"older than {max_age_s / 3600:.0f}h"
        print(f"pruned {len(pruned)} stale refresh workdir(s) ({reason}): "
              f"{', '.join(c.name for c in pruned)}")
    return pruned



def repair_ledger_path(warehouse: Path) -> Path:
    return warehouse.parent / (warehouse.name + ".repairs.json")


def load_repair_ledger(warehouse: Path) -> dict[str, int]:
    path = repair_ledger_path(warehouse)
    if not path.is_file():
        return {}
    try:
        raw = json.loads(path.read_text())
        return {str(k): int(v) for k, v in raw.items()}
    except (ValueError, TypeError):
        return {}


def rollback_copy(warehouse: Path, backup: Path,
                  preserve_completed: set[str] | None = None) -> None:
    shutil.copy2(backup, warehouse)
    print(f"rollback: restored {backup} over {warehouse}")
    cp_path = warehouse.parent / CHECKPOINT_NAME
    if cp_path.is_file():
        import json as _json
        keep = sorted(preserve_completed or set())
        if keep:
            try:
                cp = _json.loads(cp_path.read_text())
                cp["completed"] = [s for s in (cp.get("completed") or [])
                                   if s in set(keep)]
                cp_path.write_text(_json.dumps(cp))
                print(f"rollback: checkpoint trimmed to {len(cp['completed'])} "
                      "pre-invocation completions still present in the backup")
            except Exception:
                cp_path.unlink()
        else:
            cp_path.unlink()
            print(f"rollback: checkpoint {cp_path.name} invalidated — completed "
                  "seeder writes were discarded, --resume would skip seeders "
                  "whose rows no longer exist")


def seeded_copy_path(warehouse: Path) -> Path:
    return warehouse.parent / (warehouse.stem + ".seeded.duckdb")


def shrunk_tables(before: dict[str, int], after: dict[str, int],
                  intentional: dict[str, int]) -> dict[str, tuple[int, int]]:
    out = {}
    for t in sorted(set(before) & set(after)):
        documented = int(intentional.get(t) or 0)
        if after[t] < before[t] - documented:
            out[t] = (before[t], after[t])
    for t in sorted(set(before) - set(after)):
        out[t] = (before[t], 0)
    return out


def diff_shrunk_rows(backup: Path, warehouse: Path,
                     tables: dict[str, tuple[int, int]],
                     max_rows: int = 5) -> list[str]:
    lines = []
    if not tables:
        return lines
    import duckdb as _ddb_diff
    con = _ddb_diff.connect(":memory:")
    try:
        con.execute(f"ATTACH '{backup}' AS beforedb (READ_ONLY)")
        con.execute(f"ATTACH '{warehouse}' AS afterdb (READ_ONLY)")
        for table in sorted(tables):
            try:
                rows = con.execute(
                    f'SELECT * FROM beforedb."{table}" EXCEPT ALL '
                    f'SELECT * FROM afterdb."{table}" LIMIT {max_rows + 1}'
                ).fetchall()
            except Exception as exc:
                lines.append(f"{table}: row diff unavailable ({exc})")
                continue
            shown = rows[:max_rows]
            for row in shown:
                lines.append(f"{table} vanished row: {row}")
            if len(rows) > max_rows:
                lines.append(f"{table}: ... and more vanished rows "
                             f"(truncated at {max_rows})")
            if not rows:
                lines.append(f"{table}: no exact-row diff — rows may differ "
                             "by update rather than removal")
    finally:
        con.close()
    return lines


PREFLIGHT_HOSTS = [
    "huggingface.co",
    "cas-server.xethub.hf.co",
    "github.com",
    "raw.githubusercontent.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "stats.nba.com",
    "cdn.nba.com",
    "pr.nba.com",
    "official.nba.com",
    "ak-static.cms.nba.com",
    "www.nba.com",
    "site.api.espn.com",
    "www.espn.com",
    "www.basketball-reference.com",
    "sports.yahoo.com",
    "www.cbssports.com",
    "betiq.teamrankings.com",
    "parlay-api.com",
    "api.pbpstats.com",
    "barttorvik.com",
    "tankathon.com",
    "thedraftday.com",
    "www.hoopsrumors.com",
    "www.spotrac.com",
]


def preflight_upstream_hosts(hosts: list[str] | None = None,
                             timeout_s: float = 5.0) -> list[str]:
    import concurrent.futures
    import urllib.error
    import urllib.request
    if hosts is None:
        hosts = PREFLIGHT_HOSTS

    def probe(host: str) -> str | None:
        for attempt in range(3):
            try:
                req = urllib.request.Request(
                    f"https://{host}/", method="HEAD",
                    headers={"User-Agent": "Mozilla/5.0"})
                urllib.request.urlopen(req, timeout=timeout_s)
                return None
            except urllib.error.HTTPError:
                return None
            except Exception:
                if attempt < 2:
                    time.sleep(2.0 * (attempt + 1))
        return host

    with concurrent.futures.ThreadPoolExecutor(
            max_workers=max(1, len(hosts))) as pool:
        return sorted(h for h in pool.map(probe, hosts) if h)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dataset", default=os.environ.get(
        "DIME_WAREHOUSE_DATASET", DEFAULT_DATASET))
    parser.add_argument("--season", default=None)
    parser.add_argument("--work-dir", default="")
    parser.add_argument("--seeders", default="",
                        help="comma list; default runs all")
    parser.add_argument("--from-local", action="store_true",
                        help="seed the local backend/data/warehouse.duckdb "
                             "copy instead of pulling from the dataset")
    parser.add_argument("--skip-seed", action="store_true")
    parser.add_argument("--skip-publish", action="store_true")
    parser.add_argument("--allow-shrink", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--resume", action="store_true",
                        help="resume an interrupted run from its checkpoint in "
                             "--work-dir instead of starting over; seeders that "
                             "completed before the interruption are skipped")
    parser.add_argument("--continue-seeded", action="store_true",
                        help="continue from the seeded state preserved by a "
                             "row-count gate failure: restores "
                             "warehouse.seeded.duckdb and skips seeding, so the "
                             "gate re-runs against the updated repair ledger "
                             "without a reseed")
    args = parser.parse_args(argv)
    if not args.season:
        args.season = default_season()

    if not args.skip_seed and not args.dry_run and not args.continue_seeded:
        blocked = preflight_upstream_hosts()
        if blocked:
            print("FAILED: preflight — upstream hosts unreachable "
                  "(network allowlist or outage):")
            for h in blocked:
                print(f"  {h}")
            print("aborting before any seeding work; allowlist the hosts "
                  "above or wait out the outage, then rerun")
            return 8

    auto_workdir = not args.work_dir
    work_dir = (Path(args.work_dir).expanduser().resolve() if args.work_dir
                else Path(tempfile.mkdtemp(prefix="dime-refresh-")))
    work_dir.mkdir(parents=True, exist_ok=True)
    try:
        prune_stale_refresh_dirs(exclude=work_dir)
    except Exception as exc:
        print(f"warning: refresh workdir pruning failed ({exc!r}); continuing")
    token = os.environ.get("HF_TOKEN")
    only = {s.strip() for s in args.seeders.split(",") if s.strip()} or None
    fingerprint = checkpoint_fingerprint(args.dataset, args.season, only,
                                         args.from_local)

    warehouse = work_dir / "warehouse.duckdb"
    backup = work_dir / "warehouse.rollback.duckdb"
    resume_done: set[str] = set()
    checkpoint: dict | None = None
    if args.continue_seeded:
        checkpoint = read_checkpoint(work_dir)
        if checkpoint is None:
            print(f"FAILED: --continue-seeded given but no checkpoint in {work_dir}")
            return 7
        if checkpoint.get("fingerprint") != fingerprint:
            print(f"FAILED: checkpoint fingerprint mismatch — the interrupted "
                  f"run used different dataset/season/seeder args; cannot continue")
            return 7
        seeded = seeded_copy_path(warehouse)
        if not seeded.is_file():
            print(f"FAILED: --continue-seeded given but no preserved seeded "
                  f"state at {seeded} — either no row-count gate failure "
                  f"happened in this workdir or it was already continued")
            return 7
        if not backup.is_file():
            print(f"FAILED: --continue-seeded given but rollback copy missing "
                  f"in {work_dir}")
            return 7
        try:
            ensure_writable_workdir(work_dir, seeded)
        except RuntimeError as exc:
            print(f"FAILED: {exc}")
            return 7
        shutil.copy2(seeded, warehouse)
        shutil.copy2(warehouse, backup)
        print(f"continue-seeded: restored {seeded} over {warehouse} — "
              f"seeding skipped, gates re-run against the repair ledger")
        resume_done = set(checkpoint.get("completed") or [])
        before = {k: int(v) for k, v in (checkpoint.get("before") or {}).items()}
        if not before:
            print("FAILED: checkpoint carries no baseline counts; cannot continue")
            return 7
        before_seasons = {
            str(table): {str(season): int(count) for season, count in seasons.items()}
            for table, seasons in (checkpoint.get("before_seasons") or {}).items()
        }
        if not before_seasons:
            print("continue-seeded: checkpoint predates season-slice baselines; "
                  "historical monotonic gate inactive for this continuation")
        args.skip_seed = True
        manifest = {}
    elif args.resume:
        checkpoint = read_checkpoint(work_dir)
        if checkpoint is None:
            print(f"FAILED: --resume given but no checkpoint in {work_dir}")
            return 7
        if checkpoint.get("fingerprint") != fingerprint:
            print(f"FAILED: checkpoint fingerprint mismatch — the interrupted "
                  f"run used different dataset/season/seeder args; cannot resume")
            return 7
        if not warehouse.is_file() or not backup.is_file():
            print(f"FAILED: --resume given but warehouse files missing in {work_dir}")
            return 7
        try:
            ensure_writable_workdir(work_dir, warehouse)
        except RuntimeError as exc:
            print(f"FAILED: {exc}")
            return 7
        shutil.copy2(warehouse, backup)
        print(f"resume: re-snapshotted rollback copy from current warehouse state")
        resume_done = set(checkpoint.get("completed") or [])
        before = {k: int(v) for k, v in (checkpoint.get("before") or {}).items()}
        if not before:
            print("FAILED: checkpoint carries no baseline counts; cannot resume")
            return 7
        before_seasons = {
            str(table): {str(season): int(count) for season, count in seasons.items()}
            for table, seasons in (checkpoint.get("before_seasons") or {}).items()
        }
        if not before_seasons:
            print("resume: checkpoint predates season-slice baselines; "
                  "historical monotonic gate inactive for this resumption")
        print(f"resuming: {len(resume_done)} seeders already complete: "
              f"{', '.join(checkpoint.get('completed') or []) or '(none)'}")
        manifest = {}
    else:
        if args.from_local:
            if not LOCAL_WAREHOUSE.is_file():
                print(f"FAILED: local warehouse missing: {LOCAL_WAREHOUSE}")
                return 2
            shutil.copy2(LOCAL_WAREHOUSE, warehouse)
            print(f"copied local warehouse -> {warehouse}")
            manifest = {}
        else:
            warehouse = pull_warehouse(args.dataset, work_dir, token)
            manifest = pull_manifest(args.dataset, token)
        if manifest:
            print(f"previous publish: sha256={manifest.get('sha256', '')[:12]} "
                  f"size={manifest.get('size')}")
        try:
            ensure_writable_workdir(work_dir, warehouse)
        except RuntimeError as exc:
            print(f"FAILED: {exc}")
            return 6
        shutil.copy2(warehouse, backup)
        before = snapshot_counts(backup)
        before_seasons = snapshot_season_counts(backup)
        print(f"baseline: {len(before)} tables, "
              f"{sum(before.values()):,} rows")
        checkpoint = {
            "fingerprint": fingerprint,
            "completed": [],
            "before": before,
            "before_seasons": before_seasons,
        }
        if not args.dry_run:
            write_checkpoint(work_dir, checkpoint)

    failures: list[str] = []
    skipped: dict[str, list[str]] = {}
    if not args.skip_seed:
        failures, skipped = run_seeders(
            warehouse, args.season, only, args.dry_run,
            resume_done=resume_done, checkpoint=checkpoint, work_dir=work_dir)
    if failures or skipped:
        skip_note = '; skipped: ' + ', '.join(skipped) if skipped else ''
        if args.dry_run:
            rollback_copy(warehouse, backup)
            print(f"FAILED: seeders failed: {', '.join(failures)}{skip_note}")
            return 3
        print(f"FAILED: seeders failed: {', '.join(failures)}{skip_note}; "
              f"partial state kept at {work_dir} — fix the cause and rerun "
              f"with --resume --work-dir {work_dir} to rerun the "
              f"{len(failures) + len(skipped)} failed/skipped seeders")
        return 3

    if not args.dry_run:
        after_counts = snapshot_counts(warehouse)
        intentional = load_repair_ledger(warehouse)
        ok, problems = check_counts(before, after_counts,
                                  args.allow_shrink,
                                  intentional=intentional)
        season_slice_problems = check_historical_season_counts(
            before_seasons, snapshot_season_counts(warehouse),
            intentional=intentional)
        if season_slice_problems:
            ok = False
            problems.extend(season_slice_problems)
        if not ok:
            shrunk = shrunk_tables(before, after_counts, intentional)
            for line in diff_shrunk_rows(backup, warehouse, shrunk):
                print(f"  row-diff: {line}")
            seeded = seeded_copy_path(warehouse)
            if seeded.is_file():
                seeded.unlink()
            warehouse.rename(seeded)
            shutil.copy2(backup, warehouse)
            print(f"rollback: seeded state PRESERVED at {seeded} and "
                  f"pre-seed copy restored over {warehouse}; checkpoint kept "
                  f"intact — seeding work is not lost")
            for p in problems:
                print(f"  check failed: {p}")
            print("FAILED: row-count checks failed, nothing published. "
                  "Validate the vanished rows above; if they are intentional "
                  f"removals, ledger the per-table counts in "
                  f"{repair_ledger_path(warehouse)} and rerun with "
                  f"--continue-seeded --work-dir {work_dir} to skip reseeding")
            return 4
        seeded = seeded_copy_path(warehouse)
        if seeded.is_file():
            seeded.unlink()
            print(f"row-count gate passed — cleared stale seeded copy {seeded}")
    else:
        print("dry-run: row-count check skipped (seeders ran dry)")

    fresh_hard: list[str] = []
    fresh_warnings: list[str] = []
    if not args.dry_run:
        fresh_hard, fresh_warnings = check_freshness(warehouse, args.season)
        from datetime import date
        from shared.tools._core import completed_season_for_date
        completed = completed_season_for_date(date.today()) or ""
        curr_hard, _ = check_currency(warehouse, args.season, completed)
        fresh_hard = fresh_hard + curr_hard
        for table, dupes in dedupe_unique_tables(warehouse).items():
            print(f"  dedupe removed {dupes} duplicate rows from {table}")
        for table, n in relabel_constant_seasons(warehouse).items():
            print(f"  relabel migration rewrote {n} constant-label rows in {table}")
        from backfill_player_keys import backfill as backfill_player_keys
        for table, rows in backfill_player_keys(warehouse).items():
            print(f"  player-key backfill keyed {rows} rows in {table}")
        from backfill_gamelogs_2024_25 import backfill as backfill_gamelogs_2425
        bf = backfill_gamelogs_2425(str(warehouse))
        if bf["inserted"]:
            print(f"  gamelogs 2024-25 backfill: {bf['inserted']} rows inserted "
                  f"from {bf['source_rows']} bbref source rows")
        from dedupe_gamelogs_sources import dedupe as dedupe_gamelogs
        n = dedupe_gamelogs(str(warehouse))
        if n:
            print(f"  gamelogs source dedupe removed {n} cross-source twin rows")
        from hist_shot_geometry import migrate_db as migrate_shot_geometry
        for key, rows in migrate_shot_geometry(warehouse).items():
            print(f"  hist-shot geometry migration: {rows} rows ({key})")
        from normalize_lineups_provenance import normalize as normalize_lineups_src
        n_lu = normalize_lineups_src(str(warehouse))
        if n_lu:
            print(f"  lineups provenance migration labeled {n_lu} legacy rows")
        from repair_lineups_measure_merge import repair as repair_lineups_mm
        import duckdb as _ddb
        _con = _ddb.connect(str(warehouse))
        try:
            lu_mm = repair_lineups_mm(_con)
        finally:
            _con.close()
        if lu_mm.get("merged_rows"):
            print(f"  lineups measure-merge repair: {lu_mm}")
        from retag_hist_pbp_seasons import retag as retag_hist_pbp
        retag_out = retag_hist_pbp(str(warehouse))
        if retag_out["retagged"] or retag_out["deduped"]:
            print(f"  hist-pbp season retag: {retag_out['retagged']} retagged, "
                  f"{retag_out['deduped']} legacy twins removed")
        from reconcile_cap_player_teams import reconcile as reconcile_cap_teams
        cap_rec = reconcile_cap_teams(str(warehouse))
        if cap_rec["reassigned"]:
            print(f"  cap-player team reconciliation: {cap_rec['reassigned']} rows "
                  f"(dead-money {cap_rec['dead_money']}, boxscore {cap_rec['boxscore']}, "
                  f"roster-fallback {cap_rec['roster_fallback']})")
        from normalize_gamelog_game_ids import normalize as normalize_gamelog_ids
        gid = normalize_gamelog_ids(str(warehouse))
        if gid["matched"] or gid["remnant_removed"]:
            print(f"  gamelog game-id normalization: {gid['matched']} canonicalized, "
                  f"{gid['unmatched']} unmatched kept, "
                  f"{gid['remnant_removed']} remnant rows ledgered")
        from normalize_scoreboard_season_tags import normalize as normalize_sb_seasons
        sb = normalize_sb_seasons(str(warehouse))
        if sb["retagged"]:
            print(f"  scoreboard season-tag normalization: {sb['retagged']} retagged from game_id, "
                  f"{sb['mismatch_remaining']} remaining")
        from normalize_schedule_team_vocab import normalize as normalize_sched_vocab
        sv = normalize_sched_vocab(str(warehouse))
        if sv["remapped"] or sv["twins_dropped"]:
            print(f"  schedule team-vocab normalization: {sv['remapped']} remapped, "
                  f"{sv['twins_dropped']} canonical twins dropped, "
                  f"{sv['stale_remaining']} stale remaining")
        from normalize_hist_shots_game_ids import normalize as normalize_hist_shots_ids
        hs = normalize_hist_shots_ids(str(warehouse))
        if hs["remapped"] or hs["collisions_dropped"]:
            print(f"  hist-shots game-id normalization: {hs['remapped']} canonicalized, "
                  f"{hs['collisions_dropped']} canonical twins dropped, "
                  f"{hs['noncanonical_remaining']} noncanonical remaining")
        from annotate_static_provenance import annotate as annotate_static_prov
        sp = annotate_static_prov(str(warehouse))
        for sp_table, sp_res in sp.items():
            if sp_res["added_columns"]:
                print(f"  static provenance annotation: {sp_table} "
                      f"+{sp_res['added_columns']} cols, {sp_res['backfilled']} rows")
        fresh_hard = fresh_hard + check_uniqueness(warehouse)
        reg_problems = check_table_registration(warehouse)
        contract_problems = (check_provenance_column_contract(warehouse) +
                             check_game_identity_invariants(warehouse))
        inv_hard, inv_warnings = split_invariant_severity(
            check_invariants(warehouse, declared_tables()) + reg_problems + contract_problems)
        for p in inv_warnings:
            print(f"  invariant WARNING (seeder fix in flight, publish kept): {p}")
        if inv_hard:
            for p in inv_hard:
                print(f"  invariant FAILED: {p}")
            print("FAILED: warehouse invariants violated — publish REFUSED. "
                  "These are internal-consistency failures (thin seeding, "
                  "count inflation, missing columns, partial coverage), never "
                  "upstream-excusable; fix the seeder or the data and rerun")
            return 7

        runtime = sync_runtime_warehouse(warehouse)
        runtime_problems = check_declared_tables(runtime, declared_tables())
        if runtime_problems:
            for p in runtime_problems:
                print(f"  runtime invariant FAILED: {p}")
            print("FAILED: warehouse-runtime.duckdb failed the declared-tables "
                  "gate immediately after syncing from the refreshed warehouse — "
                  "the serving artifact is corrupt, publish REFUSED")
            return 7
        print(f"runtime warehouse synced and gated: {runtime}")

        from warehouse_meta import write_meta
        n_meta = write_meta(str(warehouse))
        print(f"warehouse_meta freshness table written: {n_meta} tables")

    from build_data_dictionary import write_dictionary
    dictionary_path = write_dictionary(warehouse)
    if warehouse.parent != LOCAL_WAREHOUSE.parent and LOCAL_WAREHOUSE.parent.is_dir():
        local_dict = LOCAL_WAREHOUSE.parent / dictionary_path.name
        shutil.copy2(dictionary_path, local_dict)
        print(f"dictionary also staged at {local_dict}")

    if args.skip_publish:
        print("skip-publish: done, warehouse staged at", warehouse)
        return 0

    from publish_warehouse import publish
    verdict = publish(warehouse, dataset=args.dataset, token=token,
                      dry_run=args.dry_run,
                      commit_message=f"refresh {args.season} "
                                     f"({len(before)} baseline tables)")
    print(json.dumps({k: v for k, v in verdict.items()
                      if k != "card"}, indent=2, sort_keys=True))
    if not args.dry_run and not verdict.get("skipped") \
            and not verdict.get("commit"):
        print("FAILED: publish produced no commit")
        return 5
    for p in fresh_warnings:
        print(f"  freshness WARNING (upstream-blocked, publish kept): {p}")
    if fresh_hard:
        for p in fresh_hard:
            print(f"  freshness FAILED (publish kept): {p}")
        print("FAILED: declared tables missing both current and completed "
              "seasons; fresh data WAS published, stale tables named above")
        return 6
    if auto_workdir and not args.dry_run and verdict.get("commit"):
        try:
            shutil.rmtree(work_dir)
            print(f"auto workdir cleaned after successful publish: {work_dir}")
        except OSError as exc:
            print(f"warning: workdir cleanup failed ({exc}); "
                  f"pruned automatically after 48h")
    else:
        print("rollback copy kept at", backup)
    return 0


if __name__ == "__main__":
    sys.exit(main())
