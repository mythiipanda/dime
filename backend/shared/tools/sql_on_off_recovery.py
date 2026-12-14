import re as _re

from sqlglot import tokenize as _sqlglot_tokenize
from sqlglot.tokens import TokenType as _TokenType


def _sql_lexicon(query: str) -> list[tuple[_TokenType, str, int, int]]:
    try:
        return [(token.token_type, token.text, token.start, token.end + 1) for token in _sqlglot_tokenize(query)]
    except Exception:
        return []


_ON_PREV_WORDS = {
    "select", "distinct", "where", "and", "or", "not", "having", "by", "as",
    "when", "then", "else", "case", "in", "is", "like", "ilike", "between", "order by", "group by", "partition by",
}
_ON_PREV_PUNCT = {"(", ",", ".", "=", "+", "-", "*", "/", "%", "<", ">"}
_TARGET_TYPES = {_TokenType.VAR, _TokenType.ON}


def _quote_on_off_token(text: str) -> str:
    lowered = text.lower()
    if lowered == "on":
        return '"On"'
    if lowered == "off":
        return '"Off"'
    return '"On-Off"'


def _rewrite_on_off_failure(query: str, error: str) -> tuple[str, list[str]]:
    tokens = _sql_lexicon(query)
    if not any(kind in _TARGET_TYPES and text.lower() == "silver_on_off" for kind, text, _, _ in tokens):
        return query, []
    low = (error or "").lower()
    reserved_failure = "invalid sql syntax" in low or bool(
        _re.search(r'syntax error at or near\s+"?(?:on|off|on-off)"?', low))
    underscore_failure = bool(_re.search(
        r'referenced column "on_off" not found|column named "on_off"|column "on_off" not found', low))
    if not reserved_failure and not underscore_failure:
        return query, []
    replacements: list[tuple[int, int, str, str]] = []
    i = 0
    while i < len(tokens):
        kind, text, start, end = tokens[i]
        lower = text.lower()
        if kind == _TokenType.L_BRACKET and i + 2 < len(tokens):
            inner = tokens[i + 1]
            closer = tokens[i + 2]
            if inner[0] in _TARGET_TYPES and inner[1].lower() in {"on", "off", "on-off"} and closer[0] == _TokenType.R_BRACKET:
                replacements.append((start, closer[3], _quote_on_off_token(inner[1]), "bracket-quoted"))
                i += 3
                continue
        if kind in _TARGET_TYPES and lower == "on_off" and underscore_failure:
            replacements.append((start, end, '"On-Off"', "underscore-alias"))
            i += 1
            continue
        if kind in _TARGET_TYPES and lower == "on" and reserved_failure:
            if i + 2 < len(tokens):
                dash = tokens[i + 1]
                off = tokens[i + 2]
                if dash[1] == "-" and off[1].lower() == "off" and end == dash[2] and dash[3] == off[2]:
                    replacements.append((start, off[3], '"On-Off"', "hyphenated-column"))
                    i += 3
                    continue
            previous = tokens[i - 1] if i > 0 else None
            if previous is not None:
                _, prev_text, _, _ = previous
                if prev_text.lower() in _ON_PREV_WORDS or prev_text in _ON_PREV_PUNCT:
                    replacements.append((start, end, _quote_on_off_token(text), "reserved-column"))
        elif kind in _TARGET_TYPES and lower == "off" and reserved_failure:
            replacements.append((start, end, _quote_on_off_token(text), "reserved-column"))
        i += 1
    if not replacements:
        return query, []
    replacements.sort(key=lambda item: item[0])
    bounded: list[tuple[int, int, str, str]] = []
    covered_until = -1
    for item in replacements:
        if item[0] >= covered_until:
            bounded.append(item)
            covered_until = item[1]
    if len(bounded) > 24:
        return query, []
    out = []
    cursor = 0
    labels = []
    for start, end, replacement, label in bounded:
        out.append(query[cursor:start])
        out.append(replacement)
        labels.append(label)
        cursor = end
    out.append(query[cursor:])
    rewritten = "".join(out)
    if rewritten == query:
        return query, []
    return rewritten, sorted(set(labels))
