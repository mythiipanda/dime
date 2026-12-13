import importlib.util
import json
from pathlib import Path


def load_parity_module():
    path = Path(__file__).parents[1] / "scripts" / "artifact_catalog_parity.py"
    spec = importlib.util.spec_from_file_location("artifact_catalog_parity_tested", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_typebox_field_extraction_covers_nested_required_and_optional_fields():
    parity = load_parity_module()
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
    assert parity.extract_artifact_typebox_fields(schema_sample)["table"] == {
        "required": {"kind", "title", "columns", "columns[].key", "columns[].label", "rows"},
        "optional": {"columns[].numeric", "footnote"},
    }


def test_typebox_field_comparison_fails_on_schema_and_catalog_mutations():
    parity = load_parity_module()
    expected = {
        "required": {"kind", "title", "rows"},
        "optional": {"footnote"},
    }
    mutated_schema = {
        "required": {"kind", "title", "rows", "schema_only"},
        "optional": set(),
    }
    failures = []
    parity.compare_field_inventory("mutation-test", mutated_schema, expected, failures)
    assert any("schema_only" in failure for failure in failures)
    assert any("footnote" in failure for failure in failures)

    mutated_catalog = {
        "required": {"kind", "title", "rows", "catalog_only"},
        "optional": {"footnote"},
    }
    catalog_failures = []
    parity.compare_field_inventory("mutation-test", expected, mutated_catalog, catalog_failures)
    assert any("catalog_only" in failure for failure in catalog_failures)


def test_live_catalog_field_inventory_matches_typebox_schemas():
    parity = load_parity_module()
    catalog_path = Path(__file__).parents[1] / "analyst" / "artifact-catalog.json"
    schema_path = Path(__file__).parents[1] / "analyst" / "artifact-schemas.ts"
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    failures = []
    parity.compare_typebox_fields(catalog, schema_path.read_text(encoding="utf-8"), failures)
    assert failures == []
    assert catalog["modelKinds"]["memo"]["typeboxSchema"] is True
    assert "sections[].heading" in catalog["modelKinds"]["memo"]["fields"]["required"]


def test_typebox_kind_extraction_ignores_frontend_payload_schema_literals():
    parity = load_parity_module()
    sample = """
const artifactSchemas = {
    table: Type.Object({
        kind: Type.Literal("table"),
        title: label
    }, { additionalProperties: false })
} as const;
const artifactPayloadSchemas = {
    trade_verdict: Type.Object({
        kind: Type.Literal("trade_verdict"),
        title: label
    }, { additionalProperties: false })
} as const;
"""
    assert parity.extract_typebox_kinds(sample) == {"table"}
    assert parity.extract_typebox_kinds('kind: Type.Literal("memo")') == {"memo"}


def test_routing_catalog_prompt_resolver_joins_chunks_slices_and_rows_exactly():
    parity = load_parity_module()
    catalog = {
        "runtimeSlices": {
            "route": {"chunks": ["middle-", "slice"]},
        },
        "warehouseRows": {
            "rows": {
                "silver_fixture": {"text": "row-text"},
            },
        },
        "systemPrompt": [
            "prefix;",
            {
                "segments": [
                    {"slice": "route"},
                    {"text": ";"},
                    {"row": "silver_fixture"},
                    {"chunks": [";suffix", "-exact"]},
                ],
            },
        ],
    }
    assert parity.system_prompt_from_catalog(catalog) == "prefix;\nmiddle-slice;row-text;suffix-exact"


def test_live_generated_prompt_resolution_exposes_artifact_contract_copy():
    parity = load_parity_module()
    prompt = parity.generated_system_prompt_text()
    visuals = parity.extract_runtime_visuals(prompt)
    shapes = parity.extract_shape_kinds(prompt)
    assert visuals == {"compare", "table", "chart", "histogram", "shot_chart", "scatter", "timeline", "player_card", "team_card", "memo", "trade_verdict", "cap_summary"}
    assert shapes == {"compare", "table", "chart", "histogram", "shot_chart", "timeline", "scatter", "memo"}
    assert "pct on 0-100 scale" in prompt
