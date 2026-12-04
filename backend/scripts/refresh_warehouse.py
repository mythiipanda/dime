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
            except Exception:
                pass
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


FRESHNESS_ALLOWLIST = {
    "silver_bbref_awards",
    "silver_raptor_player",
    "silver_raptor_team",
    "silver_combine",
    "silver_draft_boards",
    "silver_prospect_stats",
    "silver_news",
    "silver_cap_history",
    "silver_hist_salaries",
    "silver_bbref_gamelogs_2024_25",
    "silver_rookie_extensions",
    "silver_playoff_inactive",
    "silver_player_dimension",
}


CURRENT_SEASON_TABLES = {
    "silver_boxscores",
    "silver_shots",
    "silver_scoreboard",
    "silver_leaders_pts",
    "silver_standings",
    "silver_team_ratings",
    "silver_player_gamelogs",
    "silver_on_off",
    "silver_lineups",
    "silver_injuries",
    "silver_transactions",
}

COMPLETED_SEASON_TABLES = {
    "silver_hist_player_seasons",
    "silver_hist_lineups",
    "silver_hist_team_seasons",
    "silver_impact",
    "silver_playoff_gamelogs",
    "silver_hist_standings",
}


UPSTREAM_BLOCKED_WARN = {
    "silver_hist_pbp",
    "silver_hist_possessions",
    "silver_rapm",
    "silver_rapm_prior",
    "silver_stints",
    "silver_four_factors",
    "silver_wowy",
    "silver_hist_lineups",
}


def check_currency(warehouse: Path, season: str, completed: str) -> tuple[bool, list[str]]:
    import duckdb
    con = duckdb.connect(str(warehouse), read_only=True)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        problems = []
        for table in sorted(CURRENT_SEASON_TABLES):
            if table not in present:
                problems.append(f"{table}: missing entirely, "
                                f"expected current season {season}")
                continue
            n = con.execute(
                f'SELECT COUNT(*) FROM "{table}" '
                f"WHERE _season = '{season}'").fetchone()[0]
            if not n:
                problems.append(f"{table}: no rows for current "
                                f"season {season}")
        for table in sorted(COMPLETED_SEASON_TABLES):
            if table not in present:
                problems.append(f"{table}: missing entirely, "
                                f"expected completed season {completed}")
                continue
            n = con.execute(
                f'SELECT COUNT(*) FROM "{table}" '
                f"WHERE _season = '{completed}'").fetchone()[0]
            if not n:
                problems.append(f"{table}: no rows for completed "
                                f"season {completed}")
        hard = [p for p in problems
                if p.split(":")[0] not in UPSTREAM_BLOCKED_WARN]
        for p in problems:
            if p.split(":")[0] in UPSTREAM_BLOCKED_WARN:
                print(f"  currency warn: {p}")
        return hard, problems
    finally:
        con.close()


UNIQUENESS_KEYS = {
    "silver_boxscores": "(GAME_ID, PLAYER_ID)",
    "silver_boxscores_ext": "(GAME_ID, PLAYER_ID)",
    "silver_shots": "(GAME_ID, GAME_EVENT_ID)",
    "silver_team_games": "(Team_ID, Game_ID)",
    "silver_combine": "(PLAYER_NAME, _season)",
    "silver_hist_salaries": "(_entity, PLAYER_ID, PLAYER_NAME, SEASON_YEAR, SEASON, TEAM_NAME, TEAM_ABBREVIATION, SALARY)",
    "silver_hist_shots": "(_entity, game_id, period, clock, person_id, action_type, sub_type, shot_result, x_legacy, y_legacy)",
    "silver_zone_splits": "(_entity, PLAYER_ID, ZONE, FGA, FGM, FGA_PCT, FG_PCT, _season)",
    "silver_injury_entries": "(PERSON_ID, REPORT_DATE, INJURY)",
    "silver_on_off": "(_entity, _season, Stat, \"On\", \"Off\", \"On-Off\")",
    "silver_player_season": "(PLAYER_ID, _season)",
    "silver_hist_player_seasons": "(player_id, _season)",
}

DENSITY_TABLES = {
    "silver_shots": "GAME_ID",
    "silver_hist_shots": "game_id",
    "silver_boxscores": "GAME_ID",
}
DENSITY_MIN_RATIO = 0.5
DENSITY_MIN_GAMES = 20

UNIQUENESS_PREFER_NONEMPTY = {
    "silver_boxscores_ext": "MINUTES",
}

PROVENANCE_COLUMNS = ("_season", "_source", "_fetched_at", "_entity")

GAME_IDENTITY_CONTRACTS = {
    "silver_boxscores": ("GAME_ID", True),
    "silver_boxscores_ext": ("GAME_ID", True),
    "silver_team_games": ("Game_ID", True),
    "silver_player_gamelogs": ("Game_ID", False),
    "silver_shots": ("GAME_ID", True),
    "silver_hist_shots": ("game_id", True),
    "silver_hist_gamelogs": ("game_id", True),
    "silver_hist_possessions": ("game_id", True),
    "silver_stints": ("game_id", True),
    "silver_playoffs": ("GAME_ID", True),
    "silver_playoff_gamelogs": ("Game_ID", True),
    "silver_scoreboard": ("GAME_ID", True),
}

REQUIRED_COLUMNS = {
    "silver_stints": ["poss_home", "poss_away"],
    "silver_player_season": ["PLAYER_ID", "PLAYER", "TEAM", "GP"],
    "silver_hist_player_seasons": ["player_id", "player_name", "team_abbreviation", "gp"],
    "silver_boxscores": ["GAME_ID", "PLAYER_ID"],
    "silver_salaries": ["PLAYER_NAME", "TEAM"],
    "silver_standings": ["TeamID", "WINS", "LOSSES"],
    "silver_team_games": ["Team_ID", "Game_ID", "MATCHUP", "PTS"],
}
REQUIRED_COLUMNS_SEASON_FLOOR = {
    "silver_stints": "2022-23",
}

GP_BOUNDS = {
    "silver_team_games": ("Team_ID", 110),
}

COVERAGE_PAIRS = [
    ("silver_boxscores", "GAME_ID", "silver_team_games", "Game_ID"),
]
COVERAGE_MIN_RATIO = 0.9

SEASON_DERIVATION_PARITY = {
    "silver_stints": "silver_hist_possessions",
    "silver_wowy_derived": "silver_stints",
    "silver_on_off_derived": "silver_on_off",
    "silver_four_factors": "silver_boxscores",
}

SEASON_FORMAT_TABLES = [
    "silver_boxscores", "silver_team_games", "silver_stints", "silver_shots",
    "silver_hist_shots", "silver_hist_possessions", "silver_hist_gamelogs",
    "silver_player_gamelogs", "silver_cap_history", "silver_games_missed",
    "silver_hist_salaries",
]
SEASON_FORMAT_EXEMPTIONS = {
    "silver_combine": ("^[0-9]{4}$", "class year"),
    "silver_draft_boards": ("^[0-9]{4}$", "class year"),
    "silver_prospect_stats": ("^[0-9]{4}$", "class year"),
    "silver_news": ("^news$", "non-seasonal feed"),
}
SEASON_SPAN_EXPECTATIONS = {
    "silver_four_factors_team": ("2023-24", "2026-27"),
    "silver_hist_draft": ("1996-97", "2026-27"),
    "silver_hist_gamelogs": ("1996-97", "2026-27"),
    "silver_hist_hustle": ("2015-16", "2025-26"),
    "silver_hist_lineups": ("2009-10", "2025-26"),
    "silver_hist_pbp": ("2021-22", "2025-26"),
    "silver_hist_player_seasons": ("1996-97", "2025-26"),
    "silver_hist_possessions": ("2009-10", "2025-26"),
    "silver_hist_shots": ("2009-10", "2026-27"),
    "silver_hist_standings": ("2009-10", "2025-26"),
    "silver_schedule": ("2024-25", "2026-27"),
    "silver_hist_team_seasons": ("1996-97", "2025-26"),
    "silver_impact": ("2021-22", "2025-26"),
    "silver_leaders_ast": ("2024-25", "2026-27"),
    "silver_leaders_blk": ("2024-25", "2026-27"),
    "silver_leaders_dreb": ("2025-26", "2026-27"),
    "silver_leaders_fg_pct": ("2024-25", "2026-27"),
    "silver_leaders_ft_pct": ("2026-27", "2026-27"),
    "silver_leaders_fta": ("2026-27", "2026-27"),
    "silver_leaders_pts": ("2019-20", "2026-27"),
    "silver_leaders_reb": ("2024-25", "2026-27"),
    "silver_leaders_stl": ("2024-25", "2026-27"),
    "silver_lineups": ("2015-16", "2026-27"),
    "silver_on_off": ("2024-25", "2026-27"),
    "silver_on_off_derived": ("2024-25", "2026-27"),
    "silver_player_gamelogs": ("2024-25", "2026-27"),
    "silver_playoff_gamelogs": ("2010-11", "2025-26"),
    "silver_preseason_projections": ("2022-23", "2026-27"),
    "silver_rapm_prior": ("2021-22", "2025-26"),
    "silver_rosters": ("2023-24", "2026-27"),
    "silver_standings": ("2023-24", "2026-27"),
    "silver_stints": ("2009-10", "2025-26"),
    "silver_team_games": ("2023-24", "2026-27"),
    "silver_team_ratings": ("2015-16", "2026-27"),
    "silver_tracking_pt_defend": ("2013-14", "2026-27"),
    "silver_tracking_pt_shot": ("2013-14", "2026-27"),
    "silver_tracking_pt_stats": ("2013-14", "2026-27"),
    "silver_transactions": ("2014-15", "2026-27"),
    "silver_wowy_derived": ("2009-10", "2025-26"),
}
SEASON_RANGE_LABEL_TABLES = {"silver_games_missed", "silver_hist_salaries"}
MINUTES_CONSERVATION_TOLERANCE_MIN = 0.5
MINUTES_CONSERVATION_VIOLATION_RATE = 0.005
SHOTS_BOXSCORE_MISMATCH_RATE = 0.005
TEAM_GAMES_COMPLETE_MIN = 60
TEAM_GAMES_THIN_SLACK = 5
CONTRACT_PAYROLL_MIN_CAP_RATIO = 0.5
CONTRACT_PAYROLL_MAX_CAP_RATIO = 1.6
CONTRACT_PAYROLL_ROOM_TOLERANCE = 0.10
POSS_SUM_MIN = 50.0
POSS_SUM_MAX = 160.0

INVARIANT_WARN_ONLY: list[tuple[str, str]] = [
    ("silver_lineups", "NULL _source"),
    ("silver_cap_players", "minor cross-source payroll divergence"),
]


def dedupe_unique_tables(warehouse: Path) -> dict[str, int]:
    import duckdb
    con = duckdb.connect(str(warehouse))
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        removed: dict[str, int] = {}
        for table, key in sorted(UNIQUENESS_KEYS.items()):
            if table not in present:
                continue
            dupes = con.execute(
                f'SELECT COUNT(*) - COUNT(DISTINCT {key}) FROM "{table}"'
            ).fetchone()[0]
            if dupes:
                prefer = UNIQUENESS_PREFER_NONEMPTY.get(table)
                if prefer:
                    nonempty = (
                        f'"{prefer}" IS NOT NULL AND '
                        f"CAST(\"{prefer}\" AS VARCHAR) != ''")
                    con.execute(
                        f'DELETE FROM "{table}" WHERE rowid NOT IN ('
                        "SELECT rowid FROM (SELECT rowid, ROW_NUMBER() OVER ("
                        f"PARTITION BY {key[1:-1]} ORDER BY (CASE WHEN {nonempty} "
                        f'THEN 0 ELSE 1 END), rowid) rn FROM "{table}") ranked WHERE rn = 1)')
                else:
                    con.execute(
                        f'DELETE FROM "{table}" WHERE rowid NOT IN ('
                        f"SELECT MIN(rowid) FROM \"{table}\" GROUP BY {key[1:-1]})")
                removed[table] = dupes
        return removed
    finally:
        con.close()


def relabel_constant_seasons(warehouse: Path) -> dict[str, int]:
    import duckdb
    relabels = [
        ("silver_cap_history", "season_label", "league"),
        ("silver_games_missed", "SEASON", "1996-2025"),
        ("silver_hist_salaries", "SEASON", "1984-2021"),
    ]
    con = duckdb.connect(str(warehouse))
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        rewritten: dict[str, int] = {}
        for table, label_col, legacy in relabels:
            if table not in present:
                continue
            have = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
            if label_col not in have or "_season" not in have:
                continue
            n = con.execute(
                f'SELECT COUNT(*) FROM "{table}" WHERE _season = ?',
                [legacy]).fetchone()[0]
            if n:
                con.execute(
                    f'UPDATE "{table}" SET _season = "{label_col}" '
                    "WHERE _season = ?", [legacy])
                rewritten[table] = n
        return rewritten
    finally:
        con.close()


def check_uniqueness(warehouse: Path) -> list[str]:
    import duckdb
    keys = UNIQUENESS_KEYS
    con = duckdb.connect(str(warehouse), read_only=True)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        problems = []
        for table, key in sorted(keys.items()):
            if table not in present:
                continue
            dupes = con.execute(
                f'SELECT COUNT(*) - COUNT(DISTINCT {key}) FROM "{table}"'
            ).fetchone()[0]
            if dupes:
                problems.append(
                    f"{table}: {dupes} duplicate rows on {key}")
        return problems
    finally:
        con.close()


def check_provenance_column_contract(warehouse: Path) -> list[str]:
    import duckdb
    con = duckdb.connect(str(warehouse), read_only=True)
    try:
        tables = sorted(r[0] for r in con.execute("SHOW TABLES").fetchall()
                        if r[0].startswith("silver_"))
        problems: list[str] = []
        for table in tables:
            cols = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
            missing = [c for c in PROVENANCE_COLUMNS if c not in cols]
            if missing:
                problems.append(
                    f"{table}: provenance columns missing: {', '.join(missing)} — "
                    "save_frame/write_unit annotate every silver row, so "
                    "an absent provenance column means an off-path write")
        return problems
    finally:
        con.close()


def check_game_identity_invariants(warehouse: Path) -> list[str]:
    import duckdb
    con = duckdb.connect(str(warehouse), read_only=True)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        problems: list[str] = []
        for table, (id_col, enforce_canonical) in sorted(GAME_IDENTITY_CONTRACTS.items()):
            if table not in present:
                continue
            cols = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
            if id_col not in cols or "_season" not in cols:
                continue
            casted = f'CAST("{id_col}" AS VARCHAR)'
            canonical = (
                f"(length({casted}) = 10 AND {casted} ~ '^[0-9]+$' AND "
                f"substring({casted}, 1, 3) IN "
                "('001','002','003','004','005','006'))"
            )
            if enforce_canonical:
                bad = con.execute(
                    f'SELECT COUNT(*) FROM "{table}" '
                    f"WHERE NOT COALESCE({canonical}, FALSE)"
                ).fetchone()[0]
                if bad:
                    examples = [r[0] for r in con.execute(
                        f'SELECT DISTINCT "{id_col}" FROM "{table}" '
                        f"WHERE NOT COALESCE({canonical}, FALSE) LIMIT 3"
                    ).fetchall()]
                    problems.append(
                        f"{table}: {bad} rows with non-canonical {id_col} — "
                        "game-key join vocabulary is the 10-digit nba_api id "
                        f"with prefix 001-006; examples: {examples}")
            season_tag = "(_season ~ '^[0-9]{4}-[0-9]{2}$')"
            season_digits = (
                "lpad(CAST((TRY_CAST(substring(CAST(_season AS VARCHAR), 1, 4) "
                "AS INTEGER) % 100) AS VARCHAR), 2, '0')"
            )
            mismatched = con.execute(
                f'SELECT COUNT(*) FROM "{table}" WHERE {canonical} AND {season_tag} '
                f"AND substring({casted}, 4, 2) != {season_digits}"
            ).fetchone()[0]
            if mismatched:
                examples = con.execute(
                    f'SELECT DISTINCT "{id_col}", _season FROM "{table}" '
                    f"WHERE {canonical} AND {season_tag} "
                    f"AND substring({casted}, 4, 2) != {season_digits} LIMIT 3"
                ).fetchall()
                problems.append(
                    f"{table}: {mismatched} rows whose {id_col} season digits "
                    "disagree with _season — season filters and game joins "
                    f"describe different seasons; examples: {examples}")
        return problems
    finally:
        con.close()


def declared_tables() -> list[str]:
    text = (SCRIPTS_DIR.parent / "shared" / "tools" / "league"
            / "sql_schema.py").read_text()
    m = re.search(r"_SQL_TABLES\s*=\s*\[(.*?)\]", text, re.S)
    if not m:
        raise RuntimeError("sql_schema.py carries no _SQL_TABLES declaration")
    return sorted(set(re.findall(r'"(silver_[a-z0-9_]+)"', m.group(1))))


def sync_runtime_warehouse(warehouse: Path) -> Path:
    runtime = warehouse.parent / "warehouse-runtime.duckdb"
    tmp = warehouse.parent / (runtime.name + ".sync-tmp")
    shutil.copy2(warehouse, tmp)
    os.replace(tmp, runtime)
    return runtime


def check_declared_tables(warehouse: Path,
                          declared: list[str] | None = None) -> list[str]:
    import duckdb
    if declared is None:
        declared = declared_tables()
    con = duckdb.connect(str(warehouse), read_only=True)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        problems: list[str] = []
        for table in declared:
            if table not in present:
                problems.append(f"{table}: declared table missing from warehouse")
                continue
            n = con.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0]
            if n == 0:
                problems.append(f"{table}: declared table present but empty")
        return problems
    finally:
        con.close()


def check_salary_team_attribution(con) -> list[str]:
    problems: list[str] = []
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if not {"silver_salaries", "silver_transactions"} <= present:
        return problems
    sal_cols = {r[0] for r in con.execute('DESCRIBE "silver_salaries"').fetchall()}
    txn_cols = {r[0] for r in con.execute('DESCRIBE "silver_transactions"').fetchall()}
    if not {"TEAM", "PLAYER_NAME", "_season"} <= sal_cols:
        return problems
    if not {"txn_date", "txn_type", "team_id"} <= txn_cols:
        return problems
    from shared.contracts import canonical_team_abbr, normalize_name
    from shared.tools._core import _STATIC_TEAMS
    team_abbr = {tid: abbr for abbr, _full, tid in _STATIC_TEAMS}
    sal_rows = con.execute(
        "SELECT PLAYER_NAME, PLAYER_ID, TEAM, ROW_KIND, SALARY, _season"
        " FROM silver_salaries").fetchall() if "SALARY" in sal_cols else []
    if not sal_rows:
        return problems
    latest = max(str(r[5] or "") for r in sal_rows)
    roster = [r for r in sal_rows
              if str(r[5] or "") == latest
              and str(r[3] or "roster") == "roster"]
    if not roster:
        return problems
    txn_rows = con.execute(
        "SELECT player, player_id, team, team_id, txn_type, txn_date"
        " FROM silver_transactions ORDER BY txn_date").fetchall()
    pid_key = lambda v: str(v).strip() if v is not None else ""
    txn_by_pid: dict[str, list] = {}
    txn_by_name: dict[str, list] = {}
    for player, pid, team, tid, ttype, tdate in txn_rows:
        abbr = team_abbr.get(int(tid)) if tid is not None else None
        if abbr is None:
            continue
        entry = (str(ttype or ""), str(tdate or ""), abbr)
        k = pid_key(pid)
        if k and k != "None":
            txn_by_pid.setdefault(k, []).append(entry)
        slug = str(player or "").replace("-", "").lower()
        if slug:
            txn_by_name.setdefault(slug, []).append(entry)
    affirming = {"signing", "trade"}
    findings = []
    for name, pid, team, _kind, salary, _season in roster:
        entries = txn_by_pid.get(pid_key(pid))
        if entries is None:
            entries = txn_by_name.get(normalize_name(name), [])
        if not entries:
            continue
        row_team = canonical_team_abbr(team)
        linked = {canonical_team_abbr(a) for _t, _d, a in entries}
        if row_team in linked:
            continue
        affirmed = [(d, a) for t, d, a in entries if t.lower() in affirming]
        if not affirmed:
            continue
        affirmed.sort()
        latest_date, latest_team = affirmed[-1]
        amount = f" ${float(salary):,.0f}" if salary is not None else ""
        findings.append(
            f"{name} roster row {row_team}{amount} — no transaction ever links"
            f" the player to {row_team}; latest team-affirming transaction"
            f" places them with {canonical_team_abbr(latest_team)} ({latest_date})")
    for f in sorted(set(findings)):
        problems.append(f"silver_salaries: team-attribution skew — {f}")
    return problems



TEAM_TRICODES_30 = frozenset({
    "ATL", "BKN", "BOS", "CHA", "CHI", "CLE", "DAL", "DEN", "DET", "GSW",
    "HOU", "IND", "LAC", "LAL", "MEM", "MIA", "MIL", "MIN", "NOP", "NYK",
    "OKC", "ORL", "PHI", "PHX", "POR", "SAC", "SAS", "TOR", "UTA", "WAS",
})

TEAM_IDS_30 = frozenset({
    1610612737, 1610612751, 1610612738, 1610612766, 1610612741, 1610612739,
    1610612742, 1610612743, 1610612765, 1610612744, 1610612745, 1610612754,
    1610612746, 1610612747, 1610612763, 1610612748, 1610612749, 1610612750,
    1610612740, 1610612752, 1610612760, 1610612753, 1610612755, 1610612756,
    1610612757, 1610612758, 1610612759, 1610612761, 1610612762, 1610612764,
})


def check_money_value_invariants(con) -> list[str]:
    problems: list[str] = []
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    for table in ("silver_salaries", "silver_contracts"):
        if table not in present:
            continue
        cols = {r[0]: str(r[1]) for r in con.execute(
            f'DESCRIBE "{table}"').fetchall()}
        money = [c for c in cols
                 if c in ("CAP_HIT", "GUARANTEED", "SALARY")
                 or c.startswith("SALARY_")]
        for c in sorted(money):
            ctype = cols[c].upper()
            if not any(k in ctype for k in ("DOUBLE", "FLOAT", "DECIMAL",
                                            "BIGINT", "INTEGER", "HUGEINT")):
                continue
            n = con.execute(
                f'SELECT COUNT(*) FROM "{table}" WHERE "{c}" IS NOT NULL'
                f' AND ("{c}" < 0 OR isnan("{c}"::DOUBLE) OR isinf("{c}"::DOUBLE))'
            ).fetchone()[0]
            if n:
                examples = con.execute(
                    f'SELECT "{c}" FROM "{table}" WHERE "{c}" IS NOT NULL'
                    f' AND ("{c}" < 0 OR isnan("{c}"::DOUBLE) OR isinf("{c}"::DOUBLE))'
                    f" LIMIT 3").fetchall()
                problems.append(
                    f"{table}: {n} rows with negative/NaN/infinite {c}"
                    " — salary and cap-hit values must be non-negative finite"
                    f" (examples: {[r[0] for r in examples]})")
    return problems


def check_draft_pick_invariants(con) -> list[str]:
    problems: list[str] = []
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if "silver_future_picks" not in present:
        return problems
    cols = {r[0] for r in con.execute('DESCRIBE "silver_future_picks"').fetchall()}
    if not {"DRAFT_YEAR", "ROUND", "ORIG_TEAM"} <= cols:
        return problems
    n = con.execute(
        'SELECT COUNT(*) FROM silver_future_picks WHERE "ROUND" IS NULL'
        ' OR "ROUND" NOT IN (1, 2)').fetchone()[0]
    if n:
        problems.append(
            f"silver_future_picks: {n} rows with ROUND outside {{1, 2}}"
            " — NBA drafts have exactly two rounds")
    rows = con.execute(
        "SELECT DISTINCT ORIG_TEAM FROM silver_future_picks"
        " WHERE ORIG_TEAM IS NOT NULL").fetchall()
    bad = sorted(str(r[0]) for r in rows if str(r[0]) not in TEAM_TRICODES_30)
    if bad:
        problems.append(
            "silver_future_picks: ORIG_TEAM values outside the canonical"
            f" 30-team tricodes: {bad[:6]}")
    null_orig = con.execute(
        "SELECT COUNT(*) FROM silver_future_picks WHERE ORIG_TEAM IS NULL"
    ).fetchone()[0]
    if null_orig:
        problems.append(
            f"silver_future_picks: {null_orig} rows with NULL ORIG_TEAM")
    total_dups = con.execute(
        'SELECT COUNT(*) FROM (SELECT DRAFT_YEAR, "ROUND", ORIG_TEAM'
        " FROM silver_future_picks GROUP BY 1, 2, 3 HAVING COUNT(*) > 1) q"
    ).fetchone()[0]
    if total_dups:
        dups = con.execute(
            'SELECT DRAFT_YEAR, "ROUND", ORIG_TEAM, COUNT(*) c'
            " FROM silver_future_picks GROUP BY 1, 2, 3 HAVING c > 1"
            " ORDER BY c DESC LIMIT 3").fetchall()
        problems.append(
            f"silver_future_picks: {total_dups} duplicate (DRAFT_YEAR, ROUND,"
            " ORIG_TEAM) pick keys — a franchise holds at most one of its own"
            f" pick per round (worst: {dups})")
    if "HELD_BY" in cols:
        vals = [r[0] for r in con.execute(
            'SELECT DISTINCT "HELD_BY" FROM silver_future_picks'
            ' WHERE "HELD_BY" IS NOT NULL').fetchall()]
        bad_holders: dict[str, list[str]] = {}
        for v in vals:
            invalid = [seg for seg in str(v).split(";")
                       if seg not in TEAM_TRICODES_30]
            for seg in invalid:
                bad_holders.setdefault(seg, []).append(str(v))
        if bad_holders:
            detail = "; ".join(
                f"'{seg}' in [{', '.join(sorted(set(v))[:3])}]"
                for seg, v in sorted(bad_holders.items())[:4])
            problems.append(
                "silver_future_picks: HELD_BY values with non-canonical team"
                " segments (semicolon-joined holder lists must carry only"
                f" 30-team tricodes): {detail}")
    return problems


def check_team_identity_invariants(con) -> list[str]:
    problems: list[str] = []
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    for table in ("silver_rosters", "silver_standings"):
        if table not in present:
            continue
        cols = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
        for col in sorted(c for c in cols
                          if c in ("TEAM", "TEAM_ABBREVIATION", "TEAM_ABBR")):
            rows = con.execute(
                f'SELECT DISTINCT "{col}" FROM "{table}" WHERE "{col}" IS NOT NULL'
            ).fetchall()
            bad = sorted({str(r[0]) for r in rows
                          if str(r[0]) not in TEAM_TRICODES_30})
            if bad:
                problems.append(
                    f"{table}: {col} values outside the canonical 30-team"
                    f" tricodes: {bad[:6]}")
        for col in sorted(c for c in cols if c in ("TEAM_ID", "TeamID")):
            rows = con.execute(
                f'SELECT DISTINCT "{col}" FROM "{table}" WHERE "{col}" IS NOT NULL'
            ).fetchall()
            bad_ids = sorted({int(r[0]) for r in rows
                              if int(r[0]) not in TEAM_IDS_30})
            if bad_ids:
                problems.append(
                    f"{table}: {col} values outside the 30 franchise ids"
                    f" (franchise-stable across relocations): {bad_ids[:6]}")
    return problems



def check_referential_range_invariants(con) -> list[str]:
    problems: list[str] = []
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}

    if "silver_playoffs" in present:
        cols = {r[0] for r in con.execute('DESCRIBE "silver_playoffs"').fetchall()}
        if "TEAM_ABBREVIATION" in cols:
            bad = sorted({str(r[0]) for r in con.execute(
                'SELECT DISTINCT TEAM_ABBREVIATION FROM silver_playoffs'
                ' WHERE TEAM_ABBREVIATION IS NOT NULL').fetchall()
                if str(r[0]) not in TEAM_TRICODES_30})
            if bad:
                problems.append(
                    f"silver_playoffs: TEAM_ABBREVIATION values outside the"
                    f" canonical 30-team tricodes: {bad[:6]}")
        if "WL" in cols:
            bad = sorted({str(r[0]) for r in con.execute(
                "SELECT DISTINCT WL FROM silver_playoffs WHERE WL IS NOT NULL"
                ).fetchall() if str(r[0]) not in ("W", "L")})
            if bad:
                problems.append(
                    f"silver_playoffs: WL values outside {{W, L}}: {bad[:6]}")
        counting = [c for c in ("PTS", "MIN", "FGM", "FGA", "FG3M", "FG3A",
                                "FTM", "FTA", "OREB", "REB", "AST", "STL",
                                "BLK", "TOV", "PF") if c in cols]
        if counting:
            cond = " OR ".join(f'"{c}" < 0' for c in counting)
            n = con.execute(
                f"SELECT COUNT(*) FROM silver_playoffs WHERE {cond}").fetchone()[0]
            if n:
                problems.append(
                    f"silver_playoffs: {n} rows with negative counting stats")
        for make, att in (("FGM", "FGA"), ("FG3M", "FG3A"), ("FTM", "FTA")):
            if make in cols and att in cols:
                n = con.execute(
                    f'SELECT COUNT(*) FROM silver_playoffs WHERE "{make}" > "{att}"'
                    ).fetchone()[0]
                if n:
                    problems.append(
                        f"silver_playoffs: {n} rows with {make} > {att}"
                        f" (makes exceed attempts)")
        for pct in sorted(c for c in cols if c.endswith("_PCT")):
            n = con.execute(
                f'SELECT COUNT(*) FROM silver_playoffs WHERE "{pct}" < 0 OR'
                f' "{pct}" > 1').fetchone()[0]
            if n:
                problems.append(
                    f"silver_playoffs: {n} rows with {pct} outside [0, 1]")
        if {"GAME_ID", "TEAM_ID"} <= cols:
            n = con.execute(
                "SELECT COUNT(*) - COUNT(DISTINCT GAME_ID || '|' || TEAM_ID)"
                " FROM silver_playoffs").fetchone()[0]
            if n:
                problems.append(
                    f"silver_playoffs: {n} duplicate (GAME_ID, TEAM_ID) rows")

    if "silver_standings" in present:
        cols = {r[0] for r in con.execute('DESCRIBE "silver_standings"').fetchall()}
        if "Conference" in cols:
            bad = sorted({str(r[0]) for r in con.execute(
                "SELECT DISTINCT Conference FROM silver_standings"
                " WHERE Conference IS NOT NULL").fetchall()
                if str(r[0]) not in ("East", "West")})
            if bad:
                problems.append(
                    f"silver_standings: Conference values outside"
                    f" {{East, West}}: {bad[:6]}")
        if "PlayoffRank" in cols:
            n = con.execute(
                "SELECT COUNT(*) FROM silver_standings WHERE PlayoffRank"
                " IS NOT NULL AND (PlayoffRank < 1 OR PlayoffRank > 15)").fetchone()[0]
            if n:
                problems.append(
                    f"silver_standings: {n} rows with PlayoffRank outside [1, 15]")
        if {"WINS", "LOSSES"} <= cols:
            n = con.execute(
                "SELECT COUNT(*) FROM silver_standings WHERE WINS < 0 OR"
                " LOSSES < 0 OR WINS + LOSSES > 82").fetchone()[0]
            if n:
                problems.append(
                    f"silver_standings: {n} rows with negative or impossible"
                    f" WINS/LOSSES records")
        if "WinPCT" in cols:
            n = con.execute(
                "SELECT COUNT(*) FROM silver_standings WHERE WinPCT < 0 OR"
                " WinPCT > 1").fetchone()[0]
            if n:
                problems.append(
                    f"silver_standings: {n} rows with WinPCT outside [0, 1]")
        if {"SeasonID", "TeamID"} <= cols:
            n = con.execute(
                "SELECT COUNT(*) - COUNT(DISTINCT SeasonID || '|' || TeamID)"
                " FROM silver_standings").fetchone()[0]
            if n:
                problems.append(
                    f"silver_standings: {n} duplicate (SeasonID, TeamID) rows")

    if "silver_prospect_stats" in present:
        cols = {r[0] for r in con.execute('DESCRIBE "silver_prospect_stats"').fetchall()}
        counting = [c for c in ("GP", "PTS", "REB", "AST") if c in cols]
        if counting:
            cond = " OR ".join(f'"{c}" < 0' for c in counting)
            n = con.execute(
                f"SELECT COUNT(*) FROM silver_prospect_stats WHERE {cond}").fetchone()[0]
            if n:
                problems.append(
                    f"silver_prospect_stats: {n} rows with negative"
                    f" GP/PTS/REB/AST")
        if "TS_PCT" in cols:
            n = con.execute(
                "SELECT COUNT(*) FROM silver_prospect_stats WHERE TS_PCT < 0"
                " OR TS_PCT > 1.5").fetchone()[0]
            if n:
                problems.append(
                    f"silver_prospect_stats: {n} rows with TS_PCT outside"
                    f" [0, 1.5]")
        if "_season" in cols:
            bad = con.execute(
                "SELECT COUNT(*) FROM silver_prospect_stats WHERE _season"
                " IS NOT NULL AND (length(CAST(_season AS VARCHAR)) != 4 OR"
                " TRY_CAST(_season AS INTEGER) IS NULL OR"
                " CAST(_season AS INTEGER) < 1996 OR"
                " CAST(_season AS INTEGER) > 2035)").fetchone()[0]
            if bad:
                problems.append(
                    f"silver_prospect_stats: {bad} rows with implausible"
                    f" _season year bounds")
        if {"PLAYER_NAME", "_season", "TEAM"} <= cols:
            n = con.execute(
                "SELECT COUNT(*) - COUNT(DISTINCT PLAYER_NAME || '|' ||"
                " _season || '|' || TEAM) FROM silver_prospect_stats").fetchone()[0]
            if n:
                problems.append(
                    f"silver_prospect_stats: {n} duplicate"
                    f" (PLAYER_NAME, _season, TEAM) rows — mid-season transfers"
                    f" across distinct teams are legitimate and excluded")
    return problems



def check_grain_rollover_invariants(con, completed: str = "") -> list[str]:
    problems: list[str] = []
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if "silver_player_gamelogs" in present:
        gcols = {r[0] for r in con.execute('DESCRIBE "silver_player_gamelogs"').fetchall()}
        if "Player_ID" in gcols and "GAME_DATE" in gcols and "_season" in gcols:
            for (season,) in con.execute(
                    "SELECT DISTINCT _season FROM silver_player_gamelogs").fetchall():
                dupes = con.execute(
                    'SELECT COUNT(*) - COUNT(DISTINCT ("Player_ID", "GAME_DATE")) '
                    "FROM silver_player_gamelogs WHERE _season = ?",
                    [season]).fetchone()[0]
                if dupes:
                    problems.append(
                        f"silver_player_gamelogs: {dupes} duplicate "
                        f"(Player_ID, GAME_DATE) rows in {season} — cross-source "
                        "double-count (consumers aggregating without a _source "
                        "filter double the season)")
        if "Game_ID" in gcols:
            bad_ids = con.execute(
                "SELECT COUNT(*) FROM silver_player_gamelogs "
                "WHERE \"Game_ID\" NOT LIKE '00%'").fetchone()[0]
            if bad_ids:
                problems.append(
                    f"silver_player_gamelogs: {bad_ids} rows with non-canonical "
                    "Game_ID (not '00'-prefixed nba_api format) — multi-source "
                    "vocabulary contamination; the normalize_gamelog_game_ids "
                    "migration must run before validation")
    if "silver_hist_hustle" in present:
        cols = {r[0] for r in con.execute('DESCRIBE "silver_hist_hustle"').fetchall()}
        if "per_mode" in cols:
            bad = con.execute(
                "SELECT COUNT(*) FROM silver_hist_hustle WHERE per_mode != 'pergame'"
            ).fetchone()[0]
            if bad:
                problems.append(
                    f"silver_hist_hustle: {bad} rows with per_mode != 'pergame' "
                    "— grain contamination (totals parquet mixed into the "
                    "canonical pergame table)")
    if "silver_rapm_prior" in present and \
            "_season" in {r[0] for r in con.execute('DESCRIBE "silver_rapm_prior"').fetchall()}:
        thin = con.execute(
            "SELECT _season, COUNT(*) n FROM silver_rapm_prior "
            "GROUP BY 1 HAVING n < 100"
        ).fetchall()
        for season, n in thin:
            problems.append(
                f"silver_rapm_prior: only {n} rows for {season} "
                "(ridge minimum is 100) — partial seed")
        if completed:
            row = con.execute(
                "SELECT MAX(_season) FROM silver_rapm_prior").fetchone()
            if row and row[0] and str(row[0]) < completed:
                problems.append(
                    f"silver_rapm_prior: coverage ends {row[0]}, completed "
                    f"season is {completed} — rollover-stale priors")
    if "silver_hist_pbp" in present and \
            "_season" in {r[0] for r in con.execute('DESCRIBE "silver_hist_pbp"').fetchall()}:
        thin = con.execute(
            "SELECT _season, COUNT(*) n FROM silver_hist_pbp "
            "GROUP BY 1 HAVING n < 400000"
        ).fetchall()
        for season, n in thin:
            problems.append(
                f"silver_hist_pbp: only {n} rows for {season} "
                "(full seasons carry 600k+) — partial season ingest")
        if "game_id" in {r[0] for r in con.execute('DESCRIBE "silver_hist_pbp"').fetchall()}:
            implied = (
                "('20' || SUBSTRING(game_id, 4, 2) || '-' || "
                "LPAD(CAST((CAST(SUBSTRING(game_id, 4, 2) AS INTEGER) + 1) % 100 "
                "AS VARCHAR), 2, '0'))"
            )
            mistagged = con.execute(
                f'SELECT COUNT(*) FROM "silver_hist_pbp" '
                "WHERE game_id IS NOT NULL "
                "AND LENGTH(CAST(game_id AS VARCHAR)) >= 5 "
                "AND SUBSTRING(game_id, 1, 3) IN ('001','002','003','004','005','006') "
                f"AND _season != {implied}"
            ).fetchone()[0]
            if "season" in {r[0] for r in con.execute('DESCRIBE "silver_hist_pbp"').fetchall()}:
                end_year = ("(2001 + CAST(SUBSTRING(game_id, 4, 2) AS INTEGER))")
                stale_season = con.execute(
                    f'SELECT COUNT(*) FROM "silver_hist_pbp" '
                    "WHERE game_id IS NOT NULL "
                    "AND LENGTH(CAST(game_id AS VARCHAR)) >= 5 "
                    "AND SUBSTRING(game_id, 1, 3) IN ('001','002','003','004','005','006') "
                    "AND season IS NOT NULL "
                    f"AND season != {end_year}"
                ).fetchone()[0]
                if stale_season:
                    problems.append(
                        f"silver_hist_pbp: {stale_season} rows where integer season "
                        "disagrees with the end-year encoded in game_id — "
                        "retag migration must realign the season column")

            if mistagged:
                problems.append(
                    f"silver_hist_pbp: {mistagged} rows whose _season "
                    "disagrees with the season encoded in game_id — "
                    "off-by-one seeder mistag regression; the retag migration "
                    "must run before validation")
    if "silver_playtypes" in present and completed and \
            "_season" in {r[0] for r in con.execute('DESCRIBE "silver_playtypes"').fetchall()}:
        row = con.execute(
            "SELECT MAX(_season) FROM silver_playtypes").fetchone()
        if row and row[0] and str(row[0]) < completed:
            problems.append(
                f"silver_playtypes: coverage ends {row[0]}, completed "
                f"season is {completed} — rollover-stale playtypes")
        cols = {r[0] for r in con.execute('DESCRIBE "silver_playtypes"').fetchall()}
        kind_col = next(
                (c for c in cols
                 if c.lower() in ("subject_kind", "kind", "type_grouping")),
                None)
        if kind_col:
            distinct = con.execute(
                f'SELECT COUNT(DISTINCT "{kind_col}") FROM silver_playtypes'
            ).fetchone()[0]
            if distinct < 2:
                problems.append(
                    f"silver_playtypes: only {distinct} distinct {kind_col} "
                    "values — player/team coverage incomplete")
    if "silver_schedule" in present and \
            "team_abbreviation" in {r[0] for r in con.execute('DESCRIBE "silver_schedule"').fetchall()}:
        from shared.tools._core import current_season
        in_flight = current_season() or ""
        rows = con.execute(
            "SELECT _season, COUNT(DISTINCT team_abbreviation) FROM "
            "silver_schedule GROUP BY 1 ORDER BY 1").fetchall()
        for season, teams in rows:
            if season == in_flight:
                continue
            if teams != 30:
                problems.append(
                    f"silver_schedule: only {teams}/30 distinct teams for "
                    f"{season} — silent per-team seed drop (ESPN tricode "
                    "aliases diverge from NBA abbreviations for exactly "
                    "GS/NO/NY/SA/UTAH/WSH; check the alias map)")
        stale = con.execute(
            "SELECT team_abbreviation, COUNT(*) FROM silver_schedule "
            "WHERE team_abbreviation IN ('GS','NO','NY','SA','UTAH','WSH') "
            "GROUP BY 1 ORDER BY 2 DESC LIMIT 5").fetchall()
        for abbr, n in stale:
            problems.append(
                f"silver_schedule: {n} rows tagged '{abbr}' — stale ESPN-vocab "
                "abbreviation leaking into the canonical nba_api vocabulary; "
                "delete the stale-entity rows and reseed the affected teams")
    return problems


def check_boxscore_coverage_invariants(con) -> list[str]:
    problems: list[str] = []
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if "silver_boxscores" not in present or "silver_hist_shots" not in present:
        return problems
    box_cols = {r[0] for r in con.execute('DESCRIBE "silver_boxscores"').fetchall()}
    shot_cols = {r[0] for r in con.execute('DESCRIBE "silver_hist_shots"').fetchall()}
    if "GAME_ID" not in box_cols or "game_id" not in shot_cols:
        return problems
    rows = con.execute(
        "SELECT b._season, b.games, s.games FROM "
        "(SELECT _season, COUNT(DISTINCT GAME_ID) games FROM silver_boxscores "
        "GROUP BY 1) b JOIN "
        "(SELECT _season, COUNT(DISTINCT game_id) games FROM silver_hist_shots "
        "GROUP BY 1) s ON b._season = s._season").fetchall()
    from shared.tools._core import current_season
    in_flight = current_season() or ""
    for season, box_games, shot_games in rows:
        if season == in_flight:
            continue
        if not shot_games:
            continue
        ratio = box_games / shot_games
        if ratio < 0.9:
            problems.append(
                f"silver_boxscores: only {box_games}/{shot_games} games "
                f"for {season} ({ratio:.0%} of shot-coverage) — "
                "season-rollover backfill gap; run backfill.py for the "
                "missing tail before publish")
    return problems


SHOT_GEOMETRY_SCHEMAS = {
    "silver_hist_shots": ("x_legacy", "y_legacy", "shot_distance", "shot_zone_basic"),
    "silver_shots": ("LOC_X", "LOC_Y", "SHOT_DISTANCE", "SHOT_ZONE_BASIC"),
}


def check_shot_geometry_invariants(con) -> list[str]:
    problems: list[str] = []
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    for table, (xcol, ycol, dcol, zcol) in SHOT_GEOMETRY_SCHEMAS.items():
        if table not in present:
            continue
        cols = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
        if not {xcol, ycol, dcol} <= cols:
            continue
        suspicious = con.execute(
            f'SELECT COUNT(*) FROM "{table}" '
            f'WHERE "{dcol}" = 0 '
            f'AND sqrt("{xcol}" * "{xcol}" + "{ycol}" * "{ycol}") / 10.0 >= 5'
        ).fetchone()[0]
        if suspicious:
            problems.append(
                f"{table}: {suspicious} rows with {dcol} = 0 "
                "at 5+ derived feet — zero-distance corruption (upstream "
                "sportsdataverse artifact); patch via hist_shot_geometry")
        if zcol in cols:
            null_zones = con.execute(
                f'SELECT COUNT(*) FROM "{table}" '
                f'WHERE "{zcol}" IS NULL').fetchone()[0]
            if null_zones:
                problems.append(
                    f"{table}: {null_zones} rows with NULL "
                    f"{zcol} — zone derivation must cover every row")
            known = ("Above the Break 3", "Backcourt", "In The Paint (Non-RA)",
                     "Left Corner 3", "Mid-Range", "Restricted Area", "Right Corner 3")
            ph = ",".join("?" * len(known))
            unknown = con.execute(
                f'SELECT "{zcol}", COUNT(*) FROM "{table}" '
                f'WHERE "{zcol}" IS NOT NULL AND "{zcol}" NOT IN ({ph}) '
                f'GROUP BY 1 ORDER BY 2 DESC LIMIT 5', list(known)).fetchall()
            for label, n in unknown:
                problems.append(
                    f"{table}: {n} rows with unrecognized {zcol} "
                    f"'{label}' — upstream taxonomy drift; update the known-zone "
                    "set and downstream zone mapping deliberately")
    return problems


def check_shot_combine_contract_invariants(con) -> list[str]:
    problems: list[str] = []
    present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}

    if "silver_hist_shots" in present:
        cols = {r[0] for r in con.execute('DESCRIBE "silver_hist_shots"').fetchall()}
        if "team_id" in cols:
            bad = sorted({int(r[0]) for r in con.execute(
                "SELECT DISTINCT team_id FROM silver_hist_shots"
                " WHERE team_id IS NOT NULL").fetchall()
                if int(r[0]) not in TEAM_IDS_30})
            if bad:
                problems.append(
                    f"silver_hist_shots: team_id values outside the 30"
                    f" franchise ids: {bad[:6]}")
        if "shot_value" in cols:
            bad = sorted({str(r[0]) for r in con.execute(
                "SELECT DISTINCT shot_value FROM silver_hist_shots"
                " WHERE shot_value IS NOT NULL").fetchall()
                if str(r[0]) not in ("2", "3")})
            if bad:
                problems.append(
                    f"silver_hist_shots: shot_value outside {{2, 3}}: {bad[:6]}")
        if "shot_result" in cols:
            bad = sorted({str(r[0]) for r in con.execute(
                "SELECT DISTINCT shot_result FROM silver_hist_shots"
                " WHERE shot_result IS NOT NULL").fetchall()
                if str(r[0]) not in ("Made", "Missed")})
            if bad:
                problems.append(
                    f"silver_hist_shots: shot_result outside"
                    f" {{Made, Missed}}: {bad[:6]}")
        if "shot_distance" in cols:
            n = con.execute(
                "SELECT COUNT(*) FROM silver_hist_shots WHERE shot_distance < 0"
                ).fetchone()[0]
            if n:
                problems.append(
                    f"silver_hist_shots: {n} rows with negative shot_distance")
        if "period" in cols:
            n = con.execute(
                "SELECT COUNT(*) FROM silver_hist_shots WHERE period < 1 OR"
                " period > 10").fetchone()[0]
            if n:
                problems.append(
                    f"silver_hist_shots: {n} rows with period outside [1, 10]"
                    f" (overtime periods up to 6OT are legitimate)")
        key_cols = ["game_id", "period", "clock", "person_id", "description"]
        extra = [c for c in ("season_type_id", "_season") if c in cols]
        if all(c in cols for c in key_cols):
            expr = " || '|' || ".join(
                f"COALESCE(CAST({c} AS VARCHAR), '')" for c in key_cols + extra)
            n = con.execute(
                f"SELECT COUNT(*) - COUNT(DISTINCT {expr}) FROM silver_hist_shots"
                ).fetchone()[0]
            if n > SHOTS_DUPE_LEGACY_CEILING:
                problems.append(
                    f"silver_hist_shots: {n} duplicate shot rows on"
                    f" (game_id, period, clock, person_id, description) exceeds"
                    f" legacy ceiling {SHOTS_DUPE_LEGACY_CEILING} —"
                    f" double-seeded play-by-play events")

    if "silver_combine" in present:
        cols = {r[0] for r in con.execute('DESCRIBE "silver_combine"').fetchall()}
        pairs = sorted({c[:-len("_MADE")] for c in cols if c.endswith("_MADE")
                        and c[:-len("_MADE")] + "_ATTEMPT" in cols})
        for prefix in pairs:
            n = con.execute(
                f'SELECT COUNT(*) FROM silver_combine WHERE "{prefix}_MADE" >'
                f' "{prefix}_ATTEMPT"').fetchone()[0]
            if n:
                problems.append(
                    f"silver_combine: {n} rows with {prefix}_MADE exceeding"
                    f" {prefix}_ATTEMPT")
        measure_cols = [c for c in ("HEIGHT_WO_SHOES", "WEIGHT", "WINGSPAN",
                                    "STANDING_REACH", "HAND_LENGTH",
                                    "HAND_WIDTH") if c in cols]
        for c in measure_cols:
            n = con.execute(
                f'SELECT COUNT(*) FROM silver_combine WHERE'
                f' TRY_CAST("{c}" AS DOUBLE) IS NOT NULL AND'
                f' TRY_CAST("{c}" AS DOUBLE) <= 0').fetchone()[0]
            if n:
                problems.append(
                    f"silver_combine: {n} rows with non-positive {c}")
        pct_cols = sorted(c for c in cols if c.endswith("_PCT")
                          and not c.startswith("BODY_FAT"))
        if pct_cols:
            nullish = []
            for c in pct_cols:
                n = con.execute(
                    f'SELECT COUNT("{c}") FROM silver_combine').fetchone()[0]
                if n == 0:
                    nullish.append(c)
            if len(nullish) == len(pct_cols) and pct_cols:
                problems.append(
                    f"silver_combine: every shooting-drill percentage column"
                    f" entirely NULL — derived percentages never seeded")

    if "silver_hist_draft" in present:
        cols = {r[0] for r in con.execute('DESCRIBE "silver_hist_draft"').fetchall()}
        if "ROUND_NUMBER" in cols:
            n = con.execute(
                "SELECT COUNT(*) FROM silver_hist_draft WHERE ROUND_NUMBER"
                " IS NOT NULL AND ROUND_NUMBER NOT IN (1, 2)").fetchone()[0]
            if n:
                problems.append(
                    f"silver_hist_draft: {n} rows with ROUND_NUMBER outside"
                    f" {{1, 2}}")
        if "OVERALL_PICK" in cols:
            n = con.execute(
                "SELECT COUNT(*) FROM silver_hist_draft WHERE"
                " TRY_CAST(OVERALL_PICK AS INTEGER) IS NOT NULL AND"
                " (TRY_CAST(OVERALL_PICK AS INTEGER) < 1 OR"
                " TRY_CAST(OVERALL_PICK AS INTEGER) > 60)").fetchone()[0]
            if n:
                problems.append(
                    f"silver_hist_draft: {n} rows with OVERALL_PICK outside"
                    f" [1, 60]")
            n = con.execute(
                "SELECT COUNT(*) - COUNT(DISTINCT DRAFT_YEAR || '|' ||"
                " CAST(OVERALL_PICK AS VARCHAR)) FROM silver_hist_draft"
                " WHERE OVERALL_PICK IS NOT NULL AND"
                " CAST(OVERALL_PICK AS VARCHAR) <> ''").fetchone()[0]
            if n:
                problems.append(
                    f"silver_hist_draft: {n} duplicate"
                    f" (DRAFT_YEAR, OVERALL_PICK) rows")
        if "TEAM_ID" in cols:
            bad = sorted({int(r[0]) for r in con.execute(
                "SELECT DISTINCT TRY_CAST(TEAM_ID AS INTEGER) FROM"
                " silver_hist_draft WHERE TRY_CAST(TEAM_ID AS INTEGER)"
                " IS NOT NULL").fetchall()
                if int(r[0]) not in TEAM_IDS_30})
            if bad:
                problems.append(
                    f"silver_hist_draft: TEAM_ID values outside the 30"
                    f" franchise ids: {bad[:6]}")

    if "silver_contracts" in present:
        cols = {r[0] for r in con.execute('DESCRIBE "silver_contracts"').fetchall()}
        if {"PLAYER_NAME", "TEAM", "SEASON_YEAR", "SALARY"} <= cols:
            expr = ("COALESCE(CAST(PLAYER_NAME AS VARCHAR), '') || '|' ||"
                    " COALESCE(CAST(TEAM AS VARCHAR), '') || '|' ||"
                    " COALESCE(CAST(SEASON_YEAR AS VARCHAR), '') || '|' ||"
                    " COALESCE(CAST(SALARY AS VARCHAR), '') || '|' ||"
                    " COALESCE(CAST(CONTRACT_SOURCE AS VARCHAR), '')")
            n = con.execute(
                f"SELECT COUNT(*) - COUNT(DISTINCT {expr}) FROM silver_contracts"
                ).fetchone()[0]
            if n:
                problems.append(
                    f"silver_contracts: {n} exact-duplicate rows on"
                    f" (PLAYER_NAME, TEAM, SEASON_YEAR, SALARY,"
                    f" CONTRACT_SOURCE) — double-seeded contract rows")

    if "silver_transactions" in present:
        cols = {r[0] for r in con.execute('DESCRIBE "silver_transactions"').fetchall()}
        if "team" in cols:
            bad = sorted({str(r[0]) for r in con.execute(
                "SELECT DISTINCT team FROM silver_transactions WHERE team"
                " IS NOT NULL AND length(CAST(team AS VARCHAR)) = 3").fetchall()
                if str(r[0]) not in TEAM_TRICODES_30})
            if bad:
                problems.append(
                    f"silver_transactions: team values outside the canonical"
                    f" 30-team tricodes: {bad[:6]}")
    return problems



def check_invariants(warehouse: Path,
                     declared: list[str] | None = None) -> list[str]:
    import duckdb
    if declared is None:
        declared = declared_tables()
    con = duckdb.connect(str(warehouse), read_only=True)
    try:
        present = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        problems: list[str] = []
        for table in declared:
            if table not in present:
                problems.append(
                    f"{table}: declared table missing from warehouse")
            elif con.execute(
                    f'SELECT COUNT(*) FROM "{table}"').fetchone()[0] == 0:
                problems.append(
                    f"{table}: declared table present but empty")
        table_cols = {
            t: {r[0] for r in con.execute(f'DESCRIBE "{t}"').fetchall()}
            for t in present
        }

        from shared.player_key_joins import check_join_coverage
        problems.extend(check_join_coverage(con))

        def cols_of(table: str) -> set[str]:
            return table_cols.get(table, set())

        for table, team_col in (("silver_player_season", "TEAM"),
                                ("silver_hist_player_seasons", "team_abbreviation")):
            if table not in present or team_col not in cols_of(table):
                continue
            tot = con.execute(
                f"SELECT COUNT(*) FROM \"{table}\" WHERE CAST(\"{team_col}\" AS VARCHAR) = 'TOT'"
            ).fetchone()[0]
            if tot:
                problems.append(
                    f"{table}: {tot} TOT rows — aggregate rows must be attributed "
                    "to the final team, not passed through as TOT, or "
                    "team-filtered queries double-count traded players")

        for table in sorted(present):
            if not (table.startswith("silver_") or table.startswith("gold_")):
                continue
            for provenance_col in ("_season", "_source"):
                if provenance_col not in cols_of(table):
                    continue
                nulls = con.execute(
                    f'SELECT COUNT(*) FROM "{table}" WHERE "{provenance_col}" IS NULL'
                ).fetchone()[0]
                if nulls:
                    problems.append(
                        f"{table}: {nulls} rows with NULL {provenance_col} — "
                        "provenance columns are written non-null by save_frame, "
                        "so nulls mean an off-path write")
            if "PLAYER_KEY" in cols_of(table):
                id_col = next(
                    (c for c in ("PLAYER_ID", "Player_ID", "person_id",
                                 "PERSON_ID", "player_id") if c in cols_of(table)),
                    None)
                if id_col:
                    unkeyed = con.execute(
                        f'SELECT COUNT(*) FROM "{table}" '
                        f'WHERE "PLAYER_KEY" IS NULL AND "{id_col}" IS NOT NULL'
                    ).fetchone()[0]
                    if unkeyed:
                        problems.append(
                            f"{table}: {unkeyed} rows with NULL PLAYER_KEY but "
                            f"non-null {id_col} — write-boundary materialization "
                            "gap (baseline rows never backfilled); run the "
                            "player-key backfill migration before publish")

        for table, game_col in sorted(DENSITY_TABLES.items()):
            if table not in present or "_season" not in cols_of(table):
                continue
            rows = con.execute(
                f'SELECT _season, COUNT(*) * 1.0 / COUNT(DISTINCT "{game_col}"), '
                f'COUNT(DISTINCT "{game_col}") FROM "{table}" GROUP BY _season'
            ).fetchall()
            ref = max((r[1] for r in rows if r[2] >= 200), default=0.0)
            if not ref:
                continue
            for season, density, games in rows:
                if games >= DENSITY_MIN_GAMES and density < DENSITY_MIN_RATIO * ref:
                    problems.append(
                        f"{table}: season {season} density {density:.1f} rows/game "
                        f"is a thin slice of the {ref:.1f} reference — partial seeding")

        for table, cols in sorted(REQUIRED_COLUMNS.items()):
            if table not in present:
                continue
            have = {r[0] for r in con.execute(f'DESCRIBE "{table}"').fetchall()}
            missing = [c for c in cols if c not in have]
            if missing:
                problems.append(
                    f"{table}: required columns missing: {', '.join(missing)}")

                continue
            floor = REQUIRED_COLUMNS_SEASON_FLOOR.get(table)
            scoped = floor is not None and "_season" in have
            for c in cols:
                if scoped:
                    n = con.execute(
                        f'SELECT COUNT(*) FROM "{table}" WHERE "{c}" IS NULL'
                        " AND _season >= ?",
                        [floor],
                    ).fetchone()[0]
                else:
                    n = con.execute(
                        f'SELECT COUNT(*) FROM "{table}" WHERE "{c}" IS NULL'
                    ).fetchone()[0]
                if n:
                    scope = f" in seasons >= {floor}" if scoped else ""
                    problems.append(f"{table}: {n} rows with NULL {c}{scope}")

        for table, (team_col, bound) in sorted(GP_BOUNDS.items()):
            if table not in present or "_season" not in cols_of(table):
                continue
            rows = con.execute(
                f'SELECT _season, "{team_col}", COUNT(*) c FROM "{table}" '
                f"GROUP BY _season, \"{team_col}\" HAVING c > {bound} "
                f"ORDER BY c DESC LIMIT 5"
            ).fetchall()
            for season, team, c in rows:
                problems.append(
                    f"{table}: {team} has {c} rows in {season} — over the "
                    f"{bound}-game bound, count inflation")

        for table in sorted(SEASON_FORMAT_TABLES):
            if table not in present or "_season" not in cols_of(table):
                continue
            bad = con.execute(
                f'SELECT COUNT(DISTINCT _season) FROM "{table}" '
                "WHERE _season !~ '^[0-9]{4}-[0-9]{2}$'").fetchone()[0]
            if bad:
                problems.append(
                    f"{table}: {bad} season labels outside the YYYY-YY format")

        breadth = 0
        for probe in ("silver_hist_gamelogs", "silver_hist_player_seasons"):
            if probe in present and "_season" in cols_of(probe):
                n = con.execute(
                    f'SELECT COUNT(DISTINCT _season) FROM "{probe}"').fetchone()[0]
                breadth = max(breadth, n)
        broad = breadth >= 5

        for table in sorted(SEASON_SPAN_EXPECTATIONS):
            if table not in present or "_season" not in cols_of(table):
                continue
            seasons = sorted({
                r[0] for r in con.execute(
                    f'SELECT DISTINCT _season FROM "{table}"').fetchall()
                if r[0] and len(str(r[0])) == 7 and str(r[0])[4] == '-'
            })
            if not seasons:
                continue
            expected_start, expected_end = SEASON_SPAN_EXPECTATIONS[table]
            for earlier, later in zip(seasons, seasons[1:]):
                if int(later[:4]) - int(earlier[:4]) > 1:
                    missing = []
                    year = int(earlier[:4]) + 1
                    while year < int(later[:4]):
                        missing.append(f"{year}-{str(year + 1)[2:]}")
                        year += 1
                    problems.append(
                        f"{table}: season gap {earlier} -> {later}, "
                        f"missing {', '.join(missing)} inside the span")
            if not broad:
                continue
            if seasons[0] > expected_start:
                problems.append(
                    f"{table}: span starts at {seasons[0]}, expected coverage "
                    f"back to {expected_start} — historical seasons dropped")
            if seasons[-1] < expected_end:
                problems.append(
                    f"{table}: span ends at {seasons[-1]}, expected coverage "
                    f"through {expected_end} — recent seasons missing or dropped")

        for table, (pattern, kind) in sorted(SEASON_FORMAT_EXEMPTIONS.items()):
            if table not in present or "_season" not in cols_of(table):
                continue
            bad = con.execute(
                f'SELECT COUNT(DISTINCT _season) FROM "{table}" '
                f"WHERE _season !~ '{pattern}'").fetchone()[0]
            if bad:
                problems.append(
                    f"{table}: {bad} _season labels outside the documented "
                    f"{kind} format {pattern}")

        bs_cols = cols_of("silver_boxscores")
        tg_cols = cols_of("silver_team_games")
        if {"GAME_ID", "TEAM_ID", "points"} <= bs_cols and {"Game_ID", "Team_ID", "PTS"} <= tg_cols:
            mismatches = con.execute(
                "SELECT COUNT(*) FROM ("
                "SELECT bs.GAME_ID, bs.TEAM_ID, SUM(bs.points) ppts, MAX(tg.PTS) tpts "
                'FROM silver_boxscores bs JOIN silver_team_games tg '
                'ON tg."Game_ID" = bs.GAME_ID AND tg."Team_ID" = bs.TEAM_ID '
                "GROUP BY bs.GAME_ID, bs.TEAM_ID) z WHERE ppts != tpts").fetchone()[0]
            if mismatches:
                problems.append(
                    f"silver_boxscores: {mismatches} team-games where summed player "
                    "points diverge from silver_team_games PTS — scoring answers corrupt")

        hist_lu_cols = cols_of("silver_hist_lineups")
        if {"season", "season_type", "measure_type", "per_mode", "group_id", "team_id"} <= hist_lu_cols:
            dupes = con.execute(
                "SELECT COUNT(*) FROM ("
                "SELECT season, season_type, measure_type, per_mode, group_id, team_id, COUNT(*) c "
                "FROM silver_hist_lineups GROUP BY 1, 2, 3, 4, 5, 6 HAVING c > 1) q").fetchone()[0]
            if dupes:
                problems.append(
                    f"silver_hist_lineups: {dupes} lineup keys with multiple rows in the "
                    "same season/season_type/measure/per_mode — minutes and ratings "
                    "multiply under any aggregation")

        lineup_cols = cols_of("silver_lineups")
        if {"TEAM_ID", "GP", "W", "L", "MIN"} <= lineup_cols and "_season" in lineup_cols:
            wl = con.execute(
                'SELECT COUNT(*) FROM silver_lineups WHERE "W" + "L" != "GP"').fetchone()[0]
            if wl:
                problems.append(
                    f"silver_lineups: {wl} rows where W+L != GP — lineup "
                    "win-loss bookkeeping corrupt")
            neg = con.execute(
                'SELECT COUNT(*) FROM silver_lineups WHERE "MIN" < 0 OR "GP" < 0').fetchone()[0]
            if neg:
                problems.append(
                    f"silver_lineups: {neg} rows with negative minutes or games")
            tg_cols2 = cols_of("silver_team_games")
            if {"Team_ID", "MIN"} <= tg_cols2 and "_season" in tg_cols2:
                over = con.execute(
                    "SELECT COUNT(*) FROM ("
                    'SELECT z.team, z.season FROM ('
                    'SELECT "TEAM_ID" team, _season season, SUM("MIN") m '
                    "FROM silver_lineups GROUP BY 1, 2) z "
                    'JOIN (SELECT "Team_ID" team, _season season, SUM("MIN") tmin '
                    "FROM silver_team_games GROUP BY 1, 2) t "
                    "ON t.team = z.team AND t.season = z.season "
                    "WHERE z.m > t.tmin * 1.001) q").fetchone()[0]
                if over:
                    problems.append(
                        f"silver_lineups: {over} team-seasons where summed lineup "
                        "minutes exceed silver_team_games minutes — double-counted lineups")
                ghost = con.execute(
                    "SELECT COUNT(*) FROM ("
                    'SELECT z.team, z.season, z.m / t.tmin ratio FROM ('
                    'SELECT "TEAM_ID" team, _season season, SUM("MIN") m '
                    "FROM silver_lineups GROUP BY 1, 2) z "
                    'JOIN (SELECT "Team_ID" team, _season season, SUM("MIN") tmin '
                    "FROM silver_team_games GROUP BY 1, 2) t "
                    "ON t.team = z.team AND t.season = z.season "
                    "WHERE t.tmin > 1000 AND z.m < t.tmin * 0.02) q").fetchone()[0]
                if ghost:
                    problems.append(
                        f"silver_lineups: {ghost} team-seasons where summed lineup "
                        "minutes cover under 2% of team minutes — lineups missing or lost")
                recon = con.execute(
                    "WITH z AS ("
                    'SELECT "TEAM_ID" team, _season season, SUM("MIN") m '
                    "FROM silver_lineups GROUP BY 1, 2), "
                    "t AS ("
                    'SELECT "Team_ID" team, _season season, SUM("MIN") tmin '
                    "FROM silver_team_games GROUP BY 1, 2), "
                    "r AS ("
                    "SELECT z.season, z.team, z.m / t.tmin ratio "
                    "FROM z JOIN t ON t.team = z.team AND t.season = z.season "
                    "WHERE t.tmin > 1000) "
                    "SELECT season, AVG(ratio), MIN(ratio), MAX(ratio), COUNT(*) "
                    "FROM r GROUP BY 1 ORDER BY 1").fetchall()
                if recon:
                    max_season = max(r[0] for r in recon)
                    bad = [r for r in recon
                           if r[0] != max_season
                           and r[4] >= 20
                           and not 0.19 <= r[1] <= 0.21]
                    for season, avg_r, min_r, max_r, nt in bad:
                        problems.append(
                            f"silver_lineups: season {season} lineup minutes reconcile "
                            f"to team minutes at {avg_r:.3f} avg (min {min_r:.3f}, "
                            f"max {max_r:.3f}) across {nt} teams — expected 0.200 "
                            "(lineup time vs player minutes); wrong minute units "
                            "or row inflation in the seeding path")
                dup = 0
                if "GROUP_ID" in cols_of("silver_lineups"):
                    dup = con.execute(
                        'SELECT COUNT(*) FROM ('
                        'SELECT "TEAM_ID", "GROUP_ID", _season, COUNT(*) c '
                        "FROM silver_lineups GROUP BY 1, 2, 3 HAVING c > 1) q"
                    ).fetchone()[0]
                if dup:
                    worst = con.execute(
                        'SELECT "TEAM_ID", "GROUP_ID", _season, COUNT(*) c '
                        "FROM silver_lineups GROUP BY 1, 2, 3 HAVING c > 1 "
                        "ORDER BY c DESC LIMIT 3"
                    ).fetchall()
                    detail = "; ".join(
                        f"team {t} group {g} {s} x{c}" for t, g, s, c in worst)
                    problems.append(
                        f"silver_lineups: {dup} duplicated lineup keys "
                        "(TEAM_ID, GROUP_ID, _season) — measure-type "
                        f"duplication or count inflation; worst: {detail}")

        stints_cols = cols_of("silver_stints")
        if {"game_id", "home_team_id", "away_team_id", "poss_home", "poss_away"} <= stints_cols:
            out_of_range = con.execute(
                "SELECT COUNT(*) FROM ("
                "SELECT game_id, home_team_id tid, SUM(poss_home) p "
                "FROM silver_stints GROUP BY game_id, home_team_id "
                "UNION ALL "
                "SELECT game_id, away_team_id, SUM(poss_away) "
                "FROM silver_stints GROUP BY game_id, away_team_id"
                f") z WHERE p < {POSS_SUM_MIN} OR p > {POSS_SUM_MAX}").fetchone()[0]
            if out_of_range:
                problems.append(
                    f"silver_stints: {out_of_range} team-games with possession sums "
                    f"outside [{POSS_SUM_MIN:.0f}, {POSS_SUM_MAX:.0f}] — count inflation or loss")
        if "duration_sec" in stints_cols:
            negative = con.execute(
                "SELECT COUNT(*) FROM silver_stints WHERE duration_sec < 0").fetchone()[0]
            if negative:
                problems.append(
                    f"silver_stints: {negative} rows with negative duration_sec")

        cap_cols = cols_of("silver_cap_history")
        if {"salary_cap", "luxury_tax", "apron_1", "apron_2"} <= cap_cols:
            disordered = con.execute(
                "SELECT COUNT(*) FROM silver_cap_history WHERE NOT ("
                "salary_cap < luxury_tax AND luxury_tax <= apron_1 AND apron_1 < apron_2)"
            ).fetchone()[0]
            if disordered:
                problems.append(
                    f"silver_cap_history: {disordered} seasons violate "
                    "cap < tax <= apron1 < apron2 ordering")

        contract_cols = cols_of("silver_contracts")
        if "SALARY" in contract_cols:
            negative = con.execute(
                "SELECT COUNT(*) FROM silver_contracts WHERE SALARY < 0").fetchone()[0]
            if negative:
                problems.append(
                    f"silver_contracts: {negative} rows with negative SALARY")

        if {"PLAYER_ID", "TEAM", "SALARY"} <= contract_cols and "_season" in contract_cols:
            dup_rows = con.execute(
                "SELECT COALESCE(CAST(PLAYER_ID AS VARCHAR), PLAYER_NAME) pid, "
                "TEAM, _season, SALARY, COUNT(*) c, "
                "STRING_AGG(DISTINCT PLAYER_NAME) AS name_list "
                "FROM silver_contracts GROUP BY 1, 2, 3, 4 HAVING c > 1 "
                "ORDER BY c DESC LIMIT 5").fetchall()
            for pid, team, season, salary, c, name_list in dup_rows:
                problems.append(
                    f"silver_contracts: player_id {pid} ({name_list}) on {team} in "
                    f"{season} carries {c} identical contract rows at "
                    f"${salary:,} — duplicated seeding, payroll double-counts")
            dead = con.execute(
                "SELECT PLAYER_ID, _season, STRING_AGG(DISTINCT TEAM) AS team_list, "
                "COUNT(DISTINCT TEAM) t FROM silver_contracts "
                "WHERE COALESCE(TERMINATED, FALSE) "
                "GROUP BY 1, 2 HAVING t > 1 LIMIT 5").fetchall()
            for pid, season, team_list, t in dead:
                problems.append(
                    f"silver_contracts: terminated player_id {pid} in {season} "
                    f"carries dead money on {t} teams ({team_list}) — dead money "
                    "must attribute to exactly one team")

        room_cols2 = cols_of("silver_cap_room")
        exception_cols = {"TEAM", "CAP_SEASON", "NTMLE_EST", "BAE_EST",
                          "ROOM_EST", "TMLE_EST", "PROJECTED_CAP"}
        if exception_cols <= room_cols2:
            for col, label in (("NTMLE_EST", "non-taxpayer MLE"),
                               ("BAE_EST", "bi-annual"),
                               ("ROOM_EST", "room exception"),
                               ("TMLE_EST", "taxpayer MLE")):
                bad = con.execute(
                    f'SELECT TEAM, CAP_SEASON, "{col}" FROM silver_cap_room '
                    f'WHERE "{col}" IS NULL OR "{col}" <= 0 LIMIT 5').fetchall()
                for team, cap_season, value in bad:
                    problems.append(
                        f"silver_cap_room: {team} {cap_season} {label} estimate "
                        f"{value} — exception figures must be positive")
                nonuniform = con.execute(
                    f'SELECT CAP_SEASON, COUNT(DISTINCT "{col}") v '
                    f"FROM silver_cap_room GROUP BY 1 HAVING v > 1").fetchall()
                for cap_season, v in nonuniform:
                    problems.append(
                        f"silver_cap_room: {cap_season} {label} carries {v} "
                        "distinct values across teams — one league-wide "
                        "exception amount per season")
            inconsistent_caps = con.execute(
                "SELECT CAP_SEASON, COUNT(DISTINCT PROJECTED_CAP) v "
                "FROM silver_cap_room GROUP BY 1 HAVING v > 1").fetchall()
            for cap_season, v in inconsistent_caps:
                problems.append(
                    f"silver_cap_room: {cap_season} PROJECTED_CAP carries {v} "
                    "distinct values across teams — one cap line per season")

        cp_cols = cols_of("silver_cap_players")
        if {"team", "player", "salary"} <= cp_cols and {"PLAYER_NAME", "TEAM", "SALARY"} <= contract_cols:
            offenders = con.execute(
                "WITH best AS ("
                "  SELECT cp.player, cp.team, cp.salary, cp._season, "
                "  MIN(ABS(cp.salary - ct.SALARY)) best_abs, "
                "  MIN(ABS(cp.salary - ct.SALARY) * 1.0 / ct.SALARY) best_rel, "
                "  MAX(ct.SALARY) ref_salary "
                "  FROM silver_cap_players cp "
                "  JOIN silver_contracts ct ON ct.PLAYER_NAME = cp.player "
                "  AND ct._season = cp._season "
                "  WHERE ct.SALARY > 0 AND NOT COALESCE(ct.TERMINATED, FALSE) "
                "  AND NOT COALESCE(ct.TWO_WAY, FALSE) "
                "  GROUP BY cp.player, cp.team, cp.salary, cp._season"
                ") "
                "SELECT player, team, salary, ref_salary, _season FROM best "
                "WHERE best_rel > 0.05 AND best_abs > 3000000 "
                "ORDER BY best_abs DESC LIMIT 20").fetchall()
            xs_exemptions = set()
            if {"player", "team", "season", "kind", "applied_status"} <= cols_of("silver_contract_overrides"):
                xs_exemptions = {
                    (r[0], r[1], r[2]) for r in con.execute(
                        "SELECT player, team, season FROM silver_contract_overrides "
                        "WHERE kind = 'exemption' AND applied_status = 'documented'"
                    ).fetchall()
            }
            minor = con.execute(
                "WITH best AS ("
                "  SELECT cp.player, cp.team, cp.salary, cp._season, "
                "  MIN(ABS(cp.salary - ct.SALARY)) best_abs, "
                "  MIN(ABS(cp.salary - ct.SALARY) * 1.0 / ct.SALARY) best_rel, "
                "  MAX(ct.SALARY) ref_salary "
                "  FROM silver_cap_players cp "
                "  JOIN silver_contracts ct ON ct.PLAYER_NAME = cp.player "
                "  AND ct._season = cp._season "
                "  WHERE ct.SALARY > 0 AND NOT COALESCE(ct.TERMINATED, FALSE) "
                "  AND NOT COALESCE(ct.TWO_WAY, FALSE) "
                "  GROUP BY cp.player, cp.team, cp.salary, cp._season"
                ") "
                "SELECT player, team, salary, ref_salary, _season FROM best "
                "WHERE best_rel > 0.05 AND NOT (best_rel > 0.05 AND best_abs > 3000000) "
                "ORDER BY best_abs DESC LIMIT 20").fetchall()
            minor = [m for m in minor
                     if (m[0], m[1], m[4]) not in xs_exemptions]
            for player, team, cap_salary, contract_salary, _season in minor[:5]:
                problems.append(
                    f"silver_cap_players: {player} ({team}) cap salary "
                    f"${cap_salary:,} vs silver_contracts ${contract_salary:,} "
                    "— minor cross-source payroll divergence (below "
                    "systemic scale; contract complexity or small source "
                    "disagreement)")
            offenders = [o for o in offenders
                         if (o[0], o[1], o[4]) not in xs_exemptions][:5]
            for player, team, cap_salary, contract_salary, _season in offenders:
                problems.append(
                    f"silver_cap_players: {player} ({team}) cap salary "
                    f"${cap_salary:,} disagrees with silver_contracts "
                    f"${contract_salary:,} beyond 5% — cross-source payroll "
                    "misalignment")

        if {"team", "player"} <= cp_cols and "silver_cap_players" in present:
            thin_teams = con.execute(
                "SELECT team, COUNT(*) c FROM silver_cap_players "
                "GROUP BY 1 HAVING c < 5 ORDER BY c LIMIT 5").fetchall()
            total_teams = con.execute(
                "SELECT COUNT(DISTINCT team) FROM silver_cap_players").fetchone()[0]
            if total_teams >= 25:
                for team, c in thin_teams:
                    problems.append(
                        f"silver_cap_players: {team} carries only {c} players — "
                        "seeder dropping rows (vendor upstream carries 6-13 per "
                        "team; below 5 is never upstream-legitimate)")
            nan_rows = con.execute(
                "SELECT COUNT(*) FROM silver_cap_players "
                "WHERE lower(trim(CAST(contract_type AS VARCHAR))) = 'nan' "
                "OR lower(trim(CAST(player AS VARCHAR))) IN ('nan', 'none', '')"
                ).fetchone()[0] if "contract_type" in cp_cols else 0
            if nan_rows:
                problems.append(
                    f"silver_cap_players: {nan_rows} rows carry literal 'nan'/"
                    "empty contract_type or player strings — unnormalized "
                    "upstream nulls flowing through the seeder")
            dupes = con.execute(
                "SELECT team, player, COUNT(*) c FROM silver_cap_players "
                "GROUP BY 1, 2 HAVING c > 1 LIMIT 5").fetchall()
            for team, player, c in dupes:
                problems.append(
                    f"silver_cap_players: {player} ({team}) duplicated {c}x — "
                    "active-row uniqueness violated")

        sal_cols = cols_of("silver_salaries")
        if {"TEAM", "PLAYER_NAME"} <= sal_cols and "silver_salaries" in present:
            sal_dupes = con.execute(
                "SELECT TEAM, PLAYER_NAME, COUNT(*) c FROM silver_salaries "
                "GROUP BY 1, 2 HAVING c > 1 LIMIT 5").fetchall()
            for team, player, c in sal_dupes:
                problems.append(
                    f"silver_salaries: {player} ({team}) duplicated {c}x — "
                    "one row per player-team contract expected")
            sal_thin = con.execute(
                "SELECT TEAM, COUNT(*) c FROM silver_salaries "
                "GROUP BY 1 HAVING c < 10 ORDER BY c LIMIT 5").fetchall()
            total_sal_teams = con.execute(
                "SELECT COUNT(DISTINCT TEAM) FROM silver_salaries").fetchone()[0]
            if total_sal_teams >= 25:
                for team, c in sal_thin:
                    problems.append(
                        f"silver_salaries: {team} carries only {c} rows — "
                        "roster coverage hole (13-19 rows per team expected "
                        "including dead money)")

        if {"SEASON_YEAR", "TEAM", "PLAYER_ID", "SALARY"} <= contract_cols and "CAP_HIT" not in contract_cols:
            problems.append(
                "silver_contracts: CAP_HIT column missing — the contracts_cap_hit "
                "seeder did not run; the payroll reconciliation gate cannot evaluate")
        ov_cols = cols_of("silver_contract_overrides")
        if {"player", "kind", "applied_status", "citation", "override_date"} <= ov_cols:
            stale = con.execute(
                "SELECT player, team, season, kind FROM silver_contract_overrides "
                "WHERE applied_status IN ('stale', 'absent') LIMIT 5").fetchall()
            for player, team, season, kind in stale:
                problems.append(
                    f"silver_contract_overrides: {player} ({team} {season}) "
                    f"{kind} is stale or the player is absent — upstream value "
                    "changed; review or retire the override")
            undocumented = con.execute(
                "SELECT player FROM silver_contract_overrides "
                "WHERE citation IS NULL OR citation = '' "
                "OR override_date IS NULL OR override_date = '' "
                "OR proof IS NULL OR proof = '' LIMIT 5").fetchall()
            for (player,) in undocumented:
                problems.append(
                    f"silver_contract_overrides: {player} lacks citation, proof "
                    "or date — overrides must be independently documented")
            exemptions = {
                (r[0], r[1], r[2]) for r in con.execute(
                    "SELECT player, team, season FROM silver_contract_overrides "
                    "WHERE kind = 'exemption' AND applied_status = 'documented'"
                ).fetchall()
            }
        else:
            exemptions = set()

        if {"CAP_HIT", "SEASON_YEAR", "TEAM", "PLAYER_ID"} <= contract_cols:
            current_year = con.execute(
                "SELECT MAX(SEASON_YEAR) FROM silver_contracts").fetchone()[0]
            if current_year is not None:
                payroll_rows = con.execute(
                    "SELECT TEAM, SUM(CAP_HIT) FROM silver_contracts "
                    "WHERE SEASON_YEAR = ? GROUP BY TEAM", [current_year]).fetchall()
                cap_row = con.execute(
                    "SELECT salary_cap FROM silver_cap_history WHERE season = ?",
                    [current_year]).fetchone() if "silver_cap_history" in present else None
                salary_cap = cap_row[0] if cap_row and cap_row[0] else 150_000_000.0
                lo = CONTRACT_PAYROLL_MIN_CAP_RATIO * salary_cap
                hi = CONTRACT_PAYROLL_MAX_CAP_RATIO * salary_cap
                for team, payroll in payroll_rows:
                    if payroll is None or payroll < lo or payroll > hi:
                        problems.append(
                            f"silver_contracts: {team} payroll "
                            f"{(payroll or 0) / 1e6:.1f}M outside the plausible band "
                            f"[{lo / 1e6:.0f}M, {hi / 1e6:.0f}M] for season year "
                            f"{current_year} — contract rows lost, duplicated or misvalued")
                room_cols = cols_of("silver_cap_room")
                if {"TEAM", "CAP_SEASON", "COMMITTED_SALARY"} <= room_cols:
                    cap_season = f"{current_year - 1}-{str(current_year)[2:]}"
                    room = {
                        r[0]: r[1] for r in con.execute(
                            "SELECT TEAM, COMMITTED_SALARY FROM silver_cap_room "
                            "WHERE CAP_SEASON = ?", [cap_season]).fetchall()
                        if r[1] is not None
                    }
                    for team, payroll in payroll_rows:
                        committed = room.get(team)
                        if committed and payroll is not None and committed > 0:
                            if abs(payroll - committed) / committed > CONTRACT_PAYROLL_ROOM_TOLERANCE:
                                problems.append(
                                    f"silver_contracts: {team} CAP_HIT payroll "
                                    f"{payroll / 1e6:.1f}M disagrees with cap_room "
                                    f"committed {committed / 1e6:.1f}M for {cap_season} — "
                                    "contract or summary table out of sync")

        if "Game_ID" in tg_cols:
            bad_ids = con.execute(
                'SELECT COUNT(DISTINCT "Game_ID") FROM silver_team_games '
                'WHERE length("Game_ID") != 10').fetchone()[0]
            if bad_ids:
                problems.append(
                    f"silver_team_games: {bad_ids} game ids outside the 10-character format")

        sal_cols = cols_of("silver_salaries")
        if {"ROW_KIND", "PLAYER_NAME", "TEAM"} <= sal_cols:
            multi_team = con.execute(
                "SELECT COUNT(*) FROM ("
                "SELECT PLAYER_NAME FROM silver_salaries "
                "WHERE LOWER(REPLACE(COALESCE(ROW_KIND, 'roster'), '-', '_')) = 'roster' "
                "AND PLAYER_NAME IS NOT NULL "
                "GROUP BY PLAYER_NAME HAVING COUNT(DISTINCT TEAM) > 1) z").fetchone()[0]
            if multi_team:
                problems.append(
                    f"silver_salaries: {multi_team} players carry active roster "
                    "rows on multiple teams — one player must map to exactly "
                    "one team (dead-money components may span teams)")

        draft_cols = cols_of("silver_hist_draft")
        if {"DRAFT_YEAR", "OVERALL_PICK"} <= draft_cols:
            dup_picks = con.execute(
                "SELECT COUNT(*) FROM ("
                "SELECT DRAFT_YEAR, OVERALL_PICK, COUNT(*) c FROM silver_hist_draft "
                "GROUP BY DRAFT_YEAR, OVERALL_PICK HAVING c > 1) z").fetchone()[0]
            if dup_picks:
                problems.append(
                    f"silver_hist_draft: {dup_picks} (year, overall pick) slots "
                    "carrying multiple players — draft duplication")
            gap_years = con.execute(
                "SELECT COUNT(*) FROM ("
                "SELECT DRAFT_YEAR FROM ("
                "SELECT DRAFT_YEAR, OVERALL_PICK, "
                "MAX(OVERALL_PICK) OVER (PARTITION BY DRAFT_YEAR) mx, "
                "ROW_NUMBER() OVER (PARTITION BY DRAFT_YEAR ORDER BY OVERALL_PICK) rn "
                "FROM silver_hist_draft) z WHERE OVERALL_PICK != rn "
                "GROUP BY DRAFT_YEAR) g").fetchone()[0]
            if gap_years:
                problems.append(
                    f"silver_hist_draft: {gap_years} draft years with non-contiguous "
                    "overall pick numbering — picks missing")

        cp_cols = cols_of("silver_cap_players")
        if {"_season", "team", "player"} <= cp_cols:
            latest_season = con.execute(
                "SELECT MAX(_season) FROM silver_cap_players").fetchone()[0]
            if latest_season:
                multi = con.execute(
                    "SELECT COUNT(*) FROM ("
                    "SELECT player FROM silver_cap_players WHERE _season = ? "
                    "GROUP BY player HAVING COUNT(DISTINCT team) > 1) z",
                    [latest_season]).fetchone()[0]
                if multi:
                    problems.append(
                        f"silver_cap_players: {multi} players on multiple teams in "
                        f"{latest_season} — one roster player must map to one team")
                n_teams = con.execute(
                    "SELECT COUNT(DISTINCT team) FROM silver_cap_players "
                    "WHERE _season = ?", [latest_season]).fetchone()[0]
                if n_teams != 30:
                    problems.append(
                        f"silver_cap_players: {n_teams} teams present in {latest_season} "
                        "instead of 30 — roster rows lost or duplicated")

        if {"Game_ID", "Team_ID"} <= tg_cols and "_season" in tg_cols:
            rows = con.execute(
                'SELECT _season, "Team_ID", COUNT(DISTINCT "Game_ID") c '
                "FROM silver_team_games GROUP BY _season, \"Team_ID\"").fetchall()
            season_max = {}
            for season, _team, c in rows:
                season_max[season] = max(season_max.get(season, 0), c)
            thin = [(s, t, c) for s, t, c in rows
                    if season_max[s] >= TEAM_GAMES_COMPLETE_MIN
                    and c < season_max[s] - TEAM_GAMES_THIN_SLACK]
            for season, team, c in thin[:5]:
                problems.append(
                    f"silver_team_games: {team} has {c} games in {season} vs season "
                    f"max {season_max[season]} — team rows lost")

        ext_cols = cols_of("silver_boxscores_ext")
        if {"GAME_ID", "TEAM_ID", "PLAYER_ID"} <= ext_cols:
            off_ladder = con.execute(
                "SELECT COUNT(*) FROM ("
                "SELECT GAME_ID, TEAM_ID, SUM(CAST(split_part(MINUTES, ':', 1) AS DOUBLE) "
                "+ CAST(split_part(MINUTES, ':', 2) AS DOUBLE) / 60.0) tm "
                "FROM silver_boxscores_ext WHERE MINUTES ~ '^[0-9]+:[0-9]+$' "
                "GROUP BY GAME_ID, TEAM_ID) z "
                "WHERE tm < 238.5 OR tm > 341.5 OR "
                "ABS((tm - 240) / 25.0 - ROUND((tm - 240) / 25.0)) * 25 > 1.5"
            ).fetchone()[0]
            if off_ladder:
                problems.append(
                    f"silver_boxscores_ext: {off_ladder} team-games off the minutes "
                    "ladder (240+25 per overtime) — row multiplication or loss")
            collisions = con.execute(
                "SELECT COUNT(*) FROM ("
                "SELECT GAME_ID, TEAM_ID, PLAYER_ID, COUNT(*) c "
                "FROM silver_boxscores_ext GROUP BY 1, 2, 3 HAVING c > 1)"
            ).fetchone()[0]
            if collisions:
                worst = con.execute(
                    "SELECT GAME_ID, TEAM_ID, PLAYER_ID, COUNT(*) c "
                    "FROM silver_boxscores_ext GROUP BY 1, 2, 3 HAVING c > 1 "
                    "ORDER BY c DESC LIMIT 3"
                ).fetchall()
                detail = "; ".join(
                    f"game {g} team {t} player {p} x{c}" for g, t, p, c in worst)
                problems.append(
                    f"silver_boxscores_ext: {collisions} duplicated player-game "
                    "keys — row multiplication (verified: every duplicated "
                    f"key inflates team minutes off the 240+25/OT ladder); "
                    f"worst: {detail}")

        if {"GAME_ID", "TEAM_ID", "PLAYER_ID", "minutes", "_season"} <= bs_cols:
            rows = con.execute(
                "SELECT _season, GAME_ID, TEAM_ID, "
                "SUM(CAST(split_part(minutes, ':', 1) AS DOUBLE) "
                "+ CAST(split_part(minutes, ':', 2) AS DOUBLE) / 60.0) tm "
                "FROM silver_boxscores WHERE minutes ~ '^[0-9]+:[0-9]+$' "
                "GROUP BY _season, GAME_ID, TEAM_ID").fetchall()
            season_totals = {}
            season_bad = {}
            for season, _gid, _tid, tm in rows:
                ladder = round((tm - 240.0) / 25.0)
                if ladder < 0 or tm < 239.0:
                    off = abs(tm - 240.0)
                else:
                    off = abs(tm - (240.0 + 25.0 * ladder))
                season_totals[season] = season_totals.get(season, 0) + 1
                if ladder < 0 or off > MINUTES_CONSERVATION_TOLERANCE_MIN:
                    season_bad[season] = season_bad.get(season, 0) + 1
            for season, bad in sorted(season_bad.items()):
                total = season_totals[season]
                if total and bad / total > MINUTES_CONSERVATION_VIOLATION_RATE:
                    problems.append(
                        f"silver_boxscores: {bad}/{total} team-games in {season} have "
                        "player minutes off the 240+25/OT ladder — dropped or "
                        "duplicated player rows")

        shots_cols = cols_of("silver_shots")
        if ({"GAME_ID", "PLAYER_ID", "SHOT_ATTEMPTED_FLAG", "SHOT_MADE_FLAG",
             "SHOT_TYPE", "_season"} <= shots_cols
                and {"GAME_ID", "PLAYER_ID", "fieldGoalsAttempted", "fieldGoalsMade",
                     "threePointersAttempted", "_season"} <= bs_cols):
            rows = con.execute(
                "WITH sh AS ("
                "SELECT _season, GAME_ID, PLAYER_ID, "
                "SUM(SHOT_ATTEMPTED_FLAG) fga, SUM(SHOT_MADE_FLAG) fgm, "
                "SUM(CASE WHEN SHOT_TYPE LIKE '3PT%' THEN SHOT_ATTEMPTED_FLAG ELSE 0 END) tpa "
                "FROM silver_shots GROUP BY _season, GAME_ID, PLAYER_ID) "
                "SELECT sh._season, COUNT(*) n, "
                "SUM(CASE WHEN ABS(sh.fga - bs.fieldGoalsAttempted) > 1 "
                "OR sh.fgm != bs.fieldGoalsMade "
                "OR sh.tpa != bs.threePointersAttempted THEN 1 ELSE 0 END) bad "
                "FROM sh JOIN silver_boxscores bs "
                "ON bs._season = sh._season AND bs.GAME_ID = sh.GAME_ID "
                "AND bs.PLAYER_ID = sh.PLAYER_ID "
                "GROUP BY sh._season").fetchall()
            for season, n, bad in rows:
                if n and bad and bad / n > SHOTS_BOXSCORE_MISMATCH_RATE:
                    problems.append(
                        f"silver_shots: {bad}/{n} player-games in {season} disagree "
                        "with boxscore FGA/FGM/3PA beyond tolerance — dropped or "
                        "duplicated shot rows")

        if "PLAYER_ID" in bs_cols:
            bad_players = con.execute(
                "SELECT COUNT(*) FROM silver_boxscores "
                "WHERE PLAYER_ID IS NULL OR PLAYER_ID <= 0").fetchone()[0]
            if bad_players:
                problems.append(
                    f"silver_boxscores: {bad_players} rows with missing or "
                    "non-positive PLAYER_ID")

        if "silver_stints" in present:
            stint_cols = {r[0] for r in con.execute(
                'DESCRIBE "silver_stints"').fetchall()}
            if {"game_id", "duration_sec", "period_out"} <= stint_cols:
                rows = con.execute(
                    "SELECT game_id, SUM(duration_sec), MAX(period_out) "
                    "FROM silver_stints GROUP BY game_id").fetchall()
                medians = {}
                if "stint_number" in stint_cols:
                    dup_rows = con.execute(
                        "SELECT COUNT(*) FROM ("
                        "SELECT game_id, stint_number, COUNT(*) c "
                        "FROM silver_stints GROUP BY 1, 2 HAVING c > 1)"
                    ).fetchone()[0]
                    if dup_rows:
                        worst = con.execute(
                            "SELECT game_id, stint_number, COUNT(*) c "
                            "FROM silver_stints GROUP BY 1, 2 "
                            "ORDER BY c DESC LIMIT 1").fetchone()
                        problems.append(
                            f"silver_stints: {dup_rows} duplicated "
                            "(game_id, stint_number) keys — row multiplication; "
                            f"worst {worst[0]} stint {worst[1]} x{worst[2]}")
                ratios_by_season: dict[str, list[float]] = {}
                if "_season" in stint_cols:
                    season_of = {}
                    for row in con.execute(
                            "SELECT DISTINCT game_id, _season FROM silver_stints"
                            ).fetchall():
                        season_of[row[0]] = row[1]
                    for gid, total, maxp in rows:
                        if maxp is None or int(maxp) < 4:
                            continue
                        expect = 2880.0 + max(0, int(maxp) - 4) * 300.0
                        season = season_of.get(gid) or ""
                        ratios_by_season.setdefault(season, []).append(
                            float(total) / expect if expect else 0.0)
                for season, ratios in ratios_by_season.items():
                    if len(ratios) >= 100:
                        ordered = sorted(ratios)
                        medians[season] = ordered[len(ordered) // 2]
                thin_seasons = {s: m for s, m in medians.items() if m < 0.85}
                for season, median in sorted(thin_seasons.items()):
                    problems.append(
                        f"silver_stints: median game coverage in {season} is "
                        f"{median:.3f} of the clock — mass stint loss "
                        "(healthy seasons median ~0.89)")

        for cov_t, cov_g, ref_t, ref_g in COVERAGE_PAIRS:
            if cov_t not in present or ref_t not in present:
                continue
            if "_season" not in cols_of(cov_t) or "_season" not in cols_of(ref_t):
                continue
            ref_rows = dict(con.execute(
                f'SELECT _season, COUNT(DISTINCT "{ref_g}") FROM "{ref_t}" '
                "GROUP BY _season").fetchall())
            cov_rows = dict(con.execute(
                f'SELECT _season, COUNT(DISTINCT "{cov_g}") FROM "{cov_t}" '
                "GROUP BY _season").fetchall())
            for season, ref_games in sorted(ref_rows.items()):
                if ref_games < DENSITY_MIN_GAMES:
                    continue
                cov_games = cov_rows.get(season, 0)
                if cov_games < COVERAGE_MIN_RATIO * ref_games:
                    problems.append(
                        f"{cov_t}: season {season} covers {cov_games} distinct games "
                        f"vs {ref_games} in {ref_t} — partial coverage")

        for child, parent in sorted(SEASON_DERIVATION_PARITY.items()):
            if child not in present or parent not in present:
                continue
            if "_season" not in cols_of(child) or "_season" not in cols_of(parent):
                continue
            parent_max = con.execute(
                f'SELECT MAX(_season) FROM "{parent}"').fetchone()[0]
            child_max = con.execute(
                f'SELECT MAX(_season) FROM "{child}"').fetchone()[0]
            if parent_max and (not child_max or child_max < parent_max):
                problems.append(
                    f"{child}: latest season {child_max or 'none'} lags "
                    f"{parent} at {parent_max} — the source data carries it, "
                    "so the derivation silently dropped a season")

        player_dim_sources = [
            ("silver_player_dimension", ["player_id", "PLAYER_ID"]),
            ("silver_boxscores", ["PLAYER_ID"]),
            ("silver_hist_pbp", ["person_id"]),
            ("silver_player_season", ["player_id", "PLAYER_ID"]),
            ("silver_shots", ["PLAYER_ID"]),
        ]
        player_facts = [
            ("silver_player_gamelogs", ["Player_ID", "PLAYER_ID", "player_id"]),
            ("silver_playoff_gamelogs", ["Player_ID", "PLAYER_ID", "player_id"]),
            ("silver_zone_splits", ["PLAYER_ID", "player_id"]),
            ("silver_on_off_derived", ["player_id", "PLAYER_ID"]),
            ("silver_playoff_inactive", ["PLAYER_ID", "Player_ID", "player_id"]),
        ]
        team_dim_sources = [
            ("silver_boxscores", ["TEAM_ID"]),
            ("silver_hist_team_seasons", ["team_id", "TEAM_ID"]),
            ("silver_team_ratings", ["team_id", "TEAM_ID"]),
            ("silver_hist_shots", ["team_id", "TEAM_ID"]),
        ]
        team_facts = [
            ("silver_team_games", ["team_id", "TEAM_ID"]),
            ("silver_rosters", ["TEAM_ID", "team_id"]),
        ]

        def pick_col(table: str, candidates: list[str]) -> str | None:
            cols = cols_of(table)
            for c in candidates:
                if c in cols:
                    return c
            return None

        def build_dim(sources: list[tuple[str, list[str]]], alias: str) -> str | None:
            parts = []
            for table, candidates in sources:
                if table not in present:
                    continue
                col = pick_col(table, candidates)
                if col:
                    parts.append(f'SELECT "{col}"::BIGINT {alias} FROM "{table}"')
            if not parts:
                return None
            return " UNION ".join(parts)

        def check_entity_resolution(facts, dim_sql, alias, label):
            if dim_sql is None:
                return
            con.execute(
                f"CREATE OR REPLACE TEMP VIEW dim_{label} AS "
                f"SELECT DISTINCT {alias} FROM ({dim_sql}) WHERE {alias} IS NOT NULL AND {alias} <> 0")
            for table, candidates in facts:
                if table not in present:
                    continue
                col = pick_col(table, candidates)
                if not col:
                    continue
                unresolved = con.execute(
                    f'SELECT COUNT(*) FROM (SELECT DISTINCT "{col}"::BIGINT {alias} FROM "{table}" '
                    f'WHERE "{col}" IS NOT NULL AND "{col}" <> 0) x '
                    f"LEFT JOIN dim_{label} d ON x.{alias} = d.{alias} WHERE d.{alias} IS NULL").fetchone()[0]
                total = con.execute(
                    f'SELECT COUNT(DISTINCT "{col}") FROM "{table}" '
                    f'WHERE "{col}" IS NOT NULL AND "{col}" <> 0').fetchone()[0]
                if unresolved and total:
                    share = unresolved / total
                    if unresolved >= 20 and share > 0.02:
                        problems.append(
                            f"{table}: {unresolved} of {total} distinct {label} ids resolve to no name "
                            "in any name-carrying dimension table — entity anchors for these ids cannot "
                            "be narrated; seed the dimension or drop the rows")

        check_entity_resolution(
            player_facts, build_dim(player_dim_sources, "pid"), "pid", "player")
        check_entity_resolution(
            team_facts, build_dim(team_dim_sources, "tid"), "tid", "team")


        problems.extend(check_salary_team_attribution(con))
        problems.extend(check_money_value_invariants(con))
        problems.extend(check_draft_pick_invariants(con))
        problems.extend(check_team_identity_invariants(con))
        problems.extend(check_referential_range_invariants(con))
        problems.extend(check_shot_combine_contract_invariants(con))
        problems.extend(check_shot_geometry_invariants(con))
        problems.extend(check_boxscore_coverage_invariants(con))
        from datetime import date as _date
        from shared.tools._core import completed_season_for_date as _csd
        problems.extend(check_grain_rollover_invariants(
            con, completed=_csd(_date.today()) or ""))

        from scripts.totals_consistency import (
            check_player_min_consistency,
            check_player_pts_consistency,
            check_team_pts_min_consistency,
            check_team_poss_consistency,
        )
        for consistency_rows in (
                check_player_pts_consistency(con),
                check_player_min_consistency(con),
                check_team_pts_min_consistency(con),
                check_team_poss_consistency(con)):
            problems.extend(consistency_rows)

        return problems
    finally:
        con.close()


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


def split_invariant_severity(problems: list[str]) -> tuple[list[str], list[str]]:
    hard, warnings = [], []
    for p in problems:
        if any(p.startswith(table) and kind in p
               for table, kind in INVARIANT_WARN_ONLY):
            warnings.append(p)
        else:
            hard.append(p)
    return hard, warnings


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
                             exclude: Path | None = None) -> list[Path]:
    import tempfile as _tf
    root = Path(_tf.gettempdir())
    now = time.time()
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
        if age < max_age_s:
            continue
        try:
            shutil.rmtree(child)
            pruned.append(child)
        except OSError:
            continue
    if pruned:
        print(f"pruned {len(pruned)} stale refresh workdir(s) older than "
              f"{max_age_s / 3600:.0f}h: {', '.join(c.name for c in pruned)}")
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


SHOTS_DUPE_LEGACY_CEILING = 100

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
    prune_stale_refresh_dirs(exclude=work_dir)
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
        from normalize_shot_game_ids import normalize as normalize_shot_ids
        si = normalize_shot_ids(str(warehouse))
        if si["padded"]:
            print(f"  shot game-id normalization: {si['padded']} zero-padded to canonical, "
                  f"{si['unpadded_remaining']} remaining")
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
            check_invariants(warehouse) + reg_problems + contract_problems)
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
        runtime_problems = check_declared_tables(runtime)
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
