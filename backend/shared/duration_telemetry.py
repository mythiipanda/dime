import json
import os
import sys
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

SCHEMA_VERSION = 1
KINDS = {"suite", "test_file", "phase"}
STATUSES = {"passed", "failed"}


def iso_timestamp(epoch_ms):
    return datetime.fromtimestamp(epoch_ms / 1000, tz=timezone.utc).isoformat(
        timespec="milliseconds").replace("+00:00", "Z")


def duration_record(runner, kind, suite, subject, status, exit_code, started_at, duration_ms):
    if kind not in KINDS:
        raise ValueError(f"unknown duration telemetry kind {kind}")
    if status not in STATUSES:
        raise ValueError(f"unknown duration telemetry status {status}")
    if not isinstance(duration_ms, int) or duration_ms < 0:
        raise ValueError("duration_ms must be a non-negative integer")
    if exit_code is not None and not isinstance(exit_code, int):
        raise ValueError("exit_code must be an integer or null")
    for label, value in (("runner", runner), ("kind", kind), ("suite", suite),
                         ("status", status), ("started_at", started_at)):
        if not isinstance(value, str) or not value:
            raise ValueError(f"{label} must be a non-empty string")
    if subject is not None and not isinstance(subject, str):
        raise ValueError("subject must be a string or null")
    return {
        "runner": runner,
        "kind": kind,
        "suite": suite,
        "subject": subject,
        "status": status,
        "exit_code": exit_code,
        "started_at": started_at,
        "duration_ms": duration_ms,
    }


def append_duration_records(path, records):
    target = Path(path)
    existing = []
    if target.exists():
        payload = json.loads(target.read_text(encoding="utf-8"))
        if payload.get("schema_version") != SCHEMA_VERSION or not isinstance(payload.get("records"), list):
            raise ValueError(f"invalid duration telemetry artifact at {target}")
        existing = payload["records"]
    rows = existing + list(records)
    target.parent.mkdir(parents=True, exist_ok=True)
    payload = {"schema_version": SCHEMA_VERSION, "records": rows}
    temporary = target.with_name(f"{target.name}.{os.getpid()}.tmp")
    temporary.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    temporary.replace(target)
    return target


class DurationTelemetry:
    def __init__(self, path, runner, clock=time.perf_counter, wall_clock=time.time):
        self.path = Path(path) if path else None
        self.runner = runner
        self.clock = clock
        self.wall_clock = wall_clock
        self.records = []

    @contextmanager
    def measure(self, kind, suite, subject=None):
        started_at = iso_timestamp(int(self.wall_clock() * 1000 + 0.5))
        started = self.clock()
        status = "passed"
        exit_code = 0
        try:
            yield
        except BaseException as error:
            status = "failed"
            if isinstance(error, SystemExit):
                exit_code = error.code if isinstance(error.code, int) else 1
            else:
                returncode = getattr(error, "returncode", None)
                exit_code = returncode if isinstance(returncode, int) else None
            raise
        finally:
            duration_ms = max(0, int((self.clock() - started) * 1000 + 0.5))
            self.records.append(duration_record(
                self.runner, kind, suite, subject, status, exit_code, started_at, duration_ms))
            self.flush()

    def flush(self):
        if self.path is None or not self.records:
            return
        try:
            append_duration_records(self.path, self.records)
            self.records.clear()
        except (OSError, ValueError, json.JSONDecodeError) as error:
            print(f"duration telemetry write failed: {error}", file=sys.stderr)
