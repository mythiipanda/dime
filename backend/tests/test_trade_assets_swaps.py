from backend.analyst.direct_data import classify_pick_row


def canonical(x):
    table = {"Houston Rockets": "HOU", "HOU": "HOU", "BKN": "BKN", "CHA": "CHA", "OKC": "OKC"}
    return table.get(str(x).strip().upper(), str(x).strip().upper() or None)


def _row(**kw):
    base = {"year": 2027, "round": 1, "orig_team": "BKN", "protection": None,
            "conditional": False, "summary": "", "held_by": "BKN", "pooled": False}
    base.update(kw)
    return base


def test_outright_owner():
    out = classify_pick_row(_row(), "BKN", canonical)
    assert out["kind"] == "outright"
    assert out["role"] == "owner"
    assert out["ownership"] == "full"
    assert out["holders"] == ["BKN"]


def test_swap_holder_role():
    row = _row(summary="Brooklyn Nets' 2027 1st: theirs, but Houston Rockets can swap picks with them.",
               held_by="HOU")
    out = classify_pick_row(row, "HOU", canonical)
    assert out["kind"] == "swap"
    assert out["role"] == "swap_holder"
    assert out["ownership"] == "contingent"
    assert "not ownership" in out["detail"]


def test_swap_original_owner_included_subject_to_swap():
    row = _row(summary="Brooklyn Nets' 2027 1st: theirs, but Houston Rockets can swap picks with them.",
               held_by="HOU")
    out = classify_pick_row(row, "BKN", canonical)
    assert out is not None
    assert out["role"] == "owner_subject_to_swap"
    assert out["ownership"] == "contingent"
    assert "HOU" in out["detail"]


def test_swap_unrelated_team_excluded():
    row = _row(summary="Brooklyn Nets' 2027 1st: theirs, but Houston Rockets can swap picks with them.",
               held_by="HOU")
    assert classify_pick_row(row, "OKC", canonical) is None


def test_outright_traded_pick_excludes_original_team():
    row = _row(summary="Brooklyn Nets' 2027 1st: goes to Houston Rockets.", held_by="HOU")
    assert classify_pick_row(row, "BKN", canonical) is None
    out = classify_pick_row(row, "HOU", canonical)
    assert out["role"] == "owner"


def test_pool_member_role():
    row = _row(round=2, orig_team="ATL",
               summary="Atlanta Hawks' 2029 2nd: goes to Charlotte Hornets or Oklahoma City Thunder (part of a \"more/less favorable\" pool).",
               held_by="CHA;OKC", pooled=True)
    out = classify_pick_row(row, "CHA", canonical)
    assert out["kind"] == "pool"
    assert out["role"] == "pool_member"
    assert out["ownership"] == "contingent"
    assert out["holders"] == ["CHA", "OKC"]
    assert "2 pool recipients" in out["detail"]


def test_pool_excludes_non_member():
    row = _row(round=2, held_by="CHA;OKC", pooled=True, orig_team="ATL")
    assert classify_pick_row(row, "BKN", canonical) is None


def test_conditional_outright_is_contingent():
    out = classify_pick_row(_row(conditional=True), "BKN", canonical)
    assert out["ownership"] == "contingent"


def test_multi_holder_non_pool_still_owner_role():
    row = _row(held_by="CHA;OKC", pooled=False)
    out = classify_pick_row(row, "OKC", canonical)
    assert out["kind"] == "outright"
    assert out["ownership"] == "contingent"
