import contextlib
import io


from scripts.replay_trade_oracle import player_season_salary, replay

DOCUMENTED_RESIDUAL_GROUPS = {
    "Trade 2023019", "Trade 2023033", "Trade 2024027", "Trade 2024028",
    "Trade 2024037", "Trade 2025001", "Trade 2025012", "Trade 2025029",
    "Trade 2025033", "Trade 2025039", "Trade 2026000", "Trade 2026001",
    "Trade 2026007",
    "Trade 2023008", "Trade 2025028",
    "Trade 2026006", "Trade 2026008", "Trade 2026010",
}

_CACHE = None


def _results():
    global _CACHE
    if _CACHE is None:
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            _CACHE = replay(json_out=False)
    return _CACHE


def test_player_season_salary_matches_contract_name_variants_for_trades():
    rows = [
        {"name": "AJ Lawson", "team": "TOR", "salary": 1234567, "two_way": False, "pid": 999},
        {"name": "Nicolas Claxton", "team": "CHI", "salary": 23320738, "two_way": False, "pid": None},
        {"name": "Cameron Whitmore", "team": "WAS", "salary": 5458643, "two_way": False, "pid": None},
    ]
    contracts = {2026: {999: rows}}
    cases = [
        ("a-j-lawson", "TOR", 1234567),
        ("nic-claxton", "CHI", 23320738),
        ("cam-whitmore", "WAS", 5458643),
    ]
    for slug, team, salary in cases:
        assert player_season_salary(contracts, 2026, None, team, slug) == (None, "missing_contract_row")
        assert player_season_salary(contracts, 2026, None, team, slug,
                                    allow_name_variants=True) == (salary, None)


def test_replay_violations_are_only_documented_residuals():
    results = _results()
    violating = {r["group"] for r in results if r["violations"]}
    unexpected = violating - DOCUMENTED_RESIDUAL_GROUPS
    assert not unexpected, (
        "real executed trades are legal by definition: new unexplained "
        f"violations in {sorted(unexpected)} mean a validator or data regression")


def test_documented_residuals_do_not_grow():
    results = _results()
    violating = {r["group"] for r in results if r["violations"]}
    assert len(violating) <= len(DOCUMENTED_RESIDUAL_GROUPS), (
        f"violation count grew beyond the documented residual set: {sorted(violating)}")


def test_famous_trades_validate_clean():
    results = _results()
    by_group = {r["group"]: r for r in results}
    harden = by_group["Trade 2023021"]
    assert not harden["violations"], (
        "the 2023-11 Harden-to-LAC trade is legal real history and must "
        f"validate clean through the matching arithmetic: {harden['violations']}")
    butler = by_group["Trade 2024031"]
    assert not butler["violations"], (
        "the 2025-02 Butler-to-GSW multi-team trade must validate clean: "
        f"{butler['violations']}")


def test_replay_covers_four_seasons():
    results = _results()
    seasons = {r["season"] for r in results}
    assert {"2023-24", "2024-25", "2025-26", "2026-27"} <= seasons, (
        f"replay must cover all four seasons: {sorted(seasons)}")
    assert len(results) >= 150, "trade-group coverage regressed"


def test_minimum_exception_explains_only_the_unmatched_salary():
    cases = [(r["teams"][e["team"]], e) for r in _results() for e in r["explained"]
             if "minimum-salary" in e["how"]]
    assert cases
    for team, explanation in cases:
        assert team["players_in"] and not team["players_out"]
        assert team["in_total"] == team["tpe_used"] == 0
        assert explanation["shortfall"] == team["min_exception_in"] - team["allowed"] > 0


def test_tpe_room_minimum_explanations_fire():
    results = _results()
    explained = sum(len(r["explained"]) for r in results)
    assert explained >= 9, (
        "TPE/cap-room/minimum-exception reconstruction stopped explaining "
        "real absorption mechanisms — the oracle harness itself regressed")
