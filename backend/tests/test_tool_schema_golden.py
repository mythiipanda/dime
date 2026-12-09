import json
import re
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
GOLDEN = Path(__file__).resolve().parent / "tool_schema_golden.json"
TS_SOURCE = BACKEND / "analyst" / "python-tools.ts"
SHARED_TOOL_NAMES = ("get_tracking_profile", "get_defensive_matchups", "get_transactions")


def _capture(tools):
    result = {}
    for name, tool in tools.items():
        schema = tool.args_schema.model_json_schema() if tool.args_schema is not None else None
        result[name] = {
            "name": tool.name,
            "description": tool.description,
            "args_schema": schema,
        }
    return result


def _shared_snapshot():
    from shared.tools import WAREHOUSE_TOOLS

    by_name = {tool.name: tool for tool in WAREHOUSE_TOOLS}
    return _capture({name: by_name[name] for name in SHARED_TOOL_NAMES})


def _snapshot():
    from analyst import python_tools
    from analyst import direct_data

    return {
        "catalogue": _capture(python_tools.catalogue()),
        "internal": _capture(direct_data.internal_catalogue()),
        "shared": _shared_snapshot(),
    }


def _serialize(value):
    return (json.dumps(value, indent=2, ensure_ascii=False) + "\n").encode("utf-8")


def _typescript_names():
    manifest = json.loads(TS_SOURCE.with_name("tools").joinpath("manifest.json").read_text(encoding="utf-8"))
    return [t["name"] for t in manifest["tools"]]


def _golden():
    return json.loads(GOLDEN.read_text(encoding="utf-8"))


def test_golden_file_is_canonical_serialization():
    assert GOLDEN.read_bytes() == _serialize(_golden())


def test_catalogue_golden_matches_live():
    assert _serialize(_golden()["catalogue"]) == _serialize(_snapshot()["catalogue"])


def test_internal_golden_matches_live():
    assert _serialize(_golden()["internal"]) == _serialize(_snapshot()["internal"])


def test_shared_golden_matches_live():
    assert _serialize(_golden()["shared"]) == _serialize(_snapshot()["shared"])


def test_golden_shared_names():
    golden = _golden()["shared"]
    live = _snapshot()["shared"]
    assert list(golden.keys()) == list(SHARED_TOOL_NAMES)
    for name in SHARED_TOOL_NAMES:
        assert golden[name]["description"] == live[name]["description"]
        assert golden[name]["args_schema"] == live[name]["args_schema"]


def test_live_catalogue_names_match_typescript_list():
    from analyst import python_tools

    assert list(python_tools.catalogue().keys()) == _typescript_names()


def test_golden_catalogue_names_match_typescript_list():
    assert list(_golden()["catalogue"].keys()) == _typescript_names()


def test_snapshot_is_byte_deterministic():
    assert _serialize(_snapshot()) == _serialize(_snapshot())


def test_manifest_carries_no_tool_descriptions():
    manifest = json.loads(
        TS_SOURCE.with_name("tools").joinpath("manifest.json").read_text(encoding="utf-8"))
    offenders = [t["name"] for t in manifest["tools"] if "description" in t]
    assert not offenders, (
        "tool descriptions live in the python decorators only — the manifest "
        f"override silently shadowed them; strip description keys from: {offenders}")


def test_catalogue_descriptions_come_from_decorators():
    from analyst import python_tools
    catalogue = python_tools.catalogue()
    empty = [name for name, tool in catalogue.items() if not (tool.description or "").strip()]
    assert not empty, f"tools missing decorator descriptions: {empty}"


CAP_TRADE_SCENARIO_SURFACES = (
    "get_cap_ledger", "get_cap_table", "get_cap_scenario", "get_trade_check", "get_trade_legality")
CORPUS = Path(__file__).resolve().parent / "fixtures" / "contract_corpus_cap_trade_scenario.json"


def _schema_type(schema, prop):
    spec = (schema or {}).get("properties", {}).get(prop)
    if spec is None:
        return None
    if "type" in spec:
        return spec["type"]
    for variant in spec.get("anyOf", []):
        if variant.get("type") and variant["type"] != "null":
            return variant["type"]
    return None


def test_golden_cap_trade_scenario_surfaces_present():
    golden = _golden()["catalogue"]
    for name in CAP_TRADE_SCENARIO_SURFACES:
        assert name in golden, f"{name} missing from golden catalogue"
        assert golden[name]["args_schema"], f"{name} carries no args schema"


def test_semantic_date_and_season_args_are_consistently_typed():
    golden = _golden()["catalogue"]
    for name in CAP_TRADE_SCENARIO_SURFACES:
        schema = golden[name]["args_schema"]
        for prop in ("evaluation_date", "waiver_date", "trade_deadline_date"):
            if prop in schema.get("properties", {}):
                assert _schema_type(schema, prop) == "string", f"{name}.{prop} must stay a string ISO date"
        if "season" in schema.get("properties", {}):
            assert _schema_type(schema, "season") == "string", f"{name}.season must stay a string season label"
        for prop, spec in schema.get("properties", {}).items():
            if prop.startswith("players") or prop.endswith("_players") or prop in ("signings", "legs"):
                assert _schema_type(schema, prop) == "string", (
                    f"{name}.{prop} must stay a string — player inputs are comma-separated text, not arrays")


def test_semantic_boolean_args_keep_boolean_type():
    schema = _golden()["catalogue"]["get_cap_scenario"]["args_schema"]
    assert _schema_type(schema, "stretch") == "boolean", "stretch must stay boolean — a stringly-typed flag breaks MCP callers"


def test_corpus_invalid_inputs_only_use_declared_schema_args():
    corpus = json.loads(CORPUS.read_text(encoding="utf-8"))
    golden = _golden()["catalogue"]
    for example in corpus["invalid_inputs"]:
        surface = example["surface"]
        schema = golden.get(surface, {}).get("args_schema") or {}
        declared = set(schema.get("properties", {}))
        for arg in list(example["args"]) + list(example.get("bridge_args", {})):
            assert arg in declared, (
                f"corpus example {example['name']} passes undeclared arg {arg} to {surface} — "
                "either the schema drifted or the corpus example is wrong")


def test_corpus_surfaces_match_catalogue_contract():
    corpus = json.loads(CORPUS.read_text(encoding="utf-8"))
    golden = _golden()["catalogue"]
    for surface in corpus["surfaces"]:
        assert surface in golden, f"corpus surface {surface} absent from live catalogue golden"
        assert surface in _snapshot()["catalogue"], f"corpus surface {surface} absent from live catalogue"


def test_trade_verdict_evaluation_tools_keep_verdict_shape_in_descriptions():
    golden = _golden()["catalogue"]
    for name in ("get_trade_check", "get_trade_legality"):
        description = golden[name]["description"]
        assert "matching" in description.lower(), f"{name} description must keep the matching semantics the verdict depends on"
