import importlib.util
import json
from pathlib import Path


def load_script(name):
    path = Path(__file__).parents[1] / "scripts" / name
    spec = importlib.util.spec_from_file_location(name.replace(".py", "_tested"), path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_runtime_proof_matrix_accepts_current_repo():
    runtime = load_script("runtime_proof_matrix.py")
    assert runtime.scan() == []


def test_runtime_proof_matrix_mutation_fixtures_fail():
    runtime = load_script("runtime_proof_matrix.py")
    assert runtime.mutation_failures() == []


def write_discovery_fixture(root):
    analyst = root / "backend" / "analyst"
    analyst.mkdir(parents=True)
    (analyst / "verify.py").write_text("", encoding="utf-8")
    (analyst / "package.json").write_text(json.dumps({"scripts": {"test": "node --test test/*.test.mjs"}}), encoding="utf-8")
    scripts = root / "backend" / "scripts"
    scripts.mkdir(parents=True)
    (scripts / "test_discovery_exemptions.json").write_text('{"exemptions": {}}', encoding="utf-8")
    tests = root / "backend" / "tests"
    tests.mkdir(parents=True)
    (tests / "test_example.py").write_text("def test_example():\n    assert True\n", encoding="utf-8")
    frontend = root / "frontend"
    frontend.mkdir(parents=True)
    (frontend / "package.json").write_text(json.dumps({"scripts": {"test": "tsx --test lib/*.test.ts"}}), encoding="utf-8")
    replay = frontend / "e2e" / "tests" / "replay"
    replay.mkdir(parents=True)
    (replay / "example.spec.ts").write_text("import { test } from '../../support/harness';\n", encoding="utf-8")


def test_discovery_accepts_owned_python_and_browser_tests(tmp_path):
    discovery = load_script("test_discovery.py")
    write_discovery_fixture(tmp_path)
    assert discovery.scan(tmp_path) == []


def test_discovery_rejects_orphan_python_test_mutations(tmp_path):
    discovery = load_script("test_discovery.py")
    write_discovery_fixture(tmp_path)
    nested = tmp_path / "backend" / "tests" / "nested" / "test_orphan.py"
    nested.parent.mkdir()
    nested.write_text("def test_orphan():\n    assert True\n", encoding="utf-8")
    failures = discovery.scan(tmp_path)
    assert any("backend/tests/nested/test_orphan.py" in failure for failure in failures)
    nested.unlink()
    shallow = tmp_path / "backend" / "tests" / "oracle_test.py"
    shallow.write_text("def test_oracle():\n    assert True\n", encoding="utf-8")
    failures = discovery.scan(tmp_path)
    assert any("backend/tests/oracle_test.py" in failure for failure in failures)
    orphan = tmp_path / "backend" / "tests" / "fixtures" / "zzqorphan.json"
    orphan.parent.mkdir()
    orphan.write_text("{}", encoding="utf-8")
    failures = discovery.scan(tmp_path)
    assert any("fixtures/zzqorphan.json" in failure and "not referenced" in failure for failure in failures)


def test_discovery_rejects_browser_spec_tier_ownership_mutations(tmp_path):
    discovery = load_script("test_discovery.py")
    write_discovery_fixture(tmp_path)
    tests = tmp_path / "frontend" / "e2e" / "tests"
    root_copy = tests / "example.spec.ts"
    root_copy.write_text((tests / "replay" / "example.spec.ts").read_text(encoding="utf-8"), encoding="utf-8")
    failures = discovery.scan(tmp_path)
    assert any("example.spec.ts" in failure and "no tier owns it" in failure for failure in failures)
    root_copy.unlink()
    integration = tests / "integration"
    integration.mkdir()
    integration.joinpath("example.spec.ts").write_text("import { test } from '../../support/harness';\n", encoding="utf-8")
    failures = discovery.scan(tmp_path)
    assert any("multiple tier owners" in failure for failure in failures)
    integration.joinpath("example.spec.ts").unlink()
    tests.joinpath("zzq-orphan.png").write_bytes(b"png")
    failures = discovery.scan(tmp_path)
    assert any("zzq-orphan.png" in failure and "not owned" in failure for failure in failures)
