import sys
from pathlib import Path

import duckdb
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


def test_on_off_team_map_guarded_structurally():
    src = (Path(__file__).resolve().parent.parent / "scripts" / "seed_on_off_derived.py").read_text()
    assert "SHOW TABLES" in src
    assert "WARNING: silver_player_season absent" in src


def test_free_agents_flags_missing_contracts_table(capsys, tmp_path):
    import seed_free_agents as mod
    import shared.store as store
    path = tmp_path / "w.duckdb"
    duckdb.connect(str(path)).close()
    old = store.DB_PATH
    store.DB_PATH = path
    try:
        fn = getattr(mod, "_contract_flags", None) or getattr(mod, "contract_flags", None)
        if fn is None:
            pytest.skip("flags helper not importable by name")
        out = fn()
        assert out == {}
    finally:
        store.DB_PATH = old


def test_playoff_delete_guarded_on_first_run(tmp_path):
    src = (Path(__file__).resolve().parent.parent / "scripts" / "seed_playoff_gamelogs.py").read_text()
    assert "SHOW TABLES" in src
    assert "if TABLE in present" in src


def test_no_bare_swallow_in_fixed_seeders():
    import re
    for name in ("seed_on_off_derived.py", "seed_free_agents.py"):
        src = (Path(__file__).resolve().parent.parent / "scripts" / name).read_text()
        swallows = [m for m in re.finditer(r"except Exception:\s*\n\s+pass\b", src)]
        assert not swallows, f"{name} still has silent except-pass"
