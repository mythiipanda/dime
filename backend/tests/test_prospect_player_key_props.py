import sys
from pathlib import Path

import polars as pl
import pytest
from hypothesis import HealthCheck, given, settings, strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from shared.contracts import normalize_name
from shared.store.queries import with_player_key

OBSERVED_MISMATCH_CASES = [
    ("Paul McNeil, Jr.", "Paul McNeil Jr.", "paulmcneil"),
    ("Paul McNeil, Jr.", "Paul McNeil Jr", "paulmcneil"),
    ("Patrick Ngongba II", "Patrick Ngongba", "patrickngongba"),
    ("Jason Crowe Jr.", "Jason Crowe Jr", "jasoncrowe"),
    ("Jason Crowe Jr.", "Jason Crowe", "jasoncrowe"),
]


@pytest.mark.parametrize("a,b,expected", OBSERVED_MISMATCH_CASES)
def test_observed_board_stats_mismatches_join(a, b, expected):
    assert normalize_name(a) == expected
    assert normalize_name(b) == expected


UNICODE_AND_LONG_NAME_CASES = [
    (
        "Miloš Älvaro Jovanović",
        "Milos Alvaro Jovanovic",
        "milosalvarojovanovic",
    ),
    (
        "P.J. Ångström-Ünïcode",
        "PJ Angstrom Unicode",
        "pjangstromunicode",
    ),
    (
        "Áleksándër Maxímílíán Constantínópoulous Van der Bérg Xavíer Théodore Rémoncourt",
        "Aleksander Maximilian Constantinopoulous Van der Berg Xavier Theodore Remoncourt",
        "aleksandermaximilianconstantinopoulousvanderbergxaviertheodoreremoncourt",
    ),
]


@pytest.mark.parametrize("a,b,expected", UNICODE_AND_LONG_NAME_CASES)
def test_unicode_and_long_names_normalize_to_explicit_keys(a, b, expected):
    assert normalize_name(a) == expected
    assert normalize_name(b) == expected


def test_distinct_names_do_not_collapse():
    assert normalize_name("Cameron Williams") != normalize_name("Cameron Thomas")
    assert normalize_name("Joseph Tugler") != normalize_name("JoJo Tugler")


names = st.text(alphabet="abcdefghijklmnopqrstuvwxyz ", min_size=3, max_size=30)
suffixes = st.sampled_from(["", " Jr.", " Jr", ", Jr.", " II", " III", " Sr.", " iv"])


@given(base=names, suffix=suffixes, other_suffix=suffixes)
@settings(max_examples=80, suppress_health_check=[HealthCheck.too_slow])
def test_suffix_decoration_invariant(base, suffix, other_suffix):
    base = base.strip()
    if not base or base.split()[-1].lower() in {"jr", "sr", "ii", "iii", "iv", "v"}:
        return
    assert normalize_name(base + suffix) == normalize_name(base + other_suffix)


@given(name=names)
@settings(max_examples=60)
def test_key_deterministic_and_idempotent(name):
    once = normalize_name(name)
    assert once == normalize_name(name)
    assert once == normalize_name(once)


def test_with_player_key_adds_column():
    frame = pl.DataFrame({"PLAYER_NAME": ["Paul McNeil, Jr.", "Cameron Williams"], "PTS": [10.0, 12.0]})
    out = with_player_key(frame)
    assert "PLAYER_KEY" in out.columns
    assert out["PLAYER_KEY"].to_list() == ["paulmcneil", "cameronwilliams"]
    assert out["PLAYER_NAME"].to_list() == frame["PLAYER_NAME"].to_list()


def test_with_player_key_passthrough_without_name_column():
    frame = pl.DataFrame({"X": [1]})
    assert with_player_key(frame).columns == ["X"]


def test_with_player_key_does_not_overwrite():
    frame = pl.DataFrame({"PLAYER_NAME": ["A B"], "PLAYER_KEY": ["preset"]})
    assert with_player_key(frame)["PLAYER_KEY"].to_list() == ["preset"]
