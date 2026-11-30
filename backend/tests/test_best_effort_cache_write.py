import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import polars as pl

from shared.tools import _core
from shared.sources.base import FetchMeta, FetchResult


def _live(rows):
    return FetchResult(
        frame=pl.DataFrame(rows),
        meta=FetchMeta(source="synthetic_live", season="2025-26"),
        ok=True,
    )


def test_save_failure_still_serves_live_rows(monkeypatch):
    rows = [{"PTS": 30, "PLAYER": "X"}]
    monkeypatch.setattr(_core, "season_static", lambda season: False)
    monkeypatch.setattr(_core.store, "save_frame",
                        lambda *a, **k: (_ for _ in ()).throw(
                            PermissionError("canonical benchmark warehouse is immutable")))
    monkeypatch.setattr(_core, "_bound_warehouse_read",
                        lambda *a, **k: (_ for _ in ()).throw(
                            AssertionError("warehouse read must not run after a failed save")))
    out, meta = _core._live_result(
        "silver_fake", "_season = ?", ["2025-26"], 200, _live(rows), False, "2025-26", "team:x")
    assert len(out) == 1
    assert out[0]["PTS"] == 30
    assert out[0]["PLAYER"] == "X"
    assert meta["source"] == "synthetic_live"


def test_successful_save_still_reads_back_through_cache(monkeypatch):
    rows = [{"PTS": 30}]
    calls = []
    monkeypatch.setattr(_core, "season_static", lambda season: False)
    monkeypatch.setattr(_core.store, "save_frame", lambda *a, **k: calls.append(a) or 1)
    cached = pl.DataFrame(rows)
    monkeypatch.setattr(_core, "_bound_warehouse_read", lambda *a, **k: (cached, {"warehouse_id": "w"}))
    out, meta = _core._live_result(
        "silver_fake", "_season = ?", ["2025-26"], 200, _live(rows), False, "2025-26", "team:x")
    assert calls, "save_frame never attempted"
    assert out == rows
    assert meta.get("cached") is False
