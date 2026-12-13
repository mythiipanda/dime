import json
import re
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parents[2]
ANALYST = ROOT / "backend" / "analyst"
CATALOG = ANALYST / "artifact-catalog.json"
SUBMIT_TOOL = ANALYST / "submit-tool.ts"
ROUTING_CATALOG = ANALYST / "routing-catalog.json"
SCHEMAS = ANALYST / "artifact-schemas.ts"
PI_EXECUTION = ANALYST / "pi-execution.ts"
SKILL = ANALYST / "skills" / "visual-artifacts" / "SKILL.md"
SKILLS_DIR = ANALYST / "skills"
CONTRACT_TEST = ANALYST / "test" / "artifact-kind-contract.test.mjs"
GENERATIVE_TEST = ANALYST / "generative-props.test.mjs"
FRONTEND_TYPES = ROOT / "frontend" / "lib" / "stream" / "artifact-types.generated.ts"
FRONTEND_ARTIFACTS = ROOT / "frontend" / "lib" / "stream" / "artifacts.ts"
DESIGN = ROOT / "DESIGN.md"
GLOSSARY = ROOT / "GLOSSARY.md"
SCALE_SCAN_FILES = [SUBMIT_TOOL]


def read(path):
    return path.read_text(encoding="utf-8")


def routing_text_content(value, label):
    if isinstance(value, str):
        return value
    if not isinstance(value, dict):
        raise ValueError(f"{label} must be a routing text entry")
    if isinstance(value.get("text"), str):
        return value["text"]
    chunks = value.get("chunks")
    if isinstance(chunks, list) and all(isinstance(chunk, str) for chunk in chunks):
        return "".join(chunks)
    raise ValueError(f"{label} must carry text or string chunks")


def routing_part_text(part, catalog, slice_set, label):
    if isinstance(part, dict) and isinstance(part.get("slice"), str):
        slice_name = part["slice"]
        slices = catalog.get(slice_set, {})
        if slice_name not in slices:
            raise ValueError(f"{label} references missing {slice_set} slice {slice_name}")
        return routing_text_content(slices[slice_name], f"{label}.{slice_name}")
    if isinstance(part, dict) and isinstance(part.get("row"), str):
        row_name = part["row"]
        rows = catalog.get("warehouseRows", {}).get("rows", {})
        if row_name not in rows:
            raise ValueError(f"{label} references missing warehouse row {row_name}")
        return routing_text_content(rows[row_name], f"{label}.{row_name}")
    return routing_text_content(part, label)


def routing_entry_text(entry, catalog, slice_set, label):
    if isinstance(entry, dict) and isinstance(entry.get("segments"), list):
        return "".join(
            routing_part_text(part, catalog, slice_set, f"{label}.segments[{index}]")
            for index, part in enumerate(entry["segments"])
        )
    return routing_part_text(entry, catalog, slice_set, label)


def system_prompt_from_catalog(catalog):
    return "\n".join(
        routing_entry_text(entry, catalog, "runtimeSlices", f"systemPrompt[{index}]")
        for index, entry in enumerate(catalog["systemPrompt"])
    )


def generated_system_prompt_text():
    return system_prompt_from_catalog(json.loads(read(ROUTING_CATALOG)))


def load_catalog():
    raw = json.loads(read(CATALOG))
    model = raw.get("modelKinds", {})
    host = raw.get("hostInjectedKinds", {})
    scales = raw.get("fieldScales", {})
    if not model or not isinstance(model, dict):
        raise ValueError("catalog modelKinds must be a non-empty object")
    if not host or not isinstance(host, dict):
        raise ValueError("catalog hostInjectedKinds must be a non-empty object")
    return raw


def camel_to_snake(name):
    return re.sub(r"(?<!^)(?=[A-Z])", "_", name).lower()


def quoted_tokens(segment):
    return set(re.findall(r"['\"`]([a-z][a-z_]+)['\"`]", segment))


def backticked_tokens(segment):
    return set(re.findall(r"`([a-z][a-z_]+)`", segment))


def extract_known_kinds(text):
    match = re.search(r"KNOWN_ARTIFACT_KINDS[^=]*=\s*\[([^\]]+)\]", text)
    if not match:
        return None
    return set(re.findall(r'"([a-z_]+)"', match.group(1)))


def extract_description_kinds(text):
    match = re.search(r"Kinds: ([a-z_, ]+)\.", text)
    if not match:
        return None
    return {part.strip() for part in match.group(1).split(",") if part.strip()}


def extract_runtime_visuals(text):
    match = re.search(r"structured visuals \(([^)]+)\)", text)
    if not match:
        return None
    return set(re.findall(r"'([a-z_]+)'", match.group(1)))


def extract_typebox_kinds(text):
    match = re.search(r"(?:export\s+)?const\s+artifactSchemas\s*=\s*\{", text)
    if not match:
        return set(re.findall(r'kind: Type\.Literal\("([a-z_]+)"\)', text))
    brace = text.find("{", match.end() - 1)
    end = matching_delimiter(text, brace)
    segment = text[brace:end + 1] if end != -1 else text[brace:]
    return set(re.findall(r'kind: Type\.Literal\("([a-z_]+)"\)', segment))


def matching_delimiter(text, start, opening="{", closing="}"):
    depth = 0
    quote = None
    escaped = False
    for index in range(start, len(text)):
        char = text[index]
        if quote:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == quote:
                quote = None
            continue
        if char in ("'", '"', "`"):
            quote = char
            continue
        if char == opening:
            depth += 1
        elif char == closing:
            depth -= 1
            if depth == 0:
                return index
    return -1


def split_object_properties(body):
    parts = []
    start = 0
    depth = 0
    quote = None
    escaped = False
    for index, char in enumerate(body):
        if quote:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == quote:
                quote = None
            continue
        if char in ("'", '"', "`"):
            quote = char
            continue
        if char in "{[(":
            depth += 1
        elif char in "}])":
            depth -= 1
        elif char == "," and depth == 0:
            parts.append(body[start:index])
            start = index + 1
    parts.append(body[start:])
    properties = {}
    for part in parts:
        match = re.match(r"\s*(\w+)\s*:\s*([\s\S]*?)\s*$", part)
        if match:
            properties[match.group(1)] = match.group(2)
    return properties


def type_object_properties(text, position):
    brace = text.find("{", position)
    if brace == -1:
        return {}
    end = matching_delimiter(text, brace)
    if end == -1:
        return {}
    return split_object_properties(text[brace + 1:end])


def extract_optional_aliases(text):
    aliases = {}
    for match in re.finditer(r"const\s+(\w+)\s*=\s*Type\.Optional\s*\(", text):
        opening = text.find("(", match.end() - 1)
        closing = matching_delimiter(text, opening, "(", ")")
        if closing != -1:
            aliases[match.group(1)] = text[opening + 1:closing].strip()
    return aliases


def extract_artifact_typebox_fields(text):
    schemas = {}
    for match in re.finditer(r"(?:export\s+)?const\s+(\w+)\s*=\s*Type\.Object\s*\(", text):
        schemas[match.group(1)] = type_object_properties(text, match.end() - 1)
    artifact_match = re.search(r"const\s+artifactSchemas\s*=\s*\{", text)
    if not artifact_match:
        return {}
    brace = text.find("{", artifact_match.end() - 1)
    end = matching_delimiter(text, brace)
    if end == -1:
        return {}
    artifact_body = text[brace + 1:end]
    artifact_properties = {}
    for match in re.finditer(r"(\w+)\s*:\s*Type\.Object\s*\(", artifact_body):
        artifact_properties[match.group(1)] = type_object_properties(artifact_body, match.end() - 1)
    aliases = extract_optional_aliases(text)

    def resolved_expression(expression):
        expression = expression.strip()
        seen = set()
        while expression in aliases and expression not in seen:
            seen.add(expression)
            expression = aliases[expression].strip()
        return expression

    def optional_expression(expression):
        expression = expression.strip()
        return expression in aliases or "Type.Optional" in expression

    def flatten(properties, prefix="", seen=()):
        required = []
        optional = []
        for prop, raw_expression in properties.items():
            expression = resolved_expression(raw_expression)
            path = prefix + prop
            if optional_expression(raw_expression):
                optional.append(path)
            else:
                required.append(path)
            refs = [name for name in schemas if re.search(r"\b" + re.escape(name) + r"\b", expression)]
            for ref in refs:
                if ref in seen:
                    continue
                nested_required, nested_optional = flatten(schemas[ref], prefix + prop + "[].", seen + (ref,))
                required.extend(nested_required)
                optional.extend(nested_optional)
        return required, optional

    out = {}
    for kind, properties in artifact_properties.items():
        required, optional = flatten(properties)
        out[kind] = {"required": set(required), "optional": set(optional)}
    return out


def compare_field_inventory(label, actual, expected, failures):
    expected_required = set(expected.get("required", []))
    expected_optional = set(expected.get("optional", []))
    overlap = expected_required & expected_optional
    for path in sorted(overlap):
        failures.append(f"{label}: field '{path}' is declared both required and optional in the catalog")
    actual_required = set(actual.get("required", []))
    actual_optional = set(actual.get("optional", []))
    for path in sorted(expected_required - actual_required):
        failures.append(f"{label}: required field '{path}' missing from TypeBox schema")
    for path in sorted(actual_required - expected_required):
        failures.append(f"{label}: TypeBox required field '{path}' missing from canonical artifact catalog")
    for path in sorted(expected_optional - actual_optional):
        failures.append(f"{label}: optional field '{path}' missing from TypeBox schema")
    for path in sorted(actual_optional - expected_optional):
        failures.append(f"{label}: TypeBox optional field '{path}' missing from canonical artifact catalog")


def compare_typebox_fields(catalog, schema_text, failures):
    actual = extract_artifact_typebox_fields(schema_text)
    for kind, entry in catalog["modelKinds"].items():
        if not entry.get("typeboxSchema"):
            continue
        expected = entry.get("fields")
        label = f"artifact-schemas.ts {kind} payload fields"
        if not isinstance(expected, dict):
            failures.append(f"artifact-catalog.json: typebox kind '{kind}' lacks canonical fields")
            continue
        if kind not in actual:
            failures.append(f"{label}: kind missing from TypeBox artifact schemas")
            continue
        compare_field_inventory(label, actual[kind], expected, failures)


def extract_frontmatter_kinds(text):
    for line in text.splitlines()[:12]:
        if line.startswith("description:"):
            match = re.search(r"\(([^)]+)\)", line)
            if match:
                return {part.strip() for part in match.group(1).split(",") if part.strip()}
            return None
    return None


def extract_matrix_kinds(text):
    start = text.find("## 1. Artifact Selection Matrix")
    if start == -1:
        return None
    end = text.find("\n## ", start + 10)
    divider = text.find("\n---", start + 10)
    stops = [pos for pos in (end, divider) if pos != -1]
    section = text[start:min(stops)] if stops else text[start:]
    kinds = set()
    for line in section.splitlines():
        cells = [cell.strip() for cell in line.split("|")]
        if len(cells) < 4 or not cells[1] or cells[1].startswith("---") or "Query Intent" in cells[1]:
            continue
        found = re.findall(r"`([a-z][a-z_]+)`", cells[2])
        kinds.update(found)
    return kinds


def extract_union_kinds(text):
    match = re.search(r"export type DimeArtifact\s*=([^;]+);", text, re.S)
    if not match:
        return None
    return {camel_to_snake(name) for name in re.findall(r"\|\s*(\w+)ArtifactPayload", match.group(1))}


def extract_injected_kinds(text):
    return set(re.findall(r'artifacts\.push\(\{ kind: "([a-z_]+)"', text))


def extract_design_kinds(text):
    match = re.search(r"allowlisted artifact catalog\s*—\s*(.*?)—", text, re.S)
    if not match:
        return None
    return backticked_tokens(match.group(1))


def extract_glossary_kinds(text):
    match = re.search(r"\*\*Structured artifact\*\*:\n(.*?)(?:\n\n|_Avoid_)", text, re.S)
    if not match:
        return None
    return backticked_tokens(match.group(1))


def extract_js_const_kinds(text, name):
    match = re.search(name + r"\s*=\s*\[([^\]]+)\]", text)
    if not match:
        return None
    return set(re.findall(r'"([a-z_]+)"', match.group(1)))


def extract_shape_kinds(text):
    match = re.search(r"- Artifact shapes:([^\"]*)", text)
    if not match:
        return None
    return set(re.findall(r"'([a-z_]+)'\s*\(\{ kind:", match.group(1)))


def extract_contract_test_kinds(text):
    match = re.search(r"DOCUMENTED_KINDS\s*=\s*\[([^\]]+)\]", text)
    if not match:
        return None
    return set(re.findall(r'"([a-z_]+)"', match.group(1)))


def extract_resolver_kinds(text):
    match = re.search(r"ARTIFACT_RESOLVERS[^=]*=\s*\{(.*?)\};", text, re.S)
    if not match:
        return None
    return set(re.findall(r"^\s*([a-z_]+):\s*resolve", match.group(1), re.M))


SCALE_DECLARATION = re.compile(r"`?pct`?[^\n]{0,30}?\b(0-1|0-100)\b")


def scale_declarations(text):
    return [(match.group(1)) for match in SCALE_DECLARATION.finditer(text)]


def compare_kinds(label, actual, expected, failures):
    if actual is None:
        failures.append(f"{label}: could not extract an artifact kind list")
        return
    missing = sorted(expected - actual)
    extra = sorted(actual - expected)
    for kind in missing:
        failures.append(f"{label}: catalog kind '{kind}' missing from this copy")
    for kind in extra:
        failures.append(f"{label}: '{kind}' is not in the canonical artifact catalog")


def scan_scale_text(label, text, canonical, failures):
    declarations = scale_declarations(text)
    for scale in declarations:
        if scale != canonical:
            failures.append(f"{label}: shot_chart pct declared on a {scale} scale; canonical scale is {canonical}")
    return len(declarations)


def scan_scale_file(path, canonical, failures):
    label = path.relative_to(ROOT).as_posix()
    return scan_scale_text(label, read(path), canonical, failures)


def scan():
    failures = []
    try:
        catalog = load_catalog()
    except (OSError, json.JSONDecodeError, ValueError) as error:
        return [f"could not load canonical artifact catalog: {error}"]
    model = set(catalog["modelKinds"])
    host = set(catalog["hostInjectedKinds"])
    typebox = {kind for kind, entry in catalog["modelKinds"].items() if entry.get("typeboxSchema")}
    union = model | host
    submit_text = read(SUBMIT_TOOL)
    compare_kinds("submit-tool.ts KNOWN_ARTIFACT_KINDS", extract_known_kinds(submit_text), model, failures)
    compare_kinds("submit-tool.ts description Kinds list", extract_description_kinds(submit_text), model, failures)
    try:
        prompt_text = generated_system_prompt_text()
    except (OSError, TypeError, KeyError, ValueError, json.JSONDecodeError) as error:
        failures.append(f"routing-catalog.json systemPrompt could not resolve: {error}")
        prompt_text = None
    if prompt_text is not None:
        compare_kinds("routing-prompt.generated.ts structured visuals list", extract_runtime_visuals(prompt_text), model, failures)
    schema_text = read(SCHEMAS)
    compare_kinds("artifact-schemas.ts TypeBox schemas", extract_typebox_kinds(schema_text), typebox, failures)
    compare_typebox_fields(catalog, schema_text, failures)
    skill_text = read(SKILL)
    compare_kinds("visual-artifacts SKILL.md frontmatter", extract_frontmatter_kinds(skill_text), model, failures)
    compare_kinds("visual-artifacts SKILL.md selection matrix", extract_matrix_kinds(skill_text), model, failures)
    compare_kinds("frontend generated DimeArtifact union", extract_union_kinds(read(FRONTEND_TYPES)), union, failures)
    compare_kinds("pi-execution.ts host-injected kinds", extract_injected_kinds(read(PI_EXECUTION)), host, failures)
    compare_kinds("frontend ARTIFACT_RESOLVERS", extract_resolver_kinds(read(FRONTEND_ARTIFACTS)), union, failures)
    compare_kinds("DESIGN.md allowlisted catalog", extract_design_kinds(read(DESIGN)), model, failures)
    compare_kinds("GLOSSARY.md structured artifact entry", extract_glossary_kinds(read(GLOSSARY)), model, failures)
    compare_kinds("artifact-kind-contract.test.mjs DOCUMENTED_KINDS", extract_contract_test_kinds(read(CONTRACT_TEST)), model, failures)
    compare_kinds("generative-props.test.mjs knownKinds", extract_js_const_kinds(read(GENERATIVE_TEST), "knownKinds"), model, failures)
    payload = {kind for kind, entry in catalog["modelKinds"].items() if entry.get("emission") == "payload"}
    if prompt_text is not None:
        compare_kinds("routing-prompt.generated.ts artifact shapes bullet", extract_shape_kinds(prompt_text), payload, failures)
    scale = catalog.get("fieldScales", {}).get("shot_chart.pct", {}).get("scale")
    if not scale:
        failures.append("artifact-catalog.json: fieldScales missing shot_chart.pct scale")
    else:
        scan_files = list(SCALE_SCAN_FILES)
        scan_files.extend(sorted(SKILLS_DIR.glob("*/SKILL.md")))
        declared_in_submit = 0
        if prompt_text is not None:
            scan_scale_text("routing-prompt.generated.ts", prompt_text, scale, failures)
        for path in scan_files:
            count = scan_scale_file(path, scale, failures)
            if path == SUBMIT_TOOL:
                declared_in_submit = count
        if declared_in_submit == 0:
            failures.append("submit-tool.ts: no shot_chart pct scale declaration found in the model-facing description")
    return failures


def self_test():
    failures = []
    sample_description = 'Kinds: table, compare, chart, histogram, shot_chart, scatter, timeline, player_card, team_card, memo, trade_verdict, cap_summary. Exact minimal'
    expected_model = {"table", "compare", "chart", "histogram", "shot_chart", "scatter", "timeline", "player_card", "team_card", "memo", "trade_verdict", "cap_summary"}
    if extract_description_kinds(sample_description) != expected_model:
        failures.append("description extractor missed the full kind list")
    drifted = extract_description_kinds("Kinds: table, compare, chart.")
    found = []
    compare_kinds("self-test", drifted, expected_model, found)
    if not any("memo" in failure for failure in found):
        failures.append("drift detection did not flag a missing kind")
    union_sample = "export type DimeArtifact =\n  | TableArtifactPayload\n  | TradeVerdictArtifactPayload\n  | NotebookLinkArtifactPayload;\n"
    if extract_union_kinds(union_sample) != {"table", "trade_verdict", "notebook_link"}:
        failures.append(f"union extractor produced {sorted(extract_union_kinds(union_sample) or [])}")
    runtime_sample = "artifacts carry structured visuals ('compare', 'table', 'memo') alongside"
    if extract_runtime_visuals(runtime_sample) != {"compare", "table", "memo"}:
        failures.append("runtime visuals extractor failed")
    resolver_sample = "const ARTIFACT_RESOLVERS: Record<string, ArtifactResolver> = {\n  report_link: resolveReportLink,\n  chart: resolveChart,};"
    if extract_resolver_kinds(resolver_sample) != {"report_link", "chart"}:
        failures.append("resolver extractor failed")
    matrix_sample = "## 1. Artifact Selection Matrix\n\n| Query Intent / Data Shape | Optimal Artifact | Key Features |\n|---|---|---|\n| **One Player** | `player_card` | notes with `xMid` extra |\n| **Briefings** | `memo` | plain |\n"
    if extract_matrix_kinds(matrix_sample) != {"player_card", "memo"}:
        failures.append(f"matrix extractor produced {sorted(extract_matrix_kinds(matrix_sample) or [])}")
    if scale_declarations("zones:[{x,y,att,pct}]} pct 0-1;") != ["0-1"]:
        failures.append("scale scanner missed a 0-1 declaration")
    if scale_declarations("with pct on 0-100 scale") != ["0-100"]:
        failures.append("scale scanner missed a 0-100 declaration")
    if scale_declarations("const fractional = z.pct >= 0 && z.pct <= 1;") != []:
        failures.append("scale scanner false-positive on implementation comparison")
    if scale_declarations("express `pct` on a `0-100` percentage-point scale") != ["0-100"]:
        failures.append("scale scanner missed a backticked declaration")
    design_sample = "uses the allowlisted artifact catalog —\n  `player_card`, `team_card`, `table` — never generated JSX"
    if extract_design_kinds(design_sample) != {"player_card", "team_card", "table"}:
        failures.append("design extractor failed")
    glossary_sample = "**Structured artifact**:\nA typed deliverable (`table`, `compare`, or file/plot output) emitted.\n_Avoid_: x\n"
    if extract_glossary_kinds(glossary_sample) != {"table", "compare"}:
        failures.append("glossary extractor failed")
    shape_sample = '- Artifact shapes: \'compare\' ({ kind: \'compare\', title }), \'memo\' ({ kind: \'memo\', title, sections }).'
    if extract_shape_kinds(shape_sample) != {"compare", "memo"}:
        failures.append(f"shape extractor produced {sorted(extract_shape_kinds(shape_sample) or [])}")
    schema_sample = """
const optionalLabel = Type.Optional(Type.String({ minLength: 1 }));
const tableColumnSchema = Type.Object({
    key: label,
    label: label,
    numeric: Type.Optional(Type.Boolean())
}, { additionalProperties: false });
const artifactSchemas = {
    table: Type.Object({
        kind: Type.Literal("table"),
        title: label,
        columns: Type.Array(tableColumnSchema, { minItems: 1 }),
        rows: Type.Array(Type.Unknown(), { minItems: 1 }),
        footnote: optionalLabel
    }, { additionalProperties: false })
} as const;
"""
    extracted_fields = extract_artifact_typebox_fields(schema_sample)
    expected_table_fields = {
        "required": {"kind", "title", "columns", "columns[].key", "columns[].label", "rows"},
        "optional": {"columns[].numeric", "footnote"},
    }
    if extracted_fields.get("table") != expected_table_fields:
        failures.append(f"field extractor produced {extracted_fields.get('table')}")
    field_failures = []
    drifted_fields = {
        "required": {"kind", "title", "columns", "columns[].key", "columns[].label", "rows", "columns[].drifted"},
        "optional": {"footnote"},
    }
    compare_field_inventory("self-test", drifted_fields, expected_table_fields, field_failures)
    if not any("columns[].drifted" in failure for failure in field_failures):
        failures.append("field drift detection did not flag a schema-only required field")
    if not any("columns[].numeric" in failure for failure in field_failures):
        failures.append("field drift detection did not flag a catalog-only optional field")
    for failure in failures:
        print(f"FAIL  {failure}")
    if failures:
        print(f"FAIL  {len(failures)} self-test case(s) failed")
        return 1
    print("PASS  artifact catalog parity extractor and scale self-test cases")
    return 0


def main(argv):
    if "--self-test" in argv:
        return self_test()
    failures = scan()
    for failure in failures:
        print(f"FAIL  {failure}")
    if failures:
        print(f"FAIL  {len(failures)} artifact catalog parity violation(s)")
        return 1
    print("PASS  every artifact catalog copy agrees with backend/analyst/artifact-catalog.json")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
