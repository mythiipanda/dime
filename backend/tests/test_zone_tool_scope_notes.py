import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def test_zone_tools_point_distance_bucket_asks_at_silver_zone_splits():
    import backend.shared.tools.zonedelta as zd
    import backend.shared.tools.phases as ph
    import backend.shared.tools.player.shot_profile as sp
    for mod, fname in ((zd, "get_zone_deltas"), (ph, "get_phase_shot_splits"),
                       (sp, "get_shot_zones")):
        fn = getattr(mod, fname)
        text = str(getattr(fn, "description", "") or getattr(fn, "__doc__", "") or "")
        assert "silver_zone_splits via sql_exec" in text, fname
        assert "distance bucket" in text, fname
