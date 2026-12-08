import os
import shutil
from pathlib import Path
from typing import Mapping

SANDBOX_ENV = "DIME_PY_SANDBOX"
SANDBOX_MODES = ("auto", "required", "off")
DEFAULT_SANDBOX_MODE = "auto"
BWRAP_SANDBOX_UID = "65534"
BWRAP_SANDBOX_GID = "65534"

RLIMIT_ENV_KEYS = (
    "DIME_PY_RLIMIT_CPU_S",
    "DIME_PY_RLIMIT_MEMORY_MB",
    "DIME_PY_RLIMIT_FSIZE_MB",
    "DIME_PY_RLIMIT_NPROC",
    "DIME_PY_RLIMIT_NOFILE",
)


def sandbox_config(environ: Mapping[str, str] | None = None) -> dict[str, object]:
    values = os.environ if environ is None else environ
    raw_mode = values.get(SANDBOX_ENV)
    requested = DEFAULT_SANDBOX_MODE if raw_mode is None else raw_mode.strip().lower()
    bwrap = shutil.which("bwrap")
    if requested not in SANDBOX_MODES:
        return {
            "requested": requested,
            "backend": "rejected",
            "bwrap_available": bool(bwrap),
            "ok": False,
            "error": (
                f"invalid {SANDBOX_ENV} {requested!r}; expected exactly one of: "
                "auto, required, off"
            ),
        }
    if requested == "off":
        return {
            "requested": requested,
            "backend": "unconfined",
            "bwrap_available": bool(bwrap),
            "ok": True,
            "error": None,
        }
    if bwrap:
        return {
            "requested": requested,
            "backend": "bwrap",
            "bwrap_available": True,
            "ok": True,
            "error": None,
        }
    if requested == "required":
        return {
            "requested": requested,
            "backend": "rejected",
            "bwrap_available": False,
            "ok": False,
            "error": (
                "run_python sandbox mode is required but bubblewrap (bwrap) "
                "is unavailable on this host"
            ),
        }
    return {
        "requested": requested,
        "backend": "unconfined",
        "bwrap_available": False,
        "ok": True,
        "error": None,
    }


def sandbox_public_state(config: Mapping[str, object]) -> dict[str, object]:
    return {
        "requested": config["requested"],
        "backend": config["backend"],
        "bwrap_available": config["bwrap_available"],
    }


def sandbox_unavailable_result(config: Mapping[str, object]) -> dict[str, object]:
    return {
        "tool": "run_python",
        "ok": False,
        "error": str(config["error"]),
        "recovery_hint": (
            "Install bubblewrap on the host, or explicitly set "
            f"{SANDBOX_ENV}=auto to degrade to unconfined execution or "
            f"{SANDBOX_ENV}=off to disable sandboxing."
        ),
        "meta": {"python_sandbox": sandbox_public_state(config)},
    }


def bwrap_python_command(
        bwrap_path: str,
        python_executable: str,
        script: str,
        workspace: Path,
        db_path: Path,
        env: Mapping[str, str],
        ) -> list[str]:
    command = [
        bwrap_path,
        "--unshare-all",
        "--die-with-parent",
        "--new-session",
        "--cap-drop", "ALL",
        "--uid", BWRAP_SANDBOX_UID,
        "--gid", BWRAP_SANDBOX_GID,
        "--ro-bind", "/", "/",
        "--proc", "/proc",
        "--dev", "/dev",
        "--tmpfs", "/tmp",
        "--bind", str(workspace), str(workspace),
        "--ro-bind", str(db_path), str(db_path),
        "--chdir", str(workspace),
        "--clearenv",
    ]
    for key in sorted(env):
        command.extend(["--setenv", key, env[key]])
    command.extend(["--", python_executable, "-B", "-c", script])
    return command


def python_command(
        python_executable: str,
        script: str,
        workspace: Path,
        db_path: Path,
        env: Mapping[str, str],
        config: Mapping[str, object],
        ) -> list[str]:
    direct = [python_executable, "-B", "-c", script]
    if config.get("backend") != "bwrap":
        return direct
    bwrap_path = shutil.which("bwrap")
    if not bwrap_path:
        return direct
    return bwrap_python_command(
        bwrap_path,
        python_executable,
        script,
        workspace,
        db_path,
        env,
    )
