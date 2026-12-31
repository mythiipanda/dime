import json as _json
import re
import sys
from datetime import datetime, timezone

def _pkg():
    return sys.modules[__package__]

def save_chat(thread: str, role: str, text: str, owner: str = "") -> None:
    pkg = _pkg()
    con = pkg.state_connect()
    try:
        with pkg.state_write_guard():
            con.execute(
                """CREATE TABLE IF NOT EXISTS chat_history(
                thread VARCHAR, role VARCHAR, text VARCHAR, created_at VARCHAR,
                owner VARCHAR)"""
            )
            cols = [r[1] for r in con.execute("PRAGMA table_info(chat_history)").fetchall()]
            if "owner" not in cols:
                con.execute("ALTER TABLE chat_history ADD COLUMN owner VARCHAR DEFAULT ''")
            con.execute(
                "INSERT INTO chat_history VALUES (?,?,?,?,?)",
                [
                    thread,
                    role,
                    text[:4000],
                    datetime.now(timezone.utc).isoformat(),
                    owner[:80],
                ],
            )
    finally:
        con.close()

def chat_history(thread: str, limit: int = 6) -> list[dict[str, str]]:
    con = _pkg().state_connect()
    try:
        tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if "chat_history" not in tables:
            return []
        rows = con.execute(
            """SELECT role, text FROM chat_history
            WHERE thread = ? ORDER BY created_at DESC LIMIT ?""",
            [thread, limit],
        ).fetchall()
        return [{"role": r[0], "text": r[1]} for r in reversed(rows)]
    finally:
        con.close()

def strip_view_context(text: str) -> str:
    if not text.startswith("<dime-context "):
        return text
    _, separator, question = text.partition("\n</dime-context>\n")
    if not separator:
        return "" if text.startswith('<dime-context kind="') else text
    return question.lstrip()


def plain_text(text: str) -> str:
    plain = re.sub(r"\[([^\]]*)\]\([^)]+\)", r"\1", strip_view_context(text))
    plain = re.sub(r"^\s{0,3}#{1,6}\s*", "", plain, flags=re.M)
    plain = re.sub(r"[*`>]", "", plain)
    return " ".join(plain.split())

THREAD_TITLE_MAX = 120

def normalize_thread_title(title: str) -> str:
    normalized = " ".join(str(title).strip().split())
    if not normalized:
        raise ValueError("title required")
    if len(normalized) > THREAD_TITLE_MAX:
        raise ValueError(f"title must be {THREAD_TITLE_MAX} characters or fewer")
    return normalized

def _ensure_thread_titles(con) -> None:
    con.execute(
        """CREATE TABLE IF NOT EXISTS thread_titles(
        thread VARCHAR, owner VARCHAR, title VARCHAR, updated_at VARCHAR)"""
    )

def rename_thread(thread: str, title: str, owner: str = "") -> str:
    normalized = normalize_thread_title(title)
    pkg = _pkg()
    con = pkg.state_connect()
    try:
        with pkg.state_write_guard():
            _ensure_thread_titles(con)
            tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
            found = False
            if "chat_history" in tables:
                cols = {r[1] for r in con.execute("PRAGMA table_info(chat_history)").fetchall()}
                if "owner" in cols:
                    found = con.execute(
                        "SELECT 1 FROM chat_history WHERE thread = ? AND owner = ? LIMIT 1",
                        [thread, owner[:80]],
                    ).fetchone() is not None
            if not found:
                raise KeyError("thread not found")
            con.execute(
                "DELETE FROM thread_titles WHERE thread = ? AND owner = ?",
                [thread[:80], owner[:80]],
            )
            con.execute(
                "INSERT INTO thread_titles VALUES (?,?,?,?)",
                [thread[:80], owner[:80], normalized, datetime.now(timezone.utc).isoformat()],
            )
        return normalized
    finally:
        con.close()

def rename_thread_detail(thread: str, title: str, owner: str = "") -> dict:
    try:
        normalized = rename_thread(thread, title, owner=owner)
    except ValueError as error:
        return {"ok": False, "status": 422, "error": str(error)}
    except KeyError:
        return {"ok": False, "status": 404, "error": "thread not found"}
    row = next((item for item in list_threads(owner=owner) if item.get("id") == thread), None)
    return {"ok": True, "title": normalized, "thread": row or {"id": thread, "title": normalized}}

def _thread_title_overrides(con, owner: str) -> dict[str, str]:
    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if "thread_titles" not in tables:
        return {}
    rows = con.execute(
        "SELECT thread, title FROM thread_titles WHERE owner = ?",
        [owner[:80]],
    ).fetchall()
    return {r[0]: r[1] for r in rows if r[0] and r[1]}
THREAD_ARCHIVE_FILTERS = ("exclude", "only", "all")

def _ensure_thread_archives(con) -> None:
    con.execute(
        """CREATE TABLE IF NOT EXISTS thread_archives(
        thread VARCHAR, owner VARCHAR, archived_at VARCHAR)"""
    )

def _thread_archive_map(con, owner: str) -> dict[str, str]:
    tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
    if "thread_archives" not in tables:
        return {}
    rows = con.execute(
        "SELECT thread, archived_at FROM thread_archives WHERE owner = ?",
        [owner[:80]],
    ).fetchall()
    return {r[0]: r[1] for r in rows if r[0]}

def set_thread_archived(thread: str, archived: bool, owner: str = "") -> str:
    pkg = _pkg()
    con = pkg.state_connect()
    try:
        with pkg.state_write_guard():
            _ensure_thread_archives(con)
            tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
            found = False
            if "chat_history" in tables:
                cols = {r[1] for r in con.execute("PRAGMA table_info(chat_history)").fetchall()}
                if "owner" in cols:
                    found = con.execute(
                        "SELECT 1 FROM chat_history WHERE thread = ? AND owner = ? LIMIT 1",
                        [thread, owner[:80]],
                    ).fetchone() is not None
            if not found:
                raise KeyError("thread not found")
            con.execute(
                "DELETE FROM thread_archives WHERE thread = ? AND owner = ?",
                [thread[:80], owner[:80]],
            )
            stamp = ""
            if archived:
                stamp = datetime.now(timezone.utc).isoformat()
                con.execute(
                    "INSERT INTO thread_archives VALUES (?,?,?)",
                    [thread[:80], owner[:80], stamp],
                )
        return stamp
    finally:
        con.close()

def set_thread_archived_detail(thread: str, archived: bool, owner: str = "") -> dict:
    try:
        stamp = set_thread_archived(thread, archived, owner=owner)
    except KeyError:
        return {"ok": False, "status": 404, "error": "thread not found"}
    row = next((item for item in list_threads(owner=owner, archived="all") if item.get("id") == thread), None)
    return {"ok": True, "archived": archived, "archived_at": stamp, "thread": row or {"id": thread, "archived": archived, "archived_at": stamp}}
def match_excerpt_detail(text: str, phrase: str, width: int = 120) -> dict:
    plain = plain_text(text)
    needle = " ".join(phrase.strip().split())
    if not needle:
        return {}
    lower = plain.lower()
    needle_lower = needle.lower()
    at = lower.find(needle_lower)
    if at == -1:
        return {}
    match_end = at + len(needle)
    occurrence = lower.count(needle_lower, 0, at)
    if len(plain) <= width:
        start = 0
        end = len(plain)
    else:
        width = max(width, len(needle) + 16)
        context = width - len(needle)
        left_budget = context // 2
        right_budget = context - left_budget
        start = max(0, at - left_budget)
        end = min(len(plain), match_end + right_budget)
        if at < left_budget:
            end = min(len(plain), end + left_budget - at)
        if match_end + right_budget > len(plain):
            start = max(0, start - (right_budget - (len(plain) - match_end)))
        if start > 0 and start < at:
            boundary = plain.find(" ", start, at)
            if boundary != -1:
                start = boundary + 1
        if end < len(plain) and end > match_end:
            boundary = plain.rfind(" ", match_end, end)
            if boundary > match_end:
                end = boundary
    raw = plain[start:end]
    left_trim = len(raw) - len(raw.lstrip())
    raw = raw.strip()
    prefix = "…" if start > 0 else ""
    suffix = "…" if end < len(plain) else ""
    excerpt = prefix + raw + suffix
    excerpt_start = at - start - left_trim + len(prefix)
    return {
        "excerpt": excerpt,
        "excerpt_start": excerpt_start,
        "excerpt_end": excerpt_start + len(needle),
        "offset": at,
        "occurrence": occurrence,
    }

def match_excerpt(text: str, phrase: str, width: int = 120) -> str:
    return match_excerpt_detail(text, phrase, width).get("excerpt", "")

def preview_text(text: str) -> str:
    plain = plain_text(text)
    if len(plain) > 140:
        cut = plain[:140].rsplit(" ", 1)[0].rstrip(" ,;:.–—-")
        return (cut if len(cut) >= 40 else plain[:140].rstrip(" ,;:.–—-")) + "…"
    return plain

def list_threads(owner: str = "", query: str = "", archived: str = "exclude", width: int = 120) -> list[dict]:
    if archived not in THREAD_ARCHIVE_FILTERS:
        archived = "exclude"
    con = _pkg().state_connect()
    try:
        tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if "chat_history" not in tables:
            return []
        cols = {r[1] for r in con.execute("PRAGMA table_info(chat_history)").fetchall()}
        overrides = _thread_title_overrides(con, owner)
        archive_map = _thread_archive_map(con, owner)
        phrase = query.strip()[:120]
        match_clause = ""
        match_args: list[str] = []
        if phrase:
            if overrides and "owner" in cols:
                match_clause = (
                    " AND thread IN (SELECT DISTINCT thread FROM chat_history"
                    " WHERE instr(lower(text), lower(?)) > 0"
                    " UNION SELECT thread FROM thread_titles"
                    " WHERE owner = ? AND instr(lower(title), lower(?)) > 0)"
                )
                match_args = [phrase, owner[:80], phrase]
            else:
                match_clause = (
                    " AND thread IN (SELECT DISTINCT thread FROM chat_history"
                    " WHERE instr(lower(text), lower(?)) > 0)"
                )
                match_args = [phrase]
        archived_ids = sorted(archive_map.keys())
        archive_clause = ""
        archive_args: list[str] = []
        if archived == "only":
            if not archived_ids:
                return []
            archive_clause = " AND thread IN (" + ",".join(["?"] * len(archived_ids)) + ")"
            archive_args = list(archived_ids)
        elif archived == "exclude" and archived_ids:
            archive_clause = " AND thread NOT IN (" + ",".join(["?"] * len(archived_ids)) + ")"
            archive_args = list(archived_ids)
        if "owner" in cols:
            rows = con.execute(
                """SELECT thread, MAX(created_at), COUNT(*)
                FROM chat_history WHERE owner = ?"""
                + match_clause
                + archive_clause
                + " GROUP BY thread ORDER BY MAX(created_at) DESC LIMIT 100",
                [owner] + match_args + archive_args,
            ).fetchall()
        else:
            rows = con.execute(
                """SELECT thread, MAX(created_at), COUNT(*)
                FROM chat_history WHERE 1 = 1"""
                + match_clause
                + archive_clause
                + " GROUP BY thread ORDER BY MAX(created_at) DESC LIMIT 100",
                match_args + archive_args,
            ).fetchall()
        out = []
        for r in rows:
            row = _describe_thread_row(con, r[0], r[1], r[2], overrides, archive_map, phrase, width)
            if row is not None:
                out.append(row)
        return out
    finally:
        con.close()

def _describe_thread_row(con, thread: str, updated, turns, overrides: dict, archive_map: dict, phrase: str = "", width: int = 120) -> dict | None:
    archived_at = archive_map.get(thread, "")
    first = con.execute(
        """SELECT text FROM chat_history
        WHERE thread = ? AND role = 'human'
        ORDER BY created_at LIMIT 1""",
        [thread],
    ).fetchone()
    raw_title = strip_view_context((first[0] if first else "") or "")
    if len(raw_title) <= 90:
        title = raw_title
    else:
        cut = raw_title[:90].rsplit(" ", 1)[0].rstrip(" ,;:.–—-")
        title = (cut if len(cut) >= 30 else raw_title[:90].rstrip(" ,;:.–—-")) + "…"
    title = overrides.get(thread, title)
    if not title.strip():
        return None
    last = con.execute(
        """SELECT text FROM chat_history
        WHERE thread = ? AND role = 'ai'
        ORDER BY created_at DESC LIMIT 1""",
        [thread],
    ).fetchone()
    preview = ""
    if last and last[0]:
        preview = preview_text(last[0])
    row = {"id": thread, "title": title, "updated": updated, "turns": turns, "preview": preview}
    if archived_at:
        row["archived"] = True
        row["archived_at"] = archived_at
    if phrase:
        hit = con.execute(
            """SELECT text, created_at, role FROM chat_history
            WHERE thread = ? AND instr(lower(text), lower(?)) > 0
            ORDER BY created_at LIMIT 1""",
            [thread, phrase],
        ).fetchone()
        if hit:
            detail = match_excerpt_detail(hit[0], phrase, max(32, min(200, int(width))))
            turn_row = con.execute(
                """SELECT COUNT(*) FROM chat_history
                WHERE thread = ? AND role = 'human' AND created_at <= ?""",
                [thread, hit[1]],
            ).fetchone()
            turn = max(1, int(turn_row[0]) if turn_row else 1)
            if detail:
                row["match"] = {**detail, "turn": turn, "role": hit[2]}
    return row

def thread_detail(thread: str, owner: str = "") -> dict | None:
    con = _pkg().state_connect()
    try:
        tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if "chat_history" not in tables:
            return None
        cols = {r[1] for r in con.execute("PRAGMA table_info(chat_history)").fetchall()}
        if "owner" in cols:
            summary = con.execute(
                """SELECT MAX(created_at), COUNT(*) FROM chat_history
                WHERE thread = ? AND owner = ?""",
                [thread, owner[:80]],
            ).fetchone()
        else:
            summary = con.execute(
                """SELECT MAX(created_at), COUNT(*) FROM chat_history
                WHERE thread = ?""",
                [thread],
            ).fetchone()
        if not summary or not summary[1]:
            return None
        overrides = _thread_title_overrides(con, owner)
        archive_map = _thread_archive_map(con, owner)
        return _describe_thread_row(con, thread, summary[0], summary[1], overrides, archive_map)
    finally:
        con.close()

def save_run(
    thread: str,
    question: str,
    answer: str,
    tables: list[dict],
    suggestions: list[str],
    owner: str = "",
    run_id: str = "",
    duration_ms: int = 0,
    reasoning: str = "",
) -> None:
    pkg = _pkg()
    con = pkg.state_connect()
    try:
        with pkg.state_write_guard():
            con.execute(
                """CREATE TABLE IF NOT EXISTS runs(
                thread VARCHAR, question VARCHAR, answer VARCHAR,
                tables VARCHAR, suggestions VARCHAR, created_at VARCHAR,
                owner VARCHAR)"""
            )
            cols = [r[1] for r in con.execute("PRAGMA table_info(runs)").fetchall()]
            if "owner" not in cols:
                con.execute("ALTER TABLE runs ADD COLUMN owner VARCHAR DEFAULT ''")
            if "run_id" not in cols:
                con.execute("ALTER TABLE runs ADD COLUMN run_id VARCHAR DEFAULT ''")
            if "duration_ms" not in cols:
                con.execute("ALTER TABLE runs ADD COLUMN duration_ms INTEGER DEFAULT 0")
            if "reasoning" not in cols:
                con.execute("ALTER TABLE runs ADD COLUMN reasoning VARCHAR DEFAULT ''")
            con.execute(
                """INSERT INTO runs(
                thread, question, answer, tables, suggestions, created_at,
                owner, run_id, duration_ms, reasoning
                ) VALUES (?,?,?,?,?,?,?,?,?,?)""",
                [
                    thread,
                    question[:2000],
                    answer[:8000],
                    _json.dumps(tables, default=str)[:60000],
                    _json.dumps(suggestions)[:2000],
                    datetime.now(timezone.utc).isoformat(),
                    owner[:80],
                    run_id[:80],
                    int(duration_ms or 0),
                    reasoning[:64000],
                ],
            )
    finally:
        con.close()

def list_runs(thread: str, owner: str = "") -> list[dict]:
    con = _pkg().state_connect()
    try:
        tables = {r[0] for r in con.execute("SHOW TABLES").fetchall()}
        if "runs" not in tables:
            return []
        cols = {r[1] for r in con.execute("PRAGMA table_info(runs)").fetchall()}
        if "owner" not in cols:
            return []
        has_run_id = "run_id" in cols
        has_duration = "duration_ms" in cols
        has_reasoning = "reasoning" in cols
        rows = con.execute(
            f"""SELECT question, answer, tables, suggestions, created_at
            {", run_id" if has_run_id else ""}
            {", duration_ms" if has_duration else ""}
            {", reasoning" if has_reasoning else ""}
            FROM runs WHERE thread = ? AND owner = ?
            ORDER BY created_at DESC""",
            [thread, owner[:80]],
        ).fetchall()
        out = []
        for r in rows:
            try:
                tbl = _json.loads(r[2])
            except Exception:
                tbl = []
            try:
                sug = _json.loads(r[3])
            except Exception:
                sug = []
            row = {
                "question": strip_view_context(r[0] or ""),
                "answer": r[1],
                "tables": tbl,
                "suggestions": sug,
                "created_at": r[4],
            }
            column = 5
            if has_run_id:
                if r[column]:
                    row["id"] = r[column]
                column += 1
            if has_duration:
                dur = r[column]
                column += 1
                if dur:
                    row["duration_ms"] = int(dur)
            if has_reasoning and r[column]:
                row["reasoning"] = r[column]
            out.append(row)
        return out
    finally:
        con.close()

