import importlib.util
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
SCRIPT = BACKEND / "scripts" / "write_skill_content_pins.py"
TEST_MODULE = BACKEND / "tests" / "test_skill_content_pins.py"


def _load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_pin_script_references_only_existing_test_helpers():
    module = _load(TEST_MODULE, "skill_content_pins_test_for_script_guard")
    for helper in ("_serialize", "_relative", "_pin", "_skill_paths", "PINS"):
        assert hasattr(module, helper), f"script depends on missing helper {helper}"


def test_pin_script_regeneration_matches_live_pins(tmp_path):
    module = _load(TEST_MODULE, "skill_content_pins_test_for_regen")
    regenerated = module._serialize({
        "files": {
            module._relative(path): module._pin(path)
            for path in module._skill_paths()
        }
    })
    assert module.PINS.read_bytes() == regenerated
