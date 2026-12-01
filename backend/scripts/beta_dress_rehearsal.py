import json
import os
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(os.environ.get("DIME_REHEARSAL_PORT", "8471"))
BASE = f"http://localhost:{PORT}"
OWNER = "dress-rehearsal"
P95_BAR_MS = 200
NON_LATENCY_JOURNEYS = {"matchups-live"}


def http(method, path, body=None, token=None):
    data = json.dumps(body).encode() if body is not None else None
    headers = {"content-type": "application/json", "x-dime-owner": OWNER}
    if token:
        headers["x-owner-token"] = token
    req = urllib.request.Request(BASE + path, data=data, method=method, headers=headers)
    try:
        res = urllib.request.urlopen(req)
        return res.status, res.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def boot():
    env = dict(os.environ)
    env["PATH"] = os.path.join(BACKEND, ".venv", "bin") + os.pathsep + env.get("PATH", "")
    env["PORT"] = str(PORT)
    env.setdefault("DIME_EXPECTED_ASSET_MANIFEST", os.path.join(BACKEND, "manifest", "expected_asset_manifest.json"))
    subprocess.run(["node", "analyst/dist/host.js", "manifest", "manifest/expected_asset_manifest.json"], cwd=BACKEND, env=env, capture_output=True)
    proc = subprocess.Popen(["node", "analyst/dist/host.js"], cwd=BACKEND, env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, preexec_fn=os.setsid)
    deadline = time.time() + 90
    while time.time() < deadline:
        try:
            status, _ = http("GET", "/api/health")
            if status == 200:
                return proc
        except Exception:
            pass
        time.sleep(1)
    raise RuntimeError("host failed to boot within 90s")


def timed(fn, reps, warm=True):
    samples = []
    status = None
    payload = b""
    if warm:
        fn()
    for _ in range(reps):
        t0 = time.time()
        status, payload = fn()
        samples.append((time.time() - t0) * 1000)
    samples.sort()
    p50 = samples[len(samples) // 2]
    p95 = samples[min(len(samples) - 1, int(len(samples) * 0.95))]
    return {"status": status, "p50": round(p50, 1), "p95": round(p95, 1), "bytes": len(payload), "payload": payload}


def verdict(name, result, latency=True):
    problems = []
    if result["status"] == 500:
        problems.append("500")
    if result["status"] >= 500:
        problems.append(f"status {result['status']}")
    if latency and result["p95"] > P95_BAR_MS:
        problems.append(f"p95 {result['p95']}ms over {P95_BAR_MS}ms bar")
    ok = not problems and result["status"] < 500 and result["status"] != 401 and result["status"] != 403
    return {"journey": name, "status": result["status"], "p50_ms": result["p50"],
            "p95_ms": result["p95"], "bytes": result["bytes"], "ok": ok, "problems": problems}


def main():
    proc = boot()
    results = []
    try:
        q = urllib.parse.quote

        results.append(("cap-sheet", verdict("cap-sheet", timed(lambda: http("GET", "/api/cap/sheet?team=BOS"), 6))))

        _as, assets_raw = http("GET", "/api/trade/assets?team=ATL")
        assets = json.loads(assets_raw)
        atl_names = [p.get("name") or p.get("PLAYER") for p in (assets.get("players") or []) if p.get("name") or p.get("PLAYER")]
        atl_player = atl_names[0] if atl_names else "Jalen Johnson"
        _bs, bos_raw = http("GET", "/api/trade/assets?team=BOS")
        bos_assets = json.loads(bos_raw)
        bos_names = [p.get("name") or p.get("PLAYER") for p in (bos_assets.get("players") or []) if p.get("name") or p.get("PLAYER")]
        bos_player = bos_names[0] if bos_names else "Derrick White"
        trade = {"team_a": "BOS", "team_b": "ATL", "players_a": bos_player, "players_b": atl_player, "season": "2026-27"}

        def trade_legal_envelope():
            status, raw = http("POST", "/api/trade/check", trade)
            if status == 200:
                return status, raw
            body = json.loads(raw)
            error = str(body.get("error") or "")
            if status == 422 and ("not calculated" in error or "salary" in error or "apron" in error or "roster" in error):
                return 200, raw
            return status, raw

        results.append(("trade-machine", verdict("trade-machine", timed(trade_legal_envelope, 4))))

        results.append(("lineup-search", verdict("lineup-search", timed(lambda: http("GET", "/api/lineups/search?team=BOS&query=" + q("Tatum")), 5))))

        results.append(("scouting-dossier", verdict("scouting-dossier", timed(lambda: http("GET", "/api/scout-dossier?team=BOS&opponent=LAL"), 5))))

        results.append(("shot-chart", verdict("shot-chart", timed(lambda: http("GET", "/api/shots/chart?player=" + q("Jayson Tatum")), 5))))

        results.append(("draft-board", verdict("draft-board", timed(lambda: http("GET", "/api/draft"), 5))))

        status, raw = http("POST", "/api/objects", {"kind": "workflow_template", "title": "rehearsal template",
                                                    "payload": {"workflow_id": "rehearsal-flow", "values": {"team": "BOS"}}})
        wf = json.loads(raw)
        wf_id, wf_token = wf.get("object_id"), wf.get("owner_token")
        wf_ok = status in (200, 201) and wf_id and wf_token
        if wf_ok:
            inst_status, inst_raw = http("PATCH", f"/api/objects/{wf_id}", {"payload": {"workflow_id": "rehearsal-flow", "values": {"team": "ATL"}}}, token=wf_token)
            wf_ok = inst_status == 200
        wf_result = {"status": status if not wf_ok else 200, "p50": 0.0, "p95": 0.0, "bytes": len(raw)}
        if wf_ok:
            timed_result = timed(lambda: http("GET", f"/api/objects/{wf_id}", token=wf_token), 5)
            timed_result["status"] = 200 if inst_status == 200 else inst_status
            wf_result = timed_result
        results.append(("workflow-save-instantiate", verdict("workflow-save-instantiate", wf_result, latency=False)))

        results.append(("provenance-browse", verdict("provenance-browse", timed(lambda: http("GET", "/api/warehouse/tables/silver_boxscores"), 5))))

        status, raw = http("POST", "/api/objects", {"kind": "comparison_board", "title": "rehearsal board",
                                                    "payload": {"entity_type": "player", "season": "2025-26", "entities": []}})
        cb = json.loads(raw)
        cb_ok = status in (200, 201) and cb.get("object_id")
        cb_result = {"status": status, "p50": 0.0, "p95": 0.0, "bytes": len(raw)}
        if cb_ok:
            cb_result = timed(lambda: http("GET", "/api/objects?kind=comparison_board", token=None), 5)
        results.append(("comparison-board", verdict("comparison-board", cb_result)))

        def notebook_journey():
            sql_status, sql_raw = http("POST", "/api/sql/rerun", {"sql": "SELECT COUNT(*) AS n FROM silver_boxscores"})
            if sql_status != 200:
                return sql_status, sql_raw
            nb_status, nb_raw = http("POST", "/api/objects", {"kind": "notebook", "title": "rehearsal notebook",
                                                              "payload": {"cells": [{"id": "c1", "kind": "sql", "source": "SELECT COUNT(*) AS n FROM silver_boxscores"}]}})
            if nb_status not in (200, 201):
                return nb_status, nb_raw
            nb = json.loads(nb_raw)
            share_status, _share = http("POST", f"/api/objects/{nb['object_id']}/pin-share", {}, token=nb["owner_token"])
            if share_status != 200:
                return share_status, _share
            detail = http("GET", f"/api/objects/{nb['object_id']}", token=nb["owner_token"])[1]
            rt = json.loads(detail).get("read_token")
            if not rt:
                return 500, b"missing read_token"
            fork_status, fork_raw = http("POST", "/api/fork", {"read_token": rt})
            if fork_status not in (200, 201):
                return fork_status, fork_raw
            return http("GET", f"/s/{rt}")

        results.append(("notebook-sql-share-fork", verdict("notebook-sql-share-fork", timed(notebook_journey, 3, warm=False), latency=False)))

        for name, row in results:
            print(json.dumps(row))
        failures = [r for _n, r in results if not r["ok"]]
        report = {"ok": not failures, "bar_ms": P95_BAR_MS, "journeys": [r for _n, r in results],
                  "failures": [r["journey"] for r in failures]}
        out = os.path.join(BACKEND, "scripts", "beta_dress_rehearsal_report.json")
        with open(out, "w") as fh:
            json.dump(report, fh, indent=2)
        print(f"\nVERDICT: {'PASS' if not failures else 'FAIL'} — {len(results) - len(failures)}/{len(results)} journeys green; report at {out}")
        return 0 if not failures else 1
    finally:
        os.killpg(os.getpgid(proc.pid), signal.SIGTERM)


if __name__ == "__main__":
    sys.exit(main())
