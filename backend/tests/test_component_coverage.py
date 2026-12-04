from backend.shared.tools.league.cap_projection_output import _component_coverage


def _effects_proxy():
    return [{"kind": "waive_signing", "exactness": "proxy", "delta": 1000}]


def test_dead_money_true_zero_no_rows():
    base = {"dead_money_detail": []}
    coverage = _component_coverage(base, [], {"unknown_count": 0, "total": 5000000, "meta": {}})
    dead = coverage["dead_money"]
    assert dead["status"] == "complete"
    assert dead["true_zero"] is True
    assert "no dead-money" in dead["detail"]


def test_dead_money_complete_with_rows():
    base = {"dead_money_detail": [{"player": "X", "salary": 2000000}]}
    coverage = _component_coverage(base, [], {"unknown_count": 0, "total": 0, "meta": {}})
    dead = coverage["dead_money"]
    assert dead["status"] == "complete"
    assert dead["true_zero"] is False
    assert dead["detail"] is None


def test_dead_money_incomplete_unknown_amount_rows():
    base = {"dead_money_detail": [{"player": "X", "salary": None},
                                  {"player": "Y", "salary": 1000, "amount_unknown": True}]}
    coverage = _component_coverage(base, [], {"unknown_count": 0, "total": 0, "meta": {}})
    dead = coverage["dead_money"]
    assert dead["status"] == "incomplete"
    assert dead["true_zero"] is False
    assert "2 dead-money row(s) with unknown amounts" in dead["detail"]


def test_dead_money_incomplete_proxy_waive():
    base = {"dead_money_detail": [{"player": "X", "salary": 1000}]}
    coverage = _component_coverage(base, _effects_proxy(), {"unknown_count": 0, "total": 0, "meta": {}})
    dead = coverage["dead_money"]
    assert dead["status"] == "incomplete"
    assert "proxy" in dead["detail"]


def test_cap_holds_true_zero():
    coverage = _component_coverage({"dead_money_detail": []}, [],
                                   {"unknown_count": 0, "total": 0, "meta": {}})
    holds = coverage["cap_holds"]
    assert holds["status"] == "complete"
    assert holds["true_zero"] is True
    assert "no active cap holds" in holds["detail"]


def test_cap_holds_complete_nonzero():
    coverage = _component_coverage({"dead_money_detail": []}, [],
                                   {"unknown_count": 0, "total": 8000000, "meta": {}})
    holds = coverage["cap_holds"]
    assert holds["status"] == "complete"
    assert holds["true_zero"] is False


def test_cap_holds_incomplete_unknown_count():
    coverage = _component_coverage({"dead_money_detail": []}, [],
                                   {"unknown_count": 3, "total": 1000, "meta": {}})
    holds = coverage["cap_holds"]
    assert holds["status"] == "incomplete"
    assert "3 hold(s) with unknown amounts" in holds["detail"]


def test_cap_holds_incomplete_error():
    coverage = _component_coverage({"dead_money_detail": []}, [],
                                   {"unknown_count": 0, "total": 0, "meta": {"derivation_status": "error"}})
    assert coverage["cap_holds"]["status"] == "incomplete"
    assert "errored" in coverage["cap_holds"]["detail"]


def test_zero_amount_rows_are_true_zero_not_incomplete():
    base = {"dead_money_detail": [{"player": "X", "salary": 0}]}
    coverage = _component_coverage(base, [], {"unknown_count": 0, "total": 0, "meta": {}})
    dead = coverage["dead_money"]
    assert dead["status"] == "complete"
    assert dead["true_zero"] is True


def test_default_components_complete():
    coverage = _component_coverage({"dead_money_detail": []}, [], {"unknown_count": 0, "total": 0, "meta": {}})
    for name in ("committed", "roster_payroll", "pending_option", "incomplete_roster_charges"):
        assert coverage[name]["status"] == "complete"
