import json
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
MANIFEST_PATH = BACKEND / "analyst" / "tools" / "manifest.json"
GENERATED_PATH = BACKEND / "analyst" / "tool-manifest.generated.ts"

MANIFEST = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))


def _stringify(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def render_generated_ts(manifest: dict) -> str:
    out = []
    out.append("export const TOOL_NAMES = [")
    for tool in manifest["tools"]:
        out.append(f"    {_stringify(tool['name'])},")
    out.append("] as const;")
    out.append("")
    out.append("export const NAMESPACE_DESCRIPTIONS = {")
    for name, description in manifest["namespaces"].items():
        out.append(f"    {_stringify(name)}: {{ name: {_stringify(name)}, description: {_stringify(description)} }},")
    out.append("} as const;")
    out.append("")
    out.append("export const TOOL_NAMESPACES = {")
    for tool in manifest["tools"]:
        if tool.get("namespace"):
            out.append(f"    {_stringify(tool['name'])}: {_stringify(tool['namespace'])},")
    out.append("} as const;")
    out.append("")
    out.append("export const TOOL_PROMPT_GUIDELINES: Partial<Record<string, string[]>> = {")
    for tool in manifest["tools"]:
        guidelines = tool.get("guidelines") or []
        if guidelines:
            out.append(f"    {_stringify(tool['name'])}: [")
            for line in guidelines:
                out.append(f"        {_stringify(line)},")
            out.append("    ],")
    out.append("};")
    out.append("")
    return "\n".join(out)


def test_generated_ts_is_fresh():
    expected = render_generated_ts(MANIFEST)
    actual = GENERATED_PATH.read_text(encoding="utf-8")
    assert actual == expected, (
        "tool-manifest.generated.ts is stale; run 'node gen-manifest.mjs' in backend/analyst "
        "and commit the result")


def test_tool_names_unique_and_wellformed():
    names = [t["name"] for t in MANIFEST["tools"]]
    assert len(names) == len(set(names)), "duplicate tool names in manifest"
    for name in names:
        assert name == name.lower() and " " not in name, f"malformed tool name {name!r}"


def test_every_tool_namespace_declared():
    declared = set(MANIFEST["namespaces"])
    missing = [t["name"] for t in MANIFEST["tools"]
               if t.get("namespace") is not None and t.get("namespace") not in declared]
    assert not missing, f"tools with undeclared namespace: {missing}"


def test_no_orphan_namespaces():
    used = {t.get("namespace") for t in MANIFEST["tools"]}
    orphans = sorted(set(MANIFEST["namespaces"]) - used)
    assert not orphans, f"namespaces with no tools: {orphans}"


def test_warehouse_entrypoints_exist():
    names = {t["name"] for t in MANIFEST["tools"]}
    assert MANIFEST["warehouse_query_tool"] in names
    assert MANIFEST["warehouse_fallback_tool"] in names


def test_tool_order_matches_manifest():
    from analyst.tools import TOOL_ORDER
    declared = [t["name"] for t in MANIFEST["tools"]]
    assert list(TOOL_ORDER) == declared, (
        "python registry TOOL_ORDER drifted from manifest.json ordering")


def test_registry_constants_match_manifest():
    from analyst.tools import WAREHOUSE_FALLBACK_TOOL, WAREHOUSE_QUERY_TOOL
    assert WAREHOUSE_QUERY_TOOL == MANIFEST["warehouse_query_tool"]
    assert WAREHOUSE_FALLBACK_TOOL == MANIFEST["warehouse_fallback_tool"]


def test_guidelines_reference_only_real_tools():
    import re
    names = {t["name"] for t in MANIFEST["tools"]}
    problems = []
    for tool in MANIFEST["tools"]:
        for line in tool.get("guidelines") or []:
            for token in re.findall(r"\b(?:get|search|fetch)_[a-z0-9_]+\b", line):
                if token not in names:
                    problems.append(f"{tool['name']}: guideline references unknown tool {token!r}")
    assert not problems, "\n".join(problems)


def test_param_kinds_reference_valid_shapes():
    kinds = MANIFEST.get("param_kinds") or {}
    shared = set(MANIFEST.get("shared_params") or {})
    for kind, params in kinds.items():
        if isinstance(params, list):
            unknown = [p for p in params if not isinstance(p, str)]
            assert not unknown, f"param_kinds.{kind} holds non-string entries"
    assert shared, "shared_params must document shared parameter vocabulary"
