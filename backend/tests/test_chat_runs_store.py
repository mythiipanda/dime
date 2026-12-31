def test_strip_view_context_removes_machine_envelope():
    from shared.store.chat_runs import strip_view_context
    wire = '<dime-context kind="matchup">\n{"summary":"s","entities":{}}\n</dime-context>\n\nWho has the edge?'
    assert strip_view_context(wire) == "Who has the edge?"
    assert strip_view_context("plain question") == "plain question"
    assert strip_view_context("<dime-context broken") == "<dime-context broken"


def test_published_runs_exclude_private_context_even_if_truncated(monkeypatch, tmp_path):
    from shared import store
    monkeypatch.setattr(store, "STATE_PATH", tmp_path / "state.duckdb")
    ctx = '<dime-context kind="cap">\n{"note":"private </dime-context> data"}\n</dime-context>\n\n'
    store.save_run("one", ctx + "How much room?", "A", [], [], owner="analyst")
    store.save_run("one", ctx.replace("private", "secret" * 500) + "Question", "B", [], [], owner="analyst")
    questions = {run["answer"]: run["question"] for run in store.list_runs("one", owner="analyst")}
    assert questions == {"A": "How much room?", "B": ""}


def test_preview_text_strips_markdown_and_truncates():
    from shared.store.chat_runs import preview_text
    assert preview_text("**Luka** leads at [35.8](http://x) PPG") == "Luka leads at 35.8 PPG"
    assert preview_text("## Verdict\n\nThe trade is illegal") == "Verdict The trade is illegal"
    long = "word " * 60
    out = preview_text(long.strip())
    assert out.endswith("…") and len(out) <= 141
    assert preview_text("short answer") == "short answer"


def test_list_threads_query_matches_message_body(monkeypatch, tmp_path):
    import duckdb
    from shared import store
    path = tmp_path / "state.duckdb"
    con = duckdb.connect(str(path))
    con.close()
    monkeypatch.setattr(store, "STATE_PATH", path)
    store.save_chat("t-apron", "human", "what is the second apron impact for Boston", owner="o1")
    store.save_chat("t-apron", "ai", "Boston sits 4.1m over the second apron line", owner="o1")
    store.save_chat("t-rot", "human", "who closes for the Lakers", owner="o1")
    store.save_chat("t-rot", "ai", "Reaves closes next to LeBron and Luka", owner="o1")
    store.save_chat("t-other-owner", "human", "apron question from someone else", owner="o2")
    rows = store.list_threads(owner="o1")
    assert {r["id"] for r in rows} == {"t-apron", "t-rot"}
    body = store.list_threads(owner="o1", query="second apron")
    assert [r["id"] for r in body] == ["t-apron"]
    answer_side = store.list_threads(owner="o1", query="reaves closes")
    assert [r["id"] for r in answer_side] == ["t-rot"]
    caseless = store.list_threads(owner="o1", query="APRON")
    assert [r["id"] for r in caseless] == ["t-apron"]
    owner_scoped = store.list_threads(owner="o2", query="apron")
    assert [r["id"] for r in owner_scoped] == ["t-other-owner"]
    assert store.list_threads(owner="o1", query="no such phrase anywhere") == []
    assert store.list_threads(owner="o1", query="   ") == rows


def test_match_excerpt_centers_and_ellipsizes():
    from shared.store.chat_runs import match_excerpt
    assert match_excerpt("the second apron line bites Boston", "second apron") == "the second apron line bites Boston"
    assert match_excerpt("no hit here", "second apron") == ""
    assert match_excerpt("anything", "   ") == ""
    lead = "padding " * 30 + "the second apron freezes trades" + " trailing" * 30
    out = match_excerpt(lead, "second apron")
    assert out.startswith("…") and out.endswith("…")
    assert "second apron" in out
    assert len(out) <= 125
    tail_hit = "start of a long answer " * 20 + "closing on the second apron"
    out_tail = match_excerpt(tail_hit, "second apron")
    assert out_tail.startswith("…") and not out_tail.endswith("…")
    assert "second apron" in out_tail
    markdown = "**Cap note:** the [second apron](http://x) matters\n\n## details"
    assert "second apron" in match_excerpt(markdown, "second apron")
    assert "[" not in match_excerpt(markdown, "second apron")


def test_list_threads_query_returns_excerpt_and_turn(monkeypatch, tmp_path):
    import duckdb
    from shared import store
    path = tmp_path / "state.duckdb"
    con = duckdb.connect(str(path))
    con.close()
    monkeypatch.setattr(store, "STATE_PATH", path)
    for index in range(1, 21):
        question = f"rotation question {index} about lineup depth"
        answer = f"rotation answer {index} with lineup detail"
        if index == 3:
            answer = "Boston cannot aggregate salaries once over the second apron threshold"
        store.save_chat("t-deep", "human", question, owner="o1")
        store.save_chat("t-deep", "ai", answer, owner="o1")
    rows = store.list_threads(owner="o1", query="second apron")
    assert len(rows) == 1
    hit = rows[0]["match"]
    assert hit["turn"] == 3
    assert "second apron" in hit["excerpt"]
    assert hit["excerpt"][hit["excerpt_start"]:hit["excerpt_end"]] == "second apron"
    assert hit["role"] == "ai"
    assert hit["offset"] > 0
    assert hit["occurrence"] == 0
    assert len(hit["excerpt"]) <= 125
    rows_question_side = store.list_threads(owner="o1", query="rotation question 7")
    assert rows_question_side[0]["match"]["turn"] == 7
    assert rows_question_side[0]["match"]["role"] == "human"
    plain = store.list_threads(owner="o1")
    assert "match" not in plain[0]


def test_rename_thread_persists_per_owner_title_without_changing_order_or_body_search(monkeypatch, tmp_path):
    import duckdb
    from shared import store
    path = tmp_path / "state.duckdb"
    con = duckdb.connect(str(path))
    con.close()
    monkeypatch.setattr(store, "STATE_PATH", path)
    store.save_chat("t-apron", "human", "what is the second apron impact for Boston", owner="o1")
    store.save_chat("t-apron", "ai", "Boston sits 4.1m over the second apron line", owner="o1")
    store.save_chat("t-rotation", "human", "who closes for the Lakers", owner="o1")
    store.save_chat("t-rotation", "ai", "Reaves closes next to LeBron and Luka", owner="o1")
    before = store.list_threads(owner="o1")
    derived = {row["id"]: row["title"] for row in before}
    assert derived["t-apron"] == "what is the second apron impact for Boston"
    detail = store.rename_thread_detail("t-apron", "  Boston apron constraints  ", owner="o1")
    assert detail["ok"] is True
    assert detail["title"] == "Boston apron constraints"
    assert detail["thread"]["title"] == "Boston apron constraints"
    assert store.rename_thread_detail("t-apron", " ", owner="o1") == {"ok": False, "status": 422, "error": "title required"}
    assert store.rename_thread_detail("missing", "Missing", owner="o1") == {"ok": False, "status": 404, "error": "thread not found"}
    after = store.list_threads(owner="o1")
    assert [row["id"] for row in after] == [row["id"] for row in before]
    assert {row["id"]: row["updated"] for row in after} == {row["id"]: row["updated"] for row in before}
    assert {row["id"]: row["title"] for row in after}["t-apron"] == "Boston apron constraints"
    assert {row["id"]: row["title"] for row in after}["t-rotation"] == derived["t-rotation"]
    body = store.list_threads(owner="o1", query="second apron")
    assert [row["id"] for row in body] == ["t-apron"]
    assert body[0]["title"] == "Boston apron constraints"
    assert "second apron" in body[0]["match"]["excerpt"]
    title_hit = store.list_threads(owner="o1", query="apron constraints")
    assert [row["id"] for row in title_hit] == ["t-apron"]
    assert "match" not in title_hit[0]


def test_rename_thread_rejects_blank_and_scopes_override_to_owner(monkeypatch, tmp_path):
    import duckdb
    import pytest
    from shared import store
    path = tmp_path / "state.duckdb"
    con = duckdb.connect(str(path))
    con.close()
    monkeypatch.setattr(store, "STATE_PATH", path)
    store.save_chat("t-shared", "human", "derived shared question", owner="o1")
    store.save_chat("t-shared", "human", "derived shared question", owner="o2")
    with pytest.raises(ValueError, match="title required"):
        store.rename_thread("t-shared", " \n\t ", owner="o1")
    with pytest.raises(ValueError, match="120 characters"):
        store.rename_thread("t-shared", "x" * 121, owner="o1")
    with pytest.raises(KeyError):
        store.rename_thread("missing", "Missing title", owner="o1")
    store.rename_thread("t-shared", "Owner one title", owner="o1")
    assert store.list_threads(owner="o1")[0]["title"] == "Owner one title"
    assert store.list_threads(owner="o2")[0]["title"] == "derived shared question"
    assert store.list_threads(owner="o1", query="derived shared")[0]["title"] == "Owner one title"


def _fresh_state(monkeypatch, tmp_path):
    import duckdb
    from shared import store
    path = tmp_path / "state.duckdb"
    con = duckdb.connect(str(path))
    con.close()
    monkeypatch.setattr(store, "STATE_PATH", path)
    return store


def test_archive_hides_thread_from_default_listing_and_preserves_recency_on_restore(monkeypatch, tmp_path):
    store = _fresh_state(monkeypatch, tmp_path)
    store.save_chat("t-old", "human", "first question about the apron", owner="o1")
    store.save_chat("t-old", "ai", "apron answer", owner="o1")
    store.save_chat("t-new", "human", "second question about rotations", owner="o1")
    store.save_chat("t-new", "ai", "rotation answer", owner="o1")
    before = store.list_threads(owner="o1")
    assert [r["id"] for r in before] == ["t-new", "t-old"]
    detail = store.set_thread_archived_detail("t-new", True, owner="o1")
    assert detail["ok"] is True
    assert detail["archived"] is True
    assert detail["archived_at"]
    visible = store.list_threads(owner="o1")
    assert [r["id"] for r in visible] == ["t-old"]
    archived_rows = store.list_threads(owner="o1", archived="only")
    assert [r["id"] for r in archived_rows] == ["t-new"]
    assert archived_rows[0]["archived"] is True
    assert archived_rows[0]["archived_at"] == detail["archived_at"]
    everything = store.list_threads(owner="o1", archived="all")
    assert [r["id"] for r in everything] == ["t-new", "t-old"]
    restored = store.set_thread_archived_detail("t-new", False, owner="o1")
    assert restored["ok"] is True
    assert restored["archived"] is False
    after = store.list_threads(owner="o1")
    assert [r["id"] for r in after] == ["t-new", "t-old"]
    assert [r["updated"] for r in after] == [r["updated"] for r in before]
    assert all("archived" not in r for r in after)


def test_archive_search_matches_body_text_in_archived_threads(monkeypatch, tmp_path):
    store = _fresh_state(monkeypatch, tmp_path)
    store.save_chat("t-apron", "human", "what is the second apron impact for Boston", owner="o1")
    store.save_chat("t-apron", "ai", "Boston sits 4.1m over the second apron line", owner="o1")
    store.set_thread_archived_detail("t-apron", True, owner="o1")
    assert store.list_threads(owner="o1", query="second apron") == []
    hits = store.list_threads(owner="o1", query="second apron", archived="only")
    assert [r["id"] for r in hits] == ["t-apron"]
    assert "second apron" in hits[0]["match"]["excerpt"].lower()
    everything = store.list_threads(owner="o1", query="second apron", archived="all")
    assert [r["id"] for r in everything] == ["t-apron"]


def test_archive_is_owner_scoped_and_requires_existing_thread(monkeypatch, tmp_path):
    store = _fresh_state(monkeypatch, tmp_path)
    store.save_chat("t-apron", "human", "apron question", owner="o1")
    store.save_chat("t-apron", "human", "apron question from another owner", owner="o2")
    missing = store.set_thread_archived_detail("t-nope", True, owner="o1")
    assert missing["ok"] is False
    assert missing["status"] == 404
    other = store.set_thread_archived_detail("t-apron", True, owner="o2")
    assert other["ok"] is True
    assert [r["id"] for r in store.list_threads(owner="o1")] == ["t-apron"]
    assert store.list_threads(owner="o2") == []
    assert [r["id"] for r in store.list_threads(owner="o2", archived="only")] == ["t-apron"]


def test_archive_state_survives_reopen(monkeypatch, tmp_path):
    store = _fresh_state(monkeypatch, tmp_path)
    store.save_chat("t-apron", "human", "apron question", owner="o1")
    store.set_thread_archived_detail("t-apron", True, owner="o1")
    rows = store.list_threads(owner="o1", archived="only")
    assert [r["id"] for r in rows] == ["t-apron"]
    again = store.list_threads(owner="o1", archived="only")
    assert [r["id"] for r in again] == ["t-apron"]


def test_archive_filter_applies_before_row_limit(monkeypatch, tmp_path):
    store = _fresh_state(monkeypatch, tmp_path)
    store.save_chat("t-archived", "human", "archived question about stealth taxation exposure", owner="o1")
    for index in range(110):
        store.save_chat(f"t-active-{index:03d}", "human", f"active rotation question {index}", owner="o1")
    store.set_thread_archived_detail("t-archived", True, owner="o1")
    archived_rows = store.list_threads(owner="o1", archived="only")
    assert [r["id"] for r in archived_rows] == ["t-archived"]
    hits = store.list_threads(owner="o1", query="stealth taxation", archived="only")
    assert [r["id"] for r in hits] == ["t-archived"]
    visible = store.list_threads(owner="o1")
    assert len(visible) == 100
    assert "t-archived" not in {r["id"] for r in visible}


def test_active_thread_survives_limit_when_newer_threads_archived(monkeypatch, tmp_path):
    store = _fresh_state(monkeypatch, tmp_path)
    store.save_chat("t-active-old", "human", "oldest active question about the apron", owner="o1")
    for index in range(110):
        store.save_chat(f"t-archived-{index:03d}", "human", f"archived question {index}", owner="o1")
    for index in range(110):
        store.set_thread_archived_detail(f"t-archived-{index:03d}", True, owner="o1")
    visible = store.list_threads(owner="o1")
    assert [r["id"] for r in visible] == ["t-active-old"]
    archived_rows = store.list_threads(owner="o1", archived="only")
    assert len(archived_rows) == 100
    assert "t-active-old" not in {r["id"] for r in archived_rows}


def test_thread_detail_returns_saved_title_and_archive_state_by_id(monkeypatch, tmp_path):
    store = _fresh_state(monkeypatch, tmp_path)
    store.save_chat("t-apron", "human", "seeded question text", owner="o1")
    store.save_chat("t-apron", "ai", "Boston sits 4.1m over the second apron line", owner="o1")
    store.save_chat("t-apron", "human", "follow-up question", owner="o1")
    store.save_chat("t-other", "human", "unrelated question", owner="o1")
    store.rename_thread("t-apron", "Boston second apron constraints", owner="o1")
    row = store.thread_detail("t-apron", owner="o1")
    assert row is not None
    assert row["id"] == "t-apron"
    assert row["title"] == "Boston second apron constraints"
    assert row["turns"] == 3
    assert "archived" not in row
    store.set_thread_archived_detail("t-apron", True, owner="o1")
    archived = store.thread_detail("t-apron", owner="o1")
    assert archived is not None
    assert archived["archived"] is True
    assert archived["archived_at"]
    assert archived["title"] == "Boston second apron constraints"
    store.set_thread_archived_detail("t-apron", False, owner="o1")
    restored = store.thread_detail("t-apron", owner="o1")
    assert restored is not None
    assert "archived" not in restored
    assert store.thread_detail("missing", owner="o1") is None
    assert store.thread_detail("t-apron", owner="o2") is None
