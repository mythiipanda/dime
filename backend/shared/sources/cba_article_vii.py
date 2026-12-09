import math as _math

CAP_LINE_KEYS = ("cap", "tax", "apron1", "apron2")
EXCEPTION_KEYS = ("ntmle", "tmle", "bae", "room_exception")
CBA_ARTICLE_VII_SEASONS = ("2023-24", "2024-25", "2025-26", "2026-27")
NTMLE_CAP_RATE = 0.0912
BAE_CAP_RATE = 0.0332
ROOM_EXCEPTION_CAP_RATE = 0.05678
TRADE_CASH_CAP_RATE = 0.0515
TMLE_BASE_AMOUNT = 5_000_000
TMLE_BASE_SEASON = "2023-24"
CBA_ARTICLE_VII_FORMULA_SOURCE = {
    "label": "2023 NBA/NBPA Collective Bargaining Agreement, Article VII Sections 2, 6, and 8",
    "url": "https://ak-static.cms.nba.com/wp-content/uploads/sites/4/2024/06/2023-NBA-Collective-Bargaining-Agreement-Final.pdf",
    "exception_rules": {
        "ntmle": "Art. VII §6(e)(1): 9.12% of the Salary Cap",
        "tmle": "Art. VII §6(f)(1): $5 million scaled by Salary Cap growth from 2023-24",
        "bae": "Art. VII §6(d)(1): 3.32% of the Salary Cap",
        "room_exception": "Art. VII §6(g)(1): 5.678% of the Salary Cap",
    },
    "transaction_rules": {
        "trade_cash": "Art. VII §8(a): cash paid and cash received are separate league-year ledgers, each capped at 5.15% of the Salary Cap",
    },
    "published_amounts": "NBA Communications releases publish the cap, tax, apron, non-taxpayer mid-level, taxpayer mid-level, and room exception amounts",
    "bae_amount_basis": "BAE amounts are verified by the Art. VII §6(d)(1) computation at 3.32% of the Salary Cap",
    "stored_precision": "league-released operational amounts at $1,000 precision; formula verification uses half-up rounding to that precision",
}
CBA_ARTICLE_VII = {
    "2023-24": {
        "cap": 136_021_000,
        "tax": 165_294_000,
        "apron1": 172_346_000,
        "apron2": 182_794_000,
        "ntmle": 12_405_000,
        "tmle": 5_000_000,
        "bae": 4_516_000,
        "room_exception": 7_723_000,
        "release_url": "https://pr.nba.com/nba-salary-cap-for-2023-24-season-set-at-136-021-million/",
    },
    "2024-25": {
        "cap": 140_588_000,
        "tax": 170_814_000,
        "apron1": 178_132_000,
        "apron2": 188_931_000,
        "ntmle": 12_822_000,
        "tmle": 5_168_000,
        "bae": 4_668_000,
        "room_exception": 7_983_000,
        "release_url": "https://pr.nba.com/2024-25-nba-season-salary-cap/",
    },
    "2025-26": {
        "cap": 154_647_000,
        "tax": 187_895_000,
        "apron1": 195_945_000,
        "apron2": 207_824_000,
        "ntmle": 14_104_000,
        "tmle": 5_685_000,
        "bae": 5_134_000,
        "room_exception": 8_781_000,
        "release_url": "https://pr.nba.com/nba-salary-cap-2025-26-season/",
    },
    "2026-27": {
        "cap": 164_961_000,
        "tax": 200_428_000,
        "apron1": 209_015_000,
        "apron2": 221_686_000,
        "ntmle": 15_044_000,
        "tmle": 6_064_000,
        "bae": 5_477_000,
        "room_exception": 9_366_000,
        "release_url": "https://pr.nba.com/2026-27-salary-cap/",
    },
}


def _round_half_up_thousands(value: float) -> int:
    return int(_math.floor(value / 1000 + 0.5) * 1000)


def validate_cba_article_vii(table: dict | None = None) -> list[str]:
    source = CBA_ARTICLE_VII if table is None else table
    problems: list[str] = []
    base = source.get(TMLE_BASE_SEASON)
    base_cap = base.get("cap") if isinstance(base, dict) else None
    for season in CBA_ARTICLE_VII_SEASONS:
        row = source.get(season)
        if not isinstance(row, dict):
            problems.append(f"{season}: missing Article VII entry")
            continue
        incomplete = False
        for key in CAP_LINE_KEYS + EXCEPTION_KEYS:
            value = row.get(key)
            if not isinstance(value, int) or value <= 0:
                problems.append(f"{season}: {key} missing or non-positive")
                incomplete = True
        if incomplete:
            continue
        cap, tax, apron1, apron2 = (row[key] for key in CAP_LINE_KEYS)
        if not (cap < tax <= apron1 < apron2):
            problems.append(
                f"{season}: violates cap < tax <= apron1 < apron2 ordering")
        if row["ntmle"] != _round_half_up_thousands(cap * NTMLE_CAP_RATE):
            problems.append(
                f"{season}: ntmle disagrees with Art. VII §6(e)(1) 9.12% of cap")
        if row["bae"] != _round_half_up_thousands(cap * BAE_CAP_RATE):
            problems.append(
                f"{season}: bae disagrees with Art. VII §6(d)(1) 3.32% of cap")
        if row["room_exception"] != _round_half_up_thousands(cap * ROOM_EXCEPTION_CAP_RATE):
            problems.append(
                f"{season}: room exception disagrees with Art. VII §6(g)(1) 5.678% of cap")
        if isinstance(base_cap, int) and base_cap > 0:
            expected_tmle = _round_half_up_thousands(TMLE_BASE_AMOUNT * cap / base_cap)
            if row["tmle"] != expected_tmle:
                problems.append(
                    f"{season}: tmle disagrees with Art. VII §6(f)(1) cap-growth scaling")
    return problems


_VALIDATION_PROBLEMS = validate_cba_article_vii()
if _VALIDATION_PROBLEMS:
    raise RuntimeError(
        "CBA Article VII constants failed validation: "
        + "; ".join(_VALIDATION_PROBLEMS))


def cba_article_vii_entry(season: str) -> dict:
    key = str(season or "").strip()
    if key not in CBA_ARTICLE_VII:
        raise KeyError(f"CBA Article VII constants unavailable for {key or 'unknown season'}")
    return dict(CBA_ARTICLE_VII[key])


def cba_cap_lines(season: str) -> dict[str, int]:
    row = cba_article_vii_entry(season)
    return {key: int(row[key]) for key in CAP_LINE_KEYS}


def cba_exception_amounts(season: str) -> dict[str, int]:
    row = cba_article_vii_entry(season)
    return {key: int(row[key]) for key in EXCEPTION_KEYS}


def cba_article_vii_provenance(season: str) -> dict:
    row = cba_article_vii_entry(season)
    return {
        "season": season,
        "release_url": row["release_url"],
        "formula_source": dict(CBA_ARTICLE_VII_FORMULA_SOURCE),
    }
