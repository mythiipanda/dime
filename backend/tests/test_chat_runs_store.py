def test_strip_view_context_removes_machine_envelope():
    from shared.store.chat_runs import strip_view_context
    wire = '<dime-context kind="matchup">\n{"summary":"s","entities":{}}\n</dime-context>\n\nWho has the edge?'
    assert strip_view_context(wire) == "Who has the edge?"
    assert strip_view_context("plain question") == "plain question"
    assert strip_view_context("<dime-context broken") == "<dime-context broken"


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
