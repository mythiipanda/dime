import sys
from pathlib import Path

import hypothesis.strategies as st
from hypothesis import given, settings

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.sources.salaries import _parse_contracts

SEASONS = ["2026-27", "2027-28", "2028-29", "2029-30", "2030-31", "2031-32"]
HEADER = ("<thead><tr>" + "".join(
    f'<th data-stat="y{i+1}">{s}</th>' for i, s in enumerate(SEASONS))
    + "</tr></thead>")


def _page(rows_html: str) -> str:
    return ('<html><body><table id="contracts">' + HEADER
            + f"<tbody>{rows_html}</tbody></table></body></html>")


csk_value = st.one_of(
    st.integers(min_value=0, max_value=70_000_000).map(str),
    st.text("0123456789²³¹Ã©,.", max_size=8),
    st.just(""),
)

player_cell = st.fixed_dictionaries({
    "name": st.text("abcdefghABCDEFGH .'-", min_size=1, max_size=25),
    "slug": st.one_of(
        st.text("abcdefgh0123456789", min_size=4, max_size=9).map(lambda s: s + "01"),
        st.none()),
})


def _row_html(player, salaries, classes, guaranteed):
    if player["slug"] is None:
        pcell = f'<td data-stat="player">{player["name"]}</td>'
    else:
        pcell = (f'<td data-stat="player"><a href="/players/c/'
                 f'{player["slug"]}.html">{player["name"]}</a></td>')
    cells = [pcell]
    for i, csk in enumerate(salaries):
        cls = f' class="{classes[i]}"' if classes[i] else ""
        cells.append(f'<td data-stat="y{i+1}" csk="{csk}"{cls}>x</td>')
    if guaranteed is not None:
        cells.append(f'<td data-stat="remain_gtd" csk="{guaranteed}">g</td>')
    return "<tr>" + "".join(cells) + "</tr>"


@given(
    rows=st.lists(st.tuples(
        player_cell,
        st.lists(csk_value, min_size=6, max_size=6),
        st.lists(st.sampled_from(
            ["", "salary-pl", "salary-tm", "salary-et", "salary-eto"]),
            min_size=6, max_size=6),
        st.one_of(csk_value, st.none()),
    ), max_size=15),
)
@settings(max_examples=150, deadline=None)
def test_contracts_parse_never_crashes_on_cell_garbage(rows):
    html = _page("".join(_row_html(*r) for r in rows))
    season, out = _parse_contracts(html, "GSW")
    assert season == "2026-27"
    for o in out:
        kept_salaries = [v for k, v in o.items()
                         if k.startswith("SALARY_20") and v is not None]
        assert kept_salaries, "kept row with all-null season salaries"
        for v in kept_salaries:
            assert isinstance(v, int) and v >= 0


@given(
    rows=st.lists(st.tuples(
        player_cell,
        st.lists(st.integers(min_value=0, max_value=70_000_000).map(str),
                 min_size=6, max_size=6),
        st.lists(st.just(""), min_size=6, max_size=6),
        st.none(),
    ), min_size=1, max_size=15),
)
@settings(max_examples=100, deadline=None)
def test_contracts_parse_salary_fidelity(rows):
    html = _page("".join(_row_html(*r) for r in rows))
    season, out = _parse_contracts(html, "NYK")
    with_slug = [r for r in rows if r[0]["slug"] is not None]
    assert len(out) == len(with_slug)
    for o in out:
        cands = [r for r in with_slug if r[0]["slug"] == o["BREF_SLUG"]]
        assert cands
        for i, s in enumerate(SEASONS):
            key = "SALARY_" + s.replace("-", "_")
            assert any(o[key] == int(src[1][i]) for src in cands), \
                f"{key} fidelity"
        assert any(o["SALARY"] == int(src[1][0]) for src in cands)


@given(rows=st.lists(st.tuples(
    player_cell,
    st.lists(st.integers(min_value=0, max_value=70_000_000).map(str),
             min_size=6, max_size=6),
    st.lists(st.sampled_from(["salary-pl", "salary-tm", "salary-et"]),
             min_size=6, max_size=6),
    st.none(),
), min_size=1, max_size=10))
@settings(max_examples=100, deadline=None)
def test_contracts_parse_option_classes_map(rows):
    html = _page("".join(_row_html(*r) for r in rows))
    _, out = _parse_contracts(html, "BOS")
    expected = {"salary-pl": "player", "salary-tm": "team",
                "salary-et": "early-termination"}
    for o in out:
        cands = [r for r in rows
                 if r[0]["slug"] is not None and r[0]["slug"] == o["BREF_SLUG"]]
        assert cands
        for i, s in enumerate(SEASONS):
            key = "OPTION_" + s.replace("-", "_")
            assert any(o[key] == expected.get(src[2][i]) for src in cands), \
                f"{key}: {o[key]} matches no source row"


@given(rows=st.lists(st.tuples(
    player_cell,
    st.lists(st.just(""), min_size=6, max_size=6),
    st.lists(st.just(""), min_size=6, max_size=6),
    st.none(),
), max_size=10))
@settings(max_examples=60, deadline=None)
def test_all_empty_salary_rows_never_survive(rows):
    html = _page("".join(_row_html(*r) for r in rows))
    _, out = _parse_contracts(html, "LAL")
    assert out == []
