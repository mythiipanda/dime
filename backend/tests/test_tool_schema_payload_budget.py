import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from analyst.python_tools import catalogue, slim_schema

MAX_DESCRIPTION_CHARS = 56000
MAX_SCHEMA_JSON_CHARS = 88000
MAX_SINGLE_TOOL_DESCRIPTION = 4200


def test_schema_payload_within_token_budget():
    tools = catalogue()
    desc_total = 0
    schema_total = 0
    oversized = []
    for name, item in tools.items():
        desc = item.description or ""
        desc_total += len(desc)
        if len(desc) > MAX_SINGLE_TOOL_DESCRIPTION:
            oversized.append((name, len(desc)))
        if item.args_schema is not None:
            schema_total += len(json.dumps(slim_schema(item.args_schema.model_json_schema())))
    assert desc_total <= MAX_DESCRIPTION_CHARS, (
        f"tool descriptions grew to {desc_total} chars — the per-turn schema payload is a fixed "
        f"token cost every model pays on every call; trim or justify before raising this budget"
    )
    assert schema_total <= MAX_SCHEMA_JSON_CHARS, (
        f"tool inputSchema JSON grew to {schema_total} chars — audit for parameter-description bloat"
    )
    assert not oversized, f"single-tool descriptions over {MAX_SINGLE_TOOL_DESCRIPTION} chars: {oversized}"


def test_every_tool_has_nonempty_description():
    tools = catalogue()
    missing = [name for name, item in tools.items() if not (item.description or "").strip()]
    assert not missing, f"tools with empty descriptions are invisible to model tool selection: {missing}"


def test_param_descriptions_present_on_schema_fields():
    tools = catalogue()
    undocumented = []
    for name, item in tools.items():
        if item.args_schema is None:
            continue
        schema = item.args_schema.model_json_schema()
        for prop, spec in (schema.get("properties") or {}).items():
            if prop.startswith("_"):
                continue
            if not (spec.get("description") or "").strip():
                undocumented.append(f"{name}.{prop}")
    assert not undocumented, f"undocumented schema parameters creeping back: {sorted(undocumented)[:20]}"
