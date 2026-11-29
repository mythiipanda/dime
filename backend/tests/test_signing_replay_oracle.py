import pytest

from scripts.replay_signing_oracle import replay_signings

_CACHE = {}


def _results():
    if "rs" not in _CACHE:
        _CACHE["rs"] = replay_signings(json_out=True)
    return _CACHE["rs"]


@pytest.fixture(scope="module")
def results():
    return _results()


def test_signing_replay_coverage(results):
    assert len(results) >= 400, (
        "the oracle must replay the bulk of warehouse veteran signings across the replay window")


def test_validated_clean_share_floor(results):
    clean = sum(1 for r in results if r["validated"])
    share = clean / len(results)
    assert share >= 0.80, (
        f"clean-validation share {share:.2%} regressed below the 80% floor; "
        "a validator or data regression is hiding real legal signings")


def test_violation_count_never_grows(results):
    viol = sum(1 for r in results if r["violations"])
    assert viol <= 30, (
        f"violation count {viol} exceeds the documented residual ceiling of 30; "
        "cap-room-or-bust reconstruction limits and below-minimum prorated amounts "
        "are the only accepted classes")


def test_exact_exception_signings_validate(results):
    schroder = [r for r in results if r["player"] == "dennis-schroder"
                and r["season"] == "2023-24" and r["team"] == "TOR"]
    assert schroder, "the exact-NTMLE Schroeder signing must be replayed"
    assert schroder[0]["validated"], (
        "a signing at exactly the season NTMLE amount must validate through the "
        "exception path; failure here means the season-keyed constants broke")
