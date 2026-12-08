import json
from pathlib import Path

import repo_policy

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "import_boundary_cases.json"


def test_python_import_boundary_fixtures():
    cases = json.loads(FIXTURE.read_text())["python"]
    for case in cases:
        violations = repo_policy.python_boundary_violations(case["path"], case["text"])
        assert len(violations) == case["violations"], case["name"]


def test_typescript_import_boundary_fixtures():
    cases = json.loads(FIXTURE.read_text())["typescript"]
    for case in cases:
        violations = repo_policy.typescript_boundary_violations(case["path"], case["text"])
        assert len(violations) == case["violations"], case["name"]


def test_import_scan_mutation_proof_multiline_and_require():
    text = "import {\n  host\n} from '../../backend/analyst/host.js';\nconst x = require('backend/analyst/host.js');\n"
    violations = repo_policy.typescript_boundary_violations("frontend/components/x.tsx", text)
    assert len(violations) == 2


def test_repo_policy_scan_fails_ci_for_layer_violations(tmp_path, monkeypatch):
    scanner = tmp_path / "backend" / "scripts" / "repo_policy.py"
    scanner.parent.mkdir(parents=True)
    scanner.write_text("scanner\n")
    shared = tmp_path / "backend" / "shared" / "tools" / "violating.py"
    shared.parent.mkdir(parents=True)
    shared.write_text("from analyst.host import runtime\n")
    frontend = tmp_path / "frontend" / "components" / "violating.tsx"
    frontend.parent.mkdir(parents=True)
    frontend.write_text("import host from '../../backend/analyst/host.js';\n")
    names = [
        "backend/scripts/repo_policy.py",
        "backend/shared/tools/violating.py",
        "frontend/components/violating.tsx",
    ]
    monkeypatch.setattr(repo_policy, "ROOT", tmp_path)
    monkeypatch.setattr(repo_policy, "SCRIPT", scanner)
    monkeypatch.setattr(repo_policy, "repository_files", lambda: names)
    violations = repo_policy.scan()
    assert "backend/shared/tools/violating.py" in violations
    assert "frontend/components/violating.tsx" in violations
    assert any("architectural import boundary" in reason for reason in violations["backend/shared/tools/violating.py"])
    assert any("architectural import boundary" in reason for reason in violations["frontend/components/violating.tsx"])
