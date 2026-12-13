import difflib
import re
from typing import Iterable


_CATALOG_PREFIXES = ("silver_", "gold_", "bronze_")


def _comparison_name(value: str) -> str:
    folded = value.casefold()
    for prefix in _CATALOG_PREFIXES:
        if folded.startswith(prefix):
            return folded[len(prefix):]
    return folded


def _token_close(wanted: str, actual: str) -> bool:
    wanted_parts = wanted.split("_")
    actual_parts = actual.split("_")
    minimum = 0.8 if min(len(wanted), len(actual)) <= 3 else 0.7
    if len(wanted_parts) == len(actual_parts) and len(wanted_parts) > 1:
        return all(
            difflib.SequenceMatcher(None, wanted_part, actual_part).ratio() >= minimum
            for wanted_part, actual_part in zip(wanted_parts, actual_parts)
        )
    return difflib.SequenceMatcher(None, wanted, actual).ratio() >= minimum


def ranked_name_matches(name: str, candidates: Iterable[str], limit: int = 3) -> list[str]:
    token = str(name or "").strip()
    if not token or limit < 1:
        return []
    wanted = _comparison_name(token)
    unique = sorted({str(candidate) for candidate in candidates if str(candidate).strip()}, key=lambda value: (value.casefold(), value))
    exact = [candidate for candidate in unique if candidate.casefold() == token.casefold()]
    if exact:
        return exact[:limit]
    rows = []
    for candidate in unique:
        actual = _comparison_name(candidate)
        ratio = difflib.SequenceMatcher(None, wanted, actual).ratio()
        prefix = bool(
            wanted and actual
            and (actual.startswith(wanted) or wanted.startswith(actual))
            and min(len(wanted), len(actual)) >= 3
        )
        if not prefix and not _token_close(wanted, actual):
            continue
        tier = 1 if prefix else 2
        rows.append((tier, -ratio, abs(len(actual) - len(wanted)), candidate.casefold(), candidate))
    ranked = exact + [row[-1] for row in sorted(rows)]
    return ranked[:limit]


def strip_duckdb_name_guesses(error: str) -> str:
    text = str(error or "")
    parsed_column = re.search(r"(?:referenced column|does not have a column named|column)\s+[`\"]?[A-Za-z_][\w.]*", text, re.I)
    parsed_table = re.search(r"(?:table with name|no such table)\s*:?\s*[`\"]?[A-Za-z_][\w.]*", text, re.I)
    if not parsed_column and not parsed_table:
        return text
    stripped = re.sub(r"(?im)^\s*Candidate bindings:.*$", "", text)
    stripped = re.sub(r"(?im)^\s*Did you mean\s+.*$", "", stripped)
    return re.sub(r"\n{3,}", "\n\n", stripped)
