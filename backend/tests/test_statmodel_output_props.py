import json
import random
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest

from shared.tools import shared as shared_mod

pytestmark = pytest.mark.skipif(
    not (Path(__file__).resolve().parents[1] / "data" / "warehouse-runtime.duckdb").exists()
    and not (Path(__file__).resolve().parents[1] / "data" / "warehouse.duckdb").exists(),
    reason="warehouse not present",
)


def _run(code):
    res = shared_mod.run_python.invoke({"code": code})
    return res


def _rendered(res):
    parts = []
    for key in ("result", "output", "out", "stdout"):
        v = res.get(key)
        if v is not None:
            parts.append(json.dumps(v) if not isinstance(v, str) else v)
    return " ".join(parts)


def test_worker_roundtrip_smoke():
    res = _run("out = 40 + 2")
    assert res.get("ok") is True, res


def test_prop_no_nonfinite_leak_any_shape():
    rng = random.Random(7)
    shapes = [
        "out = float('nan')",
        "out = float('inf')",
        "out = {'coef': float('nan'), 'n': 10}",
        "out = [{'est': float('nan'), 'ci_low': 0.1, 'ci_high': 0.2}]",
        "out = (float('nan'), 1.0)",
        "out = [[float('-inf')]]",
        "out = {'fit': {'params': [float('inf'), {'se': float('nan')}]}}",
        "out = [float('nan') if i % 3 == 0 else 1.0 for i in range(30)]",
    ]
    for code in shapes:
        res = _run(code)
        assert res.get("ok") is True, (code, res)
        text = json.dumps(res).lower()
        assert "nan" not in text and "infinity" not in text, f"non-finite leak for {code}: {text[:200]}"


def test_prop_finite_scalars_roundtrip():
    rng = random.Random(11)
    for _ in range(12):
        v = round(rng.uniform(-1e5, 1e5), 4)
        res = _run(f"out = {v}")
        assert res.get("ok") is True
        assert str(v) in json.dumps(res)


def test_prop_row_count_and_order_fidelity():
    rng = random.Random(17)
    keys = list(range(40))
    rng.shuffle(keys)
    code = "out = [{'n': k, 'est': 0.5} for k in " + repr(keys) + "]"
    res = _run(code)
    assert res.get("ok") is True
    payload = json.dumps(res)
    first = payload.find('"n": 0') if '"n": 0' in payload else payload.find(json.dumps(keys[0]))
    assert first != -1
    seq = [int(part.split(",")[0].split(":")[-1]) for part in payload.split('{"n": ')[1:41]]
    assert seq == keys, f"row order not preserved: {seq[:6]} vs {keys[:6]}"


def test_prop_ci_rows_keep_all_fields_finite_or_null():
    code = (
        "rows = [{'est': 0.32, 'ci_low': 0.1, 'ci_high': 0.5, 'n': 420},"
        " {'est': float('nan'), 'ci_low': 0.2, 'ci_high': 0.6, 'n': 118}]\n"
        "out = rows"
    )
    res = _run(code)
    assert res.get("ok") is True
    text = json.dumps(res)
    assert '"n": 420' in text or '"n":420' in text
    assert "nan" not in text.lower()


def test_prop_determinism_same_code_same_render():
    code = "out = {'coef': [1.5, 2.5], 'n': 30, 'rmse': 0.9812}"
    a = json.dumps(_run(code), sort_keys=True)
    b = json.dumps(_run(code), sort_keys=True)
    assert a == b


def test_prop_large_output_bounded():
    res = _run("out = {'k' + str(i): i * 1.1 for i in range(3000)}")
    assert res.get("ok") is True
    assert len(json.dumps(res)) < 40000
