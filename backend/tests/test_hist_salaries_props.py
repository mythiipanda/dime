import io
import csv
import sys
from pathlib import Path

import hypothesis.strategies as st
from hypothesis import given, settings

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.sources.hist_salaries import (
    _fold,
    parse_rows,
    parse_spotrac_rows,
    team_abbr,
)

TEAM_NAMES = [
    "Atlanta Hawks", "Boston Celtics", "Charlotte Hornets", "Chicago Bulls",
    "Detroit Pistons", "Golden State Warriors", "Los Angeles Lakers",
    "Seattle SuperSonics", "Kansas City Kings", "Vancouver Grizzlies",
    "Washington Bullets", "New Orleans/Oklahoma City Hornets", "",
]


def _csv_text(header: list[str], rows: list[list[str]]) -> str:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(header)
    for r in rows:
        w.writerow(r)
    return buf.getvalue()


salary_row = st.fixed_dictionaries({
    "league": st.sampled_from(["NBA", "NBA", "NBA", "ABA", "nbA", ""]),
    "player_id": st.text("abcdefgh0123456789", max_size=10),
    "salary": st.one_of(
        st.integers(min_value=0, max_value=60_000_000).map(str),
        st.text(max_size=8),
    ),
    "season": st.text("0123456789-", max_size=7),
    "season_end": st.text("0123456789", max_size=4),
    "season_start": st.one_of(
        st.integers(min_value=1984, max_value=2021).map(str),
        st.text(max_size=5),
    ),
    "team": st.sampled_from(TEAM_NAMES),
})

spotrac_row = st.fixed_dictionaries({
    "Player": st.text("abcdefghABCDEFGH .'", max_size=20),
    "Team": st.sampled_from(["GSW", "LAL", "BOS", "", "NYK"]),
    "Year": st.one_of(
        st.integers(min_value=2016, max_value=2023).map(str),
        st.text(max_size=5),
    ),
    "Base Salary": st.one_of(
        st.integers(min_value=0, max_value=50_000_000).map(
            lambda n: f"${n:,}"),
        st.text(max_size=10),
    ),
})


@given(rows=st.lists(salary_row, max_size=30))
@settings(max_examples=100, deadline=None)
def test_parse_rows_never_crashes_and_preserves_valid_input(rows):
    header = ["league", "player_id", "salary", "season", "season_end",
              "season_start", "team"]
    text = _csv_text(header, [[r[h] for h in header] for r in rows])
    players = "player_id,name\n" + "".join(
        f"{r['player_id']},Player {r['player_id']}\n"
        for r in rows if r["player_id"])
    out = parse_rows(text, players)
    assert len(out) <= len(rows)
    for o in out:
        src = next(r for r in rows
                   if r["player_id"] == o["PLAYER_ID"]
                   and r["season_start"] == str(o["SEASON_YEAR"])
                   and r["league"] == "NBA"
                   and r["salary"] == str(o["SALARY"]))
        assert src["league"] == "NBA"
        assert int(src["salary"]) == o["SALARY"]
        assert int(src["season_start"]) == o["SEASON_YEAR"]


def _valid_salary_rows(rows):
    valid = []
    for r in rows:
        if r["league"] != "NBA":
            continue
        try:
            int(r["salary"])
            int(r["season_start"])
        except (TypeError, ValueError):
            continue
        valid.append(r)
    return valid


@given(rows=st.lists(salary_row, max_size=30))
@settings(max_examples=100, deadline=None)
def test_parse_rows_survivors_exactly_the_valid_rows(rows):
    header = ["league", "player_id", "salary", "season", "season_end",
              "season_start", "team"]
    text = _csv_text(header, [[r[h] for h in header] for r in rows])
    out = parse_rows(text, "player_id,name\n")
    valid = _valid_salary_rows(rows)
    assert len(out) == len(valid)
    for o in out:
        assert any(r["player_id"] == o["PLAYER_ID"]
                   and int(r["salary"]) == o["SALARY"]
                   and int(r["season_start"]) == o["SEASON_YEAR"]
                   for r in valid)


@given(year=st.integers(min_value=1984, max_value=2030))
@settings(max_examples=100)
def test_hornets_disambiguation_boundary(year):
    abbr = team_abbr("Charlotte Hornets", year)
    if year <= 2001:
        assert abbr == "CHO"
    else:
        assert abbr == "CHA"


@given(name=st.text(max_size=60))
@settings(max_examples=200)
def test_fold_idempotent_and_never_crashes(name):
    once = _fold(name)
    twice = _fold(once)
    assert once == twice
    assert isinstance(once, str)


@given(rows=st.lists(spotrac_row, max_size=30))
@settings(max_examples=100, deadline=None)
def test_spotrac_never_crashes_on_malformed_rows(rows):
    header = ["Player", "Team", "Year", "Base Salary"]
    text = _csv_text(header, [[r[h] for h in header] for r in rows])
    out = parse_spotrac_rows(text, {})
    assert isinstance(out, list)
    for o in out:
        assert o["SALARY"] >= 0
        assert o["SEASON_YEAR"] in (2019, 2020, 2021)


def _valid_spotrac_rows(rows):
    valid = []
    for r in rows:
        try:
            year = int(r["Year"])
        except (TypeError, ValueError):
            continue
        if year not in (2018, 2019, 2020):
            continue
        digits = "".join(c for c in (r["Base Salary"] or "")
                         if c in "0123456789")
        if not digits:
            continue
        valid.append((r, year, int(digits)))
    return valid


@given(rows=st.lists(spotrac_row, min_size=1, max_size=20))
@settings(max_examples=100, deadline=None)
def test_spotrac_valid_rows_survive_with_year_plus_one(rows):
    header = ["Player", "Team", "Year", "Base Salary"]
    text = _csv_text(header, [[r[h] for h in header] for r in rows])
    out = parse_spotrac_rows(text, {})
    valid = _valid_spotrac_rows(rows)
    assert len(out) == len(valid)
    for o in out:
        assert any(_fold(r["Player"]) == o["PLAYER_NAME"]
                   and year + 1 == o["SEASON_YEAR"]
                   and salary == o["SALARY"]
                   for r, year, salary in valid), \
            f"output row {o} has no valid source row"
