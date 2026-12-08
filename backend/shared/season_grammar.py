import re
from dataclasses import dataclass

SEASON_ROLLOVER_MONTH = 7
SEASON_START_MONTH = 10
SEASON_START_DAY = 20
MIN_END_YEAR = 1900
MAX_END_YEAR = 2200
SQL_MIN_END_YEAR = 1947
SQL_MAX_END_YEAR = 2100

_LABEL_RE = re.compile(r"^(\d{4})-(\d{2})$")
_FULL_INPUT_RE = re.compile(r"^(\d{4})(?:\s*[-–—/_.]\s*|\s+)?(\d{2,4})$")
_SHORT_INPUT_RE = re.compile(r"^(\d{2})(?:\s*[-–—/_.]\s*|\s+)(\d{2})$")
_YEAR_RE = re.compile(r"^\d{4}$")


@dataclass(frozen=True)
class SeasonInput:
    status: str
    value: str | None = None
    start: int | None = None
    end_raw: str = ""


def season_label(start_year: int) -> str:
    start = int(start_year)
    return f"{start:04d}-{(start + 1) % 100:02d}"


def canonical_label(value: object) -> str | None:
    match = _LABEL_RE.fullmatch(str(value or ""))
    if match is None:
        return None
    start = int(match.group(1))
    end = int(match.group(2))
    return match.group(0) if end == (start + 1) % 100 else None


def season_end_year(value: object) -> int | None:
    text = str(value or "").strip()
    if len(text) == 4 and text.isdigit():
        return int(text)
    label = canonical_label(text)
    if label is None:
        return None
    return int(label[:4]) + 1


def season_from_end_year(value: object) -> str | None:
    text = str(value or "").strip()
    if not text.isdigit() or len(text) != 4:
        return None
    end = int(text)
    if not MIN_END_YEAR <= end <= MAX_END_YEAR:
        return None
    return f"{end - 1:04d}-{end % 100:02d}"


def season_from_nba_id(value: object) -> str | None:
    text = str(value or "").strip()
    if len(text) != 5 or text[0] != "2" or not text[1:].isdigit():
        return None
    start = int(text[1:])
    if not MIN_END_YEAR <= start + 1 <= MAX_END_YEAR:
        return None
    return season_label(start)


def season_for_date(day: object) -> str | None:
    try:
        year = int(day.year)
        month = int(day.month)
    except Exception:
        return None
    if month < 1 or month > 12:
        return None
    start = year if month >= SEASON_ROLLOVER_MONTH else year - 1
    return season_label(start)


def current_calendar_season() -> str:
    import datetime as _dt

    label = season_for_date(_dt.date.today())
    if label is None:
        raise ValueError("invalid system calendar date")
    return label


def completed_season_for_date(day: object) -> str | None:
    try:
        year = int(day.year)
        month = int(day.month)
    except Exception:
        return None
    if month < 1 or month > 12:
        return None
    start = year - 1 if month >= SEASON_ROLLOVER_MONTH else year - 2
    return season_label(start)


def parse_user_season(value: object) -> SeasonInput:
    text = str(value or "").strip()
    if not text:
        return SeasonInput("invalid")
    low = text.lower()
    for prefix in ("the ", "season ", "nba "):
        if low.startswith(prefix):
            text = text[len(prefix):].strip()
            low = text.lower()
            break
    if low.endswith(" season"):
        text = text[:-7].strip()
    match = _FULL_INPUT_RE.fullmatch(text)
    if match:
        start = int(match.group(1))
        end_raw = match.group(2)
        end = int(end_raw) % 100
        if len(end_raw) == 4 and end_raw[:2] not in ("19", "20"):
            return SeasonInput("invalid")
        if len(end_raw) == 4:
            end = int(end_raw[2:])
        if end == (start + 1) % 100:
            return SeasonInput("label", f"{start}-{end:02d}", start, end_raw)
        return SeasonInput("range", None, start, end_raw)
    match = _SHORT_INPUT_RE.fullmatch(text)
    if match:
        start = 2000 + int(match.group(1))
        end = int(match.group(2))
        if end == (start + 1) % 100:
            return SeasonInput("label", f"{start}-{end:02d}", start, match.group(2))
        return SeasonInput("invalid")
    if _YEAR_RE.fullmatch(text):
        return SeasonInput("bare_year", text)
    return SeasonInput("invalid")
