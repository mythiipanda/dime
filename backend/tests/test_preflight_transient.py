import sys
import urllib.error
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import refresh_warehouse as rw


def test_flaky_host_eventually_passes(monkeypatch):
    calls = {"n": 0}

    def flaky(req, timeout=None):
        calls["n"] += 1
        if calls["n"] < 3:
            raise TimeoutError("intermittent")
        return None

    monkeypatch.setattr("urllib.request.urlopen", flaky)
    monkeypatch.setattr("time.sleep", lambda s: None)
    assert rw.preflight_upstream_hosts(["flaky.example"], timeout_s=0.01) == []
    assert calls["n"] == 3


def test_hard_blocked_host_still_refused(monkeypatch):
    def dead(req, timeout=None):
        raise ConnectionError("refused")

    monkeypatch.setattr("urllib.request.urlopen", dead)
    monkeypatch.setattr("time.sleep", lambda s: None)
    assert rw.preflight_upstream_hosts(["dead.example"], timeout_s=0.01) == [
        "dead.example"]


def test_http_error_counts_reachable(monkeypatch):
    def errors(req, timeout=None):
        raise urllib.error.HTTPError(req.full_url, 502, "bad gateway", {}, None)

    monkeypatch.setattr("urllib.request.urlopen", errors)
    assert rw.preflight_upstream_hosts(["flap.example"], timeout_s=0.01) == []
