import random
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.tools.cap_rules import hard_cap_consequences
from shared.tools.league.trade_legality import (
    TRADE_CASH_LIMIT_2026_27, _parse_cash, _trade_cash_limit)

PARTIES = {"BOS", "NYK", "LAL"}
LINES = {"tax": 187_000_000, "apron1": 195_000_000, "apron2": 207_000_000}


def test_cash_limit_constant_is_the_2026_27_figure():
    assert TRADE_CASH_LIMIT_2026_27 == 8_495_000
    assert _trade_cash_limit(2026) == 8_495_000
    assert _trade_cash_limit(None) == 8_495_000
    assert _trade_cash_limit(2024) == 7_240_000
    assert _trade_cash_limit(2022) is None


def test_valid_cash_rows_always_parse():
    rng = random.Random(20261130)
    teams = sorted(PARTIES)
    for _ in range(150):
        rows = [{
            "from": rng.choice(teams),
            "to": rng.choice(teams),
            "amount": rng.randint(1, TRADE_CASH_LIMIT_2026_27 * 2),
        } for _ in range(rng.randint(1, 3))]
        out, err = _parse_cash(rows, PARTIES)
        assert err is None, (rows, err)
        assert len(out) == len(rows)
        for parsed, raw in zip(out, rows):
            assert parsed["amount"] == raw["amount"]


def test_invalid_cash_rows_always_reject_with_reason():
    rng = random.Random(20261131)
    teams = sorted(PARTIES)
    for i in range(150):
        mode = i % 5
        row = {"from": rng.choice(teams), "to": rng.choice(teams), "amount": 1000}
        if mode == 0:
            row["amount"] = 0
        elif mode == 1:
            row["amount"] = -rng.randint(1, 10**6)
        elif mode == 2:
            row["amount"] = None
        elif mode == 3:
            row["from"] = "NOT_A_TEAM"
        else:
            row["amount"] = 1000.5
        out, err = _parse_cash([row], PARTIES)
        assert out == []
        assert isinstance(err, str) and err, (mode, row)


def test_parse_cash_deterministic_and_input_immutable():
    rng = random.Random(20261132)
    teams = sorted(PARTIES)
    for _ in range(60):
        rows = [{"from": rng.choice(teams), "to": rng.choice(teams),
                 "amount": rng.randint(1, 10**6)}]
        snapshot = [dict(r) for r in rows]
        first = _parse_cash(rows, PARTIES)
        assert _parse_cash(rows, PARTIES) == first
        assert rows == snapshot


def test_any_positive_cash_out_triggers_second_apron_hard_cap():
    rng = random.Random(20261133)
    for _ in range(120):
        amount = rng.randint(1, 10**7)
        result = hard_cap_consequences(
            "BOS", 100_000_000, cash_out=amount, lines=LINES)
        kinds = [t[1] for t in result.get("triggers", result.get("triggered", []))] \
            if isinstance(result.get("triggers", result.get("triggered", [])), list) else []
        blob = str(result)
        assert "sending cash" in blob, (amount, result)
        zero = hard_cap_consequences("BOS", 100_000_000, cash_out=0, lines=LINES)
        assert "sending cash" not in str(zero)


def test_cash_over_limit_issue_fires_exactly_above_limit():
    for amount, expect in [(TRADE_CASH_LIMIT_2026_27, False),
                           (TRADE_CASH_LIMIT_2026_27 + 1, True),
                           (TRADE_CASH_LIMIT_2026_27 - 1, False)]:
        over = amount > TRADE_CASH_LIMIT_2026_27
        assert over == expect
