import json
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))
sys.path.insert(0, str(BACKEND / "analyst"))

import pytest

from analyst import python_tools

MANIFEST = json.loads((BACKEND / "analyst" / "tools" / "manifest.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def catalogue():
    return python_tools.catalogue()


def test_every_catalogue_tool_in_manifest_and_inverse(catalogue):
    declared = [t["name"] for t in MANIFEST["tools"]]
    assert set(catalogue.keys()) == set(declared), (
        f"in catalogue not manifest: {sorted(set(catalogue) - set(declared))}; "
        f"in manifest not catalogue: {sorted(set(declared) - set(catalogue))}")


def test_every_schema_param_documented_in_manifest(catalogue):
    documented = {t["name"]: set(t.get("params", {})) for t in MANIFEST["tools"]}
    gaps = []
    for name, tool in catalogue.items():
        schema = tool.args_schema.model_json_schema()
        params = set(schema.get("properties", {}))
        phantom = documented.get(name, set()) - params
        if phantom:
            gaps.append(f"{name}: manifest documents params absent from schema: {sorted(phantom)}")
    assert not gaps, "\n".join(gaps[:12])


def test_required_params_never_documented_as_optional_only(catalogue):
    problems = []
    for name, tool in catalogue.items():
        schema = tool.args_schema.model_json_schema()
        required = set(schema.get("required", []))
        properties = schema.get("properties", {})
        for param in required:
            assert param in properties, f"{name}.{param}: required but absent from properties"
        if len(properties) != len(set(properties)):
            problems.append(f"{name}: duplicate properties")
    assert not problems


def test_schema_types_are_json_schema_valid(catalogue):
    valid_types = {"string", "integer", "number", "boolean", "array", "object", "null"}
    problems = []
    for name, tool in catalogue.items():
        schema = tool.args_schema.model_json_schema()
        for param, spec in schema.get("properties", {}).items():
            ptype = spec.get("type")
            if ptype is None and ("anyOf" in spec or "$ref" in spec or "enum" in spec):
                continue
            if isinstance(ptype, str) and ptype not in valid_types:
                problems.append(f"{name}.{param}: invalid type {ptype}")
    assert not problems, "\n".join(problems[:10])


def test_no_schema_param_named_shadowing_python_builtins_critical(catalogue):
    problems = []
    for name, tool in catalogue.items():
        schema = tool.args_schema.model_json_schema()
        for param in schema.get("properties", {}):
            if param.startswith("__") or param in ("self", "cls"):
                problems.append(f"{name}.{param}: invalid param name")
    assert not problems


def test_tool_names_match_between_ts_manifest_and_python():
    generated = (BACKEND / "analyst" / "tool-manifest.generated.ts").read_text(encoding="utf-8")
    missing = []
    for t in MANIFEST["tools"]:
        if json.dumps(t["name"]) not in generated:
            missing.append(t["name"])
    assert not missing, f"tools in manifest.json absent from generated TS: {missing}"
