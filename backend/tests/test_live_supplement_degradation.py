import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from shared import contracts


def test_failed_fetch_warns_loudly_and_returns_empty(capsys, monkeypatch):
    class Boom:
        def __init__(self, *a, **k):
            raise RuntimeError("network down")

    import nba_api.stats.endpoints.commonallplayers as cap
    monkeypatch.setattr(cap, "CommonAllPlayers", Boom)
    out = contracts.live_player_supplement()
    assert out == [], "failure still degrades to empty — the seed must not die"
    err = capsys.readouterr().out
    assert "WARNING: live_player_supplement fetch failed" in err, (
        "degradation must be loud in refresh logs, never silent")
    assert "network down" in err, "the underlying error must be visible for diagnosis"


def test_clean_import_surface():
    assert callable(contracts.live_player_supplement)
