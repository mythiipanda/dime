import json as _json
import os as _os
from pathlib import Path as _Path
import shutil as _shutil
import stat as _stat
import subprocess as _subprocess
import sys as _sys
import tempfile as _tempfile
from typing import Any
from langchain_core.tools import tool

from .python_sandbox import (
    RLIMIT_ENV_KEYS,
    python_command as _python_command,
    sandbox_config as _sandbox_config,
    sandbox_public_state as _sandbox_public_state,
    sandbox_unavailable_result as _sandbox_unavailable_result,
)

@tool(description='Resolve a player or team name to canonical ids. Call before any id tool.\n\nScored general matcher from _core plus Wikipedia suggestions\nwhen nothing in static tables scores above 0.5.')
def resolve_entity(query: str) -> dict[str, Any]:
    try:
        from nba_api.stats.static import teams

        from ._core import (_norm_name, coerce_player_id,
                            score_player_candidates)

        raw = (query or "").strip()
        nq = _norm_name(raw)
        ranked = score_player_candidates(raw)
        p = [{**r, "score": s} for s, r in ranked[:8]]

        if p and _norm_name(p[0].get("full_name", "")) == nq:
            try:
                canonical_id = coerce_player_id(raw)
            except ValueError:
                canonical_id = p[0].get("id")
            if canonical_id != p[0].get("id"):
                p[0]["static_id"] = p[0].get("id")
                p[0]["id"] = canonical_id
                p[0]["identity_source"] = "warehouse_exact_name"
        t = teams.find_teams_by_full_name(raw)[:8]
        if not t:
            all_t = teams.get_teams()
            t = [x for x in all_t
                 if nq and (nq in _norm_name(x.get("full_name", ""))
                            or nq == (x.get("abbreviation", "") or "").lower())][:8]

        exact_team = any(
            nq in {
                _norm_name(x.get("full_name", "")),
                _norm_name(x.get("nickname", "")),
                _norm_name(x.get("abbreviation", "")),
            }
            for x in t
        )
        if exact_team and not (ranked and ranked[0][0] >= 0.95):
            ranked = []
            p = []
        suggestions: list[str] = []
        top = ranked[0][0] if ranked else 0.0
        out = {
            "tool": "resolve_entity",
            "ok": True,
            "rows": {
                "players": p,
                "teams": t,
                "exact": top >= 0.95,
                "suggestions": suggestions,
            },
            "meta": {"source": "nba_api_static"},
        }

        if " " in raw.strip():
            return out
        _act = [(sc, r.get("full_name", "")) for sc, r in ranked
                if r.get("is_active") and r.get("full_name")]
        _exact_full = any(sc >= 0.99 for sc, _ in _act)
        if len(_act) >= 2 and not _exact_full and _act[0][0] >= 0.6:
            names = ", ".join(n for _, n in _act[:3])
            out["ambiguity_note"] = (
                f"'{raw}' loosely matches several active players "
                f"({names}).")
        return out
    except Exception as exc:
        return {"tool": "resolve_entity", "ok": False, "error": str(exc)[:200]}

@tool(description='Find NBA players or teams matching a name. Input is a plain name.')
def search_nba(query: str) -> dict[str, Any]:
    try:
        from nba_api.stats.static import players, teams

        name = query.strip()
        return {
            "tool": "search_nba",
            "ok": True,
            "rows": {
                "players": players.find_players_by_full_name(name)[:8],
                "teams": teams.find_teams_by_full_name(name)[:8],
            },
            "meta": {"source": "nba_api_static"},
        }
    except Exception as exc:
        return {"tool": "search_nba", "ok": False, "error": str(exc)[:200]}

_BOOTSTRAP_SCRIPT = """
import datetime
import decimal
import io
import json
import math
import os
import re
import statistics
import sys
try:
    import resource
except ImportError:
    resource = None
from pathlib import Path

os.environ["MPLBACKEND"] = "Agg"


def _rlimit_int(name, default):
    try:
        value = int(os.environ.get(name, str(default)) or default)
    except Exception:
        value = default
    return max(1, value)


def _apply_process_rlimits():
    if resource is None:
        return
    specs = (
        ("RLIMIT_CPU", "DIME_PY_RLIMIT_CPU_S", 300),
        ("RLIMIT_AS", "DIME_PY_RLIMIT_MEMORY_MB", 4096),
        ("RLIMIT_FSIZE", "DIME_PY_RLIMIT_FSIZE_MB", 256),
        ("RLIMIT_NPROC", "DIME_PY_RLIMIT_NPROC", 4096),
        ("RLIMIT_NOFILE", "DIME_PY_RLIMIT_NOFILE", 256),
    )
    for resource_name, env_name, default in specs:
        if resource_name == "RLIMIT_AS" and sys.platform == "darwin":
            continue
        limit = getattr(resource, resource_name, None)
        if limit is None:
            continue
        value = _rlimit_int(env_name, default)
        if env_name in ("DIME_PY_RLIMIT_MEMORY_MB", "DIME_PY_RLIMIT_FSIZE_MB"):
            value = value * 1024 * 1024
        _, hard = resource.getrlimit(limit)
        if hard != resource.RLIM_INFINITY:
            value = min(value, hard)
        resource.setrlimit(limit, (value, value))


_apply_process_rlimits()
os.environ.pop("__CF_USER_TEXT_ENCODING", None)
_RUNTIME_STATE = {"db_path": os.environ.pop("DIME_WAREHOUSE", "")}

import duckdb


class _LazyMod:
    def __init__(self, name):
        object.__setattr__(self, "_lname", name)
        object.__setattr__(self, "_lmod", None)

    def _load(self):
        m = object.__getattribute__(self, "_lmod")
        if m is None:
            import importlib
            m = importlib.import_module(object.__getattribute__(self, "_lname"))
            object.__setattr__(self, "_lmod", m)
        return m

    def __getattr__(self, item):
        return getattr(self._load(), item)


np = _LazyMod("numpy")
pl = _LazyMod("polars")


def _np_type(value, cls_name):
    if not type(value).__module__.startswith("numpy"):
        return False
    import numpy as _np
    return isinstance(value, getattr(_np, cls_name))


def _is_pl_df(value):
    if type(value).__name__ != "DataFrame" or not type(value).__module__.startswith("polars"):
        return False
    import polars as _pl
    return isinstance(value, _pl.DataFrame)


def _json_safe(value, depth=0):
    if depth > 6:
        return str(value)[:2000]
    if value is None or isinstance(value, (bool, str)):
        return value
    if isinstance(value, int) or (not isinstance(value, bool) and _np_type(value, "integer")):
        return int(value)
    if isinstance(value, float) or _np_type(value, "floating"):
        num = float(value)
        return num if math.isfinite(num) else None
    if isinstance(value, decimal.Decimal):
        num = float(value)
        return num if math.isfinite(num) else None
    if isinstance(value, (datetime.date, datetime.datetime)):
        return value.isoformat()
    if _np_type(value, "ndarray"):
        return _json_safe(value.tolist(), depth + 1)
    if isinstance(value, dict):
        return {str(k): _json_safe(v, depth + 1) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(item, depth + 1) for item in value]
    return str(value)[:2000]


def _table_hint(con, code, error_text=""):
    if con is None:
        return "", ""
    try:
        rows = con.execute("SHOW TABLES").fetchall()
        valid = sorted(str(r[0]) for r in rows if str(r[0]).startswith("silver_"))
    except Exception:
        valid = []
    hint = ", ".join(valid) if valid else "no silver tables available"
    col_hint = ""
    try:
        import difflib
        def mentioned(text):
            return [t for t in valid if re.search(r"\\b" + re.escape(t) + r"\\b", text or "", re.IGNORECASE)]
        tables = []
        for t in mentioned(error_text) + mentioned(code):
            if t not in tables:
                tables.append(t)
        missing = re.search(r'referenced column\\s+"?([A-Za-z_][\\w.]*)"?\\s+not found', error_text or "", re.IGNORECASE)
        missing_name = missing.group(1).split(".")[-1] if missing else ""
        sections = []
        for t in tables[:2]:
            cols = con.execute(f"PRAGMA table_info({t})").fetchall()
            names = [str(c[1]) for c in cols if not str(c[1]).startswith("_")]
            section = f"Columns of {t}: " + ", ".join(names[:35])
            if missing_name:
                by_lower = {name.lower(): name for name in names}
                close = [by_lower[name] for name in difflib.get_close_matches(missing_name.lower(), sorted(by_lower), n=3, cutoff=0.55)]
                if close:
                    section += f"; closest to {missing_name}: " + ", ".join(f"{t}.{name}" for name in close)
            sections.append(section)
        col_hint = " ".join(" " + section for section in sections)
    except Exception:
        pass
    return col_hint, hint


def _name_error_recovery(msg, ns, persist):
    match = re.search(r"name '([^']+)' is not defined", msg or "")
    if not match:
        return ""
    missing = match.group(1)[:80]
    preloaded = {"__builtins__", "con", "pl", "np", "math", "statistics", "out"}
    defined = sorted(
        k for k in ns
        if isinstance(k, str) and not k.startswith("_") and k not in preloaded
    )
    close = ""
    try:
        import difflib
        matches = difflib.get_close_matches(missing, defined, n=2, cutoff=0.75)
        if matches:
            close = " Did you mean " + " or ".join(f"'{m}'" for m in matches) + " — defined in this namespace?"
    except Exception:
        close = ""
    if persist:
        visible = ", ".join(name[:40] for name in defined[:25]) or "nothing yet"
        if len(defined) > 25:
            visible += f" (+{len(defined) - 25} more)"
        base = (f"'{missing}' was never assigned in this thread's namespace "
                f"(currently holding: {visible}). Names survive across run_python "
                "calls only while the same worker lives — if an earlier call was "
                "meant to assign it, that call either failed before the assignment "
                "or the worker restarted and dropped the namespace. Recompute it "
                "in this call or reload it from a workspace file; do not resubmit "
                "the same code unchanged.")
    else:
        base = (f"'{missing}' was never assigned in this call: every run_python "
                "call starts in a fresh namespace, so no variable from an earlier "
                "call exists here. Build the whole pipeline inside this one call — "
                "pull rows with con.execute first, then shape them in Python in the "
                "same call — or persist bulky intermediates as workspace files and "
                "reload them. Do not resubmit the same code unchanged.")
    return (base + close)[:600]


def _exc_lineno(exc):
    lineno = getattr(exc, "lineno", None)
    if lineno is not None:
        return lineno
    tb = exc.__traceback__
    found = None
    while tb is not None:
        if tb.tb_frame.f_code.co_filename == "<dime>":
            found = tb.tb_lineno
        tb = tb.tb_next
    return found


def _code_context(code, lineno):
    lines = code.splitlines()
    if lineno is None or not (1 <= lineno <= len(lines)):
        return None
    lo = max(1, lineno - 2)
    hi = min(len(lines), lineno + 2)
    out = []
    for n in range(lo, hi + 1):
        mark = ">>" if n == lineno else "  "
        out.append(f"{mark} {n:4d}| {lines[n - 1][:160]}")
    return "\\n".join(out)


def _serialize_out(out):
    if _is_pl_df(out):
        return _json_safe(out.head(500).to_dicts()), None
    if isinstance(out, list) and all(isinstance(x, dict) for x in out):
        return _json_safe(out[:500]), None
    if isinstance(out, dict):
        safe = _json_safe(out)
        encoded = json.dumps(safe)
        if len(encoded) > 16000:
            return None, encoded[:16000]
        return None, safe
    if isinstance(out, (int, float, bool)) or _np_type(out, "integer") or _np_type(out, "floating"):
        return None, _json_safe(out)
    if isinstance(out, (list, tuple, set, frozenset)):
        return None, _json_safe(list(out)[:500])
    if out is not None:
        return None, str(out)[:16000]
    return None, None


_shared_con = {"con": None}


def _connect(db_path):
    con = _shared_con["con"]
    if con is not None:
        try:
            con.execute("SELECT 1")
            return con
        except Exception:
            con.close()
            _shared_con["con"] = None
    if not db_path:
        return None
    con = duckdb.connect(db_path, read_only=True)
    _shared_con["con"] = con
    return con


def _run_one(code):
    result_path = Path(os.environ["DIME_PY_RESULT_PATH"])
    db_path = _RUNTIME_STATE["db_path"]
    con = None
    try:
        con = _connect(db_path)
    except Exception as exc:
        result_path.write_text(json.dumps({
            "ok": False,
            "error": str(exc)[:300],
            "recovery_hint": "Verify DIME_WAREHOUSE path and warehouse availability.",
        }), encoding="utf-8")
        return
    buf = io.StringIO()
    old_stdout = sys.stdout
    ns = {
        "__builtins__": __builtins__,
        "con": con,
        "pl": pl,
        "np": np,
        "math": math,
        "statistics": statistics,
        "out": None,
    }
    _ns_persist = os.environ.get("DIME_PY_PERSIST_NS", "").strip().lower() in ("1", "true", "yes")
    _ns_file = Path(".dime_py_ns.pkl")
    _ns_restored = []
    if _ns_persist and _ns_file.exists():
        try:
            import pickle as _pickle_mod
            with open(_ns_file, "rb") as _fh:
                for _k, _b in _pickle_mod.load(_fh).items():
                    if _k not in ns:
                        try:
                            ns[_k] = _pickle_mod.loads(_b)
                            _ns_restored.append(_k)
                        except Exception:
                            pass
        except Exception:
            pass
    try:
        sys.stdout = buf
        import ast as _ast
        _tree = _ast.parse(code)
        if _tree.body and isinstance(_tree.body[-1], _ast.Expr):
            _prefix = _ast.Module(body=_tree.body[:-1], type_ignores=[])
            exec(compile(_prefix, "<dime>", "exec"), ns, ns)
            _last_val = eval(compile(_ast.Expression(_tree.body[-1].value), "<dime>", "eval"), ns, ns)
            if _last_val is not None and ns.get("out") is None:
                ns["out"] = _last_val
        else:
            exec(compile(_tree, "<dime>", "exec"), ns, ns)
    except Exception as exc:
        sys.stdout = old_stdout
        msg = str(exc) or type(exc).__name__
        hints = ("does not exist", "Catalog", "Referenced column", "Binder")
        recovery = "Check Python syntax, variable names, and warehouse column names via warehouse_schema."
        if isinstance(exc, SyntaxError):
            recovery = "Fix the syntax on the marked line of the submitted code, then rerun run_python."
            js_ish = re.search(
                r"`|=>|\\$\\{|\\bconst\\b|\\blet\\b|^return\\s", code, re.M)
            if js_ish:
                recovery = ("run_python executes Python, not JavaScript: replace "
                            "backticks and ${...} with string literals, const/let "
                            "with plain assignment, => with def/lambda, and "
                            "assign the result to `out` or print it instead of "
                            "returning.")
            elif re.match(r"\\s*(SELECT|WITH)\\b", code, re.I):
                recovery = ("run_python executes Python code; raw SQL is not "
                            "valid here. Pass the query as a string to "
                            "con.execute or call sql_exec instead.")
            elif "unterminated" in msg and "literal" in msg:
                _lines = code.splitlines()
                _ln = getattr(exc, "lineno", None)
                _errline = _lines[_ln - 1].rstrip() if _ln and 1 <= _ln <= len(_lines) else ""
                if _errline.endswith(('"', "'")):
                    recovery = ("A real newline landed inside a single-quoted Python string, which Python rejects. "
                                "Text spanning lines is only legal inside triple-quoted strings: use triple quotes for any multi-line text, "
                                "or split the output across separate print() calls so no string crosses a line break. Fix the marked line and rerun.")
        elif isinstance(exc, NameError) and re.search(r"\\b(store|load)\\s*\\(", code):
            recovery = ("store()/load() exist only in codemode, not in "
                        "run_python: run_python is Python executed fresh per "
                        "call, so keep intermediate results in Python "
                        "variables within the call or write them to files "
                        "under the workspace dir.")
        elif isinstance(exc, NameError):
            try:
                name_hint = _name_error_recovery(msg, ns, _ns_persist)
            except Exception:
                name_hint = ""
            if name_hint:
                recovery = name_hint
        elif ("Cannot open database" in msg or "duckdb" in msg.lower()) and re.search(r"\\bduckdb\\.connect\\s*\\(", code):
            recovery = ("Do not open warehouse files by guessed path — the "
                        "warehouse is reachable only through the preloaded "
                        "`con` (con.execute(...)). Re-run without "
                        "duckdb.connect().")
        elif any(h in msg for h in hints):
            col_hint, valid_hint = _table_hint(con, code, msg)
            recovery = f"Unknown table or column.{col_hint} Valid tables: {valid_hint}"
            if "sqlite_" in msg and re.search(r"\\bduckdb\\.connect\\s*\\(", code):
                recovery = ("duckdb.connect with a relative or new file path "
                            "(including ':memory:') opens an empty database, so "
                            "no warehouse tables exist on that connection; use "
                            "the preloaded `con` for the warehouse instead of "
                            f"opening a new file. Valid tables: {valid_hint}")
        lineno = _exc_lineno(exc)
        context = _code_context(code, lineno)
        error_text = f"{type(exc).__name__}: {msg}"
        if context:
            error_text += "\\ncode around line " + str(lineno) + ":\\n" + context
        payload = {
            "ok": False,
            "error": error_text[:1200],
            "error_type": type(exc).__name__,
            "stdout": buf.getvalue()[:16000],
            "recovery_hint": recovery,
        }
        if lineno is not None:
            payload["error_line"] = lineno
        if context:
            payload["code_context"] = context
        result_path.write_text(json.dumps(payload), encoding="utf-8")
        return
    finally:
        sys.stdout = old_stdout
        _ns_kept = []
        if _ns_persist:
            try:
                import pickle as _pickle_mod
                import types as _types_mod
                _cap = int(os.environ.get("DIME_PY_NS_CAP_MB", "32") or "32") * 1024 * 1024
                _preloaded = {"__builtins__", "con", "pl", "np", "math", "statistics", "out"}
                _blob = {}
                _total = 0
                for _k in sorted(ns.keys()):
                    if _k in _preloaded or _k.startswith("_"):
                        continue
                    _v = ns[_k]
                    if isinstance(_v, (_types_mod.ModuleType, _types_mod.FunctionType, _types_mod.BuiltinFunctionType, type)):
                        continue
                    try:
                        _b = _pickle_mod.dumps(_v)
                    except Exception:
                        continue
                    if _total + len(_b) > _cap:
                        continue
                    _blob[_k] = _b
                    _total += len(_b)
                    _ns_kept.append(_k)
                _tmp_ns = Path(".dime_py_ns.pkl.tmp")
                with open(_tmp_ns, "wb") as _fh:
                    _pickle_mod.dump(_blob, _fh)
                _tmp_ns.replace(_ns_file)
            except Exception:
                pass
        else:
            _ns_kept = []

    text = buf.getvalue()[:16000]
    structured_rows, out_val = _serialize_out(ns.get("out"))
    workspace_files = sorted(
        str(p.relative_to(".")).replace("\\\\", "/")
        for p in Path(".").rglob("*")
        if p.is_file()
    )[:200]
    payload = {
        "ok": True,
        "structured_rows": structured_rows,
        "out_val": out_val,
        "stdout": text,
        "workspace_files": workspace_files,
    }
    if _ns_persist:
        payload["namespace"] = {"kept": sorted(_ns_kept), "restored": sorted(_ns_restored)}
    if con is not None and ns.get("con") is not con:
        try:
            orphan = ns.get("con")
            if hasattr(orphan, "close"):
                orphan.close()
        except Exception:
            pass
        payload["warning"] = (
            "Your code rebound `con` to a different DuckDB connection; a bare "
            "duckdb.connect() (or ':memory:'/new file) opens an empty database "
            "with no warehouse tables. The warehouse is only reachable through "
            "the preloaded `con`: do not reassign it, re-run with con.execute(...) "
            "against the provided connection."
        )
    result_path.write_text(json.dumps(payload), encoding="utf-8")


def _worker_loop():
    proto = sys.__stdout__
    while True:
        line = sys.stdin.readline()
        if not line:
            break
        try:
            req = json.loads(line)
        except Exception:
            break
        code = req.get("code") or ""
        os.environ["DIME_PY_RESULT_PATH"] = req["result_path"]
        try:
            _run_one(code)
        except Exception:
            try:
                from pathlib import Path as _P2
                _P2(os.environ["DIME_PY_RESULT_PATH"]).write_text(json.dumps({
                    "ok": False,
                    "error": "worker-internal error executing the call",
                    "recovery_hint": "Resubmit; the worker restarts automatically on the next call.",
                }), encoding="utf-8")
            except Exception:
                pass
        try:
            proto.write(json.dumps({"done": True}) + chr(10))
            proto.flush()
        except Exception:
            break


_worker_loop()
"""

_SAFE_ENV_KEYS = (
    "SystemRoot",
    "WINDIR",
    "PATH",
    "LANG",
    "LC_ALL",
    "PYTHONPATH",
    "PYTHONNOUSERSITE",
    "CONDA_PREFIX",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "DIME_PY_PERSIST_NS",
    "DIME_PY_NS_CAP_MB",
    *RLIMIT_ENV_KEYS,
)

def _workspace_dir() -> tuple[_Path, bool]:
    configured = _os.environ.get("DIME_THREAD_WORKSPACE", "").strip()
    if configured:
        path = _Path(configured)
        path.mkdir(parents=True, exist_ok=True)
        return path, False
    return _Path(_tempfile.mkdtemp(prefix="dime-py-")), True


def _remove_workspace_hardlinks(workspace: _Path):
    for root, _dirs, files in _os.walk(workspace, followlinks=False):
        for name in files:
            path = _Path(root) / name
            try:
                info = path.stat(follow_symlinks=False)
            except OSError:
                continue
            if not _stat.S_ISREG(info.st_mode) or info.st_nlink <= 1:
                continue
            try:
                path.unlink()
            except OSError:
                pass

def _clean_subprocess_env(workspace: _Path, db_path: _Path, result_path: _Path) -> dict[str, str]:
    env = {k: _os.environ[k] for k in _SAFE_ENV_KEYS if _os.environ.get(k)}
    env.update({
        "HOME": str(workspace),
        "USERPROFILE": str(workspace),
        "TEMP": str(workspace),
        "TMP": str(workspace),
        "PWD": str(workspace),
        "OPENBLAS_NUM_THREADS": "1",
        "OMP_NUM_THREADS": "1",
        "POLARS_MAX_THREADS": "1",
        "MPLBACKEND": "Agg",
        "PYTHONDONTWRITEBYTECODE": "1",
        "DIME_WAREHOUSE": str(db_path),
        "DIME_THREAD_WORKSPACE": str(workspace),
        "DIME_PY_RESULT_PATH": str(result_path),
    })
    return env


import threading as _threading

_PY_TIMEOUT_S = float(_os.environ.get("DIME_PY_TIMEOUT_S", "240") or "240")


class _PyWorker:
    def __init__(self, workspace: _Path, db_path: _Path, sandbox: dict[str, object]):
        env = _clean_subprocess_env(workspace, db_path, _Path("unused"))
        env.pop("DIME_PY_RESULT_PATH", None)
        self.sandbox_backend = str(sandbox["backend"])
        self.proc = _subprocess.Popen(
            _python_command(_sys.executable, _BOOTSTRAP_SCRIPT, workspace, db_path, env, sandbox),
            stdin=_subprocess.PIPE,
            stdout=_subprocess.PIPE,
            stderr=_subprocess.DEVNULL,
            cwd=str(workspace),
            env=env,
            text=True,
        )
        self.lock = _threading.Lock()
        self._replies: "_queue.SimpleQueue" = _queue.SimpleQueue()
        self._reader = _threading.Thread(target=self._pump, daemon=True)
        self._reader.start()

    def _pump(self):
        try:
            for line in self.proc.stdout:
                self._replies.put(line)
        except Exception:
            pass
        self._replies.put(None)

    def alive(self) -> bool:
        return self.proc.poll() is None

    def kill(self):
        try:
            self.proc.kill()
        except Exception:
            pass

    def run(self, code: str, result_path: _Path) -> str | None:
        request = _json.dumps({"code": code, "result_path": str(result_path)}) + "\n"
        try:
            self.proc.stdin.write(request)
            self.proc.stdin.flush()
        except Exception:
            return "dead"
        deadline = _time.time() + _PY_TIMEOUT_S
        while True:
            remaining = deadline - _time.time()
            if remaining <= 0:
                return "timeout"
            try:
                line = self._replies.get(timeout=min(remaining, 1.0))
            except _queue.Empty:
                continue
            if line is None:
                return "dead"
            return None


import queue as _queue
import time as _time

_workers: dict[tuple[str, str], _PyWorker] = {}
_workers_lock = _threading.Lock()


def _worker_for(workspace: _Path, db_path: _Path, sandbox: dict[str, object]) -> _PyWorker:
    key = (str(workspace), str(db_path))
    with _workers_lock:
        worker = _workers.get(key)
        if worker is not None and worker.alive() and worker.sandbox_backend == str(sandbox["backend"]):
            return worker
        if worker is not None:
            worker.kill()
        worker = _PyWorker(workspace, db_path, sandbox)
        _workers[key] = worker
        return worker


def _drop_worker(workspace: _Path, db_path: _Path, worker: _PyWorker):
    with _workers_lock:
        if _workers.get((str(workspace), str(db_path))) is worker:
            del _workers[(str(workspace), str(db_path))]
    worker.kill()

def _format_subprocess_result(payload: dict[str, Any]) -> dict[str, Any]:
    if not payload.get("ok"):
        out: dict[str, Any] = {
            "tool": "run_python",
            "ok": False,
            "error": str(payload.get("error") or "Python execution failed")[:1200],
        }
        for key in ("error_type", "error_line", "code_context"):
            if payload.get(key) is not None:
                out[key] = payload[key]
        if payload.get("recovery_hint"):
            out["recovery_hint"] = str(payload["recovery_hint"])
        if payload.get("stdout"):
            out["stdout"] = str(payload["stdout"])[:16000]
        return out
    structured_rows = payload.get("structured_rows")
    text = str(payload.get("stdout") or "")[:16000]
    workspace_files = list(payload.get("workspace_files") or [])
    if structured_rows is not None:
        rows_payload: Any = structured_rows
    else:
        rows_payload = {
            "printed": text,
            "out": payload.get("out_val"),
            "workspace_files": workspace_files,
        }
    namespace = payload.get("namespace")
    if namespace:
        kept = ", ".join(namespace.get("kept") or []) or "none"
        restored = ", ".join(namespace.get("restored") or [])
        note = f"namespace kept for the next call: {kept}"
        if restored:
            note += f"; restored into this call: {restored}"
        if isinstance(rows_payload, dict):
            rows_payload["namespace"] = note
    out_ok: dict[str, Any] = {
        "tool": "run_python",
        "ok": True,
        "rows": rows_payload,
        "stdout": text,
        "workspace_files": workspace_files,
        "meta": {"source": "warehouse", "workspace_files": workspace_files},
    }
    if payload.get("warning"):
        out_ok["warning"] = str(payload["warning"])
    return out_ok


def _with_sandbox_meta(result: dict[str, Any], sandbox: dict[str, object]) -> dict[str, Any]:
    meta = result.get("meta")
    if not isinstance(meta, dict):
        meta = {}
        result["meta"] = meta
    meta["python_sandbox"] = _sandbox_public_state(sandbox)
    return result

@tool(description='Run isolated Python in the thread workspace with read-only DuckDB warehouse access.\n\nPreloaded: con (read-only DuckDB connection), pl (polars), np (numpy), math, statistics. Standard scientific imports (scipy, statsmodels, sklearn, matplotlib, duckdb, polars, json, pathlib) are allowed and workspace files persist across turns for identified threads. Print to stdout or assign `out`. Each call runs up to 240 seconds; aggregate and filter large tables in SQL first so Python iterates over compact arrays, and split resampling loops across calls when a single pass would exceed the cap.' + (' Variables you assign are kept in this thread\'s namespace across calls — reuse them by name instead of re-querying the warehouse.' if _os.environ.get('DIME_PY_PERSIST_NS','').strip().lower() in ('1','true','yes') else ''))
def run_python(code: str) -> dict[str, Any]:
    from ..store import DB_PATH

    if not code or not str(code).strip():
        return {"tool": "run_python", "ok": False, "error": "empty code"}
    sandbox = _sandbox_config()
    if not sandbox["ok"]:
        return _sandbox_unavailable_result(sandbox)
    if _sys.platform == "darwin" and "DIME_PY_RLIMIT_MEMORY_MB" in _os.environ:
        return {"tool": "run_python", "ok": False, "error": "macOS cannot enforce DIME_PY_RLIMIT_MEMORY_MB. Use Linux to set a memory limit."}
    workspace, ephemeral = _workspace_dir()
    fd, raw_result_path = _tempfile.mkstemp(prefix="dime-py-res-", suffix=".json", dir=str(workspace))
    _os.close(fd)
    result_path = _Path(raw_result_path)
    result_path.unlink(missing_ok=True)
    try:
        if sandbox["backend"] == "bwrap":
            _remove_workspace_hardlinks(workspace)
        if not ephemeral:
            worker = _worker_for(workspace, _Path(DB_PATH), sandbox)
            with worker.lock:
                status = worker.run(str(code), result_path)
                if status == "timeout":
                    _drop_worker(workspace, _Path(DB_PATH), worker)
                    return _with_sandbox_meta({
                        "tool": "run_python",
                        "ok": False,
                        "error": f"run_python timed out after {int(_PY_TIMEOUT_S)}s",
                        "recovery_hint": "Filter rows in SQL before Python modeling or reduce iteration count.",
                    }, sandbox)
                if status == "dead":
                    _drop_worker(workspace, _Path(DB_PATH), worker)
                    return _with_sandbox_meta({
                        "tool": "run_python",
                        "ok": False,
                        "error": "run_python worker exited before completing the call",
                        "recovery_hint": "Resubmit the call — the worker restarts automatically.",
                    }, sandbox)
            raw = result_path.read_text(encoding="utf-8") if result_path.exists() else ""
            if not raw.strip():
                return _with_sandbox_meta({
                    "tool": "run_python",
                    "ok": False,
                    "error": "run_python worker produced no result payload",
                    "recovery_hint": "Check script imports, memory usage, or stderr output.",
                }, sandbox)
            return _with_sandbox_meta(_format_subprocess_result(_json.loads(raw)), sandbox)
        env = _clean_subprocess_env(workspace, _Path(DB_PATH), result_path)
        try:
            proc = _subprocess.run(
                _python_command(_sys.executable, _BOOTSTRAP_SCRIPT, workspace, _Path(DB_PATH), env, sandbox),
                input=_json.dumps({"code": str(code), "result_path": str(result_path)}) + "\n",
                cwd=str(workspace),
                env=env,
                capture_output=True,
                text=True,
                timeout=240,
            )
        except _subprocess.TimeoutExpired:
            return _with_sandbox_meta({
                "tool": "run_python",
                "ok": False,
                "error": "run_python timed out after 240s",
                "recovery_hint": "Filter rows in SQL before Python modeling or reduce iteration count.",
            }, sandbox)
        raw = result_path.read_text(encoding="utf-8") if result_path.exists() else ""
        if not raw.strip():
            err = (proc.stderr or proc.stdout or f"exit code {proc.returncode}").strip()
            return _with_sandbox_meta({
                "tool": "run_python",
                "ok": False,
                "error": err[:500],
                "recovery_hint": "Check script imports, memory usage, or stderr output.",
            }, sandbox)
        return _with_sandbox_meta(_format_subprocess_result(_json.loads(raw)), sandbox)
    except OSError as exc:
        if sandbox["backend"] != "bwrap" or exc.filename != sandbox["bwrap_path"]:
            raise
        return _sandbox_unavailable_result({
            **sandbox, "backend": "rejected", "bwrap_available": False,
            "error": "Could not start bubblewrap. Python did not run.",
        })
    finally:
        try:
            result_path.unlink(missing_ok=True)
        except Exception:
            pass
        if ephemeral:
            _shutil.rmtree(workspace, ignore_errors=True)
