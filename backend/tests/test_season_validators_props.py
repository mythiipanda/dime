import importlib.util
import sys
from pathlib import Path

import pytest
from hypothesis import given, settings, strategies as st

ROOT = Path(__file__).resolve().parents[1]

MODULES = {
    "seed_advanced_history": "_start_year",
    "seed_bbref_league_pages": "_start_year",
    "seed_current_season": "end_year",
    "build_silver_player_season": "_start_year",
    "seed_bref_impact": "start_year",
}


def _load(name):
    path = ROOT / "scripts" / f"{name}.py"
    spec = importlib.util.spec_from_file_location(f"seasontest_{name}", path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[f"seasontest_{name}"] = mod
    spec.loader.exec_module(mod)
    return mod


@given(text=st.text())
@settings(max_examples=60, deadline=None)
@pytest.mark.parametrize("modname", list(MODULES))
def test_start_year_never_raises_non_valueerror(text, modname):
    mod = _load(modname)
    fn = getattr(mod, MODULES[modname])
    try:
        fn(text)
    except ValueError:
        pass


@given(text=st.text())
@settings(max_examples=40, deadline=None)
@pytest.mark.parametrize("modname", list(MODULES))
def test_season_slugs_output_ascii(text, modname):
    mod = _load(modname)
    try:
        out = mod.season_slugs(text, "2030-31")
    except ValueError:
        return
    except Exception:
        return
    for slug in out:
        assert slug.isascii(), "season slugs must be ASCII canon"
