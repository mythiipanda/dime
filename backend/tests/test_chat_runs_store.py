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
