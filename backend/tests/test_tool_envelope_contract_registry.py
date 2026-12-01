import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from analyst.python_tools import catalogue


async def probe(item, kwargs):
    if getattr(item, "coroutine", None):
        return await item.ainvoke(kwargs)
    return item.invoke(kwargs)


def season_edge_kwargs(item, season):
    fields = getattr(item.args_schema, "model_fields", None) or {}
    if "season" not in fields:
        return None
    kwargs = {"season": season}
    for fname, f in fields.items():
        if fname == "season":
            continue
        if f.is_required():
            ann = str(f.annotation)
            if "str" in ann:
                kwargs[fname] = ""
            elif "int" in ann or "float" in ann:
                kwargs[fname] = 0
            else:
                return None
    return kwargs


def test_every_season_tool_returns_envelope_never_raises():
    violators = []
    probed = 0
    for name, item in catalogue().items():
        for bad in ("garbage", "2044-45", "1999-00"):
            kwargs = season_edge_kwargs(item, bad)
            if kwargs is None:
                continue
            probed += 1
            try:
                res = asyncio.run(asyncio.wait_for(probe(item, kwargs), timeout=30))
            except Exception as exc:
                violators.append(f"{name}@{bad}: raises {type(exc).__name__}")
                continue
            if not (isinstance(res, dict) and "ok" in res):
                violators.append(f"{name}@{bad}: no ok-envelope ({type(res).__name__})")
            elif res["ok"] is False and not (
                isinstance(res.get("error"), str) and res["error"]
            ):
                violators.append(f"{name}@{bad}: failure envelope missing readable error")
    assert probed >= 90, (
        f"registry probe coverage collapsed ({probed}) — the sweep stopped meaning anything"
    )
    assert not violators, (
        "tools must return honest error envelopes on invalid/uncovered seasons instead of "
        f"raising through the tool boundary (the search_shots class fixed in #1550): {violators}"
    )
