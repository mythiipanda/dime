import importlib.util
import json
import sys
from pathlib import Path

_MODULE_PATH = Path(__file__).resolve().parent.parent / "shared" / "tools" / "league" / "trade_verdict.py"


def _load():
    spec = importlib.util.spec_from_file_location("trade_verdict", str(_MODULE_PATH))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main() -> int:
    payload = json.load(sys.stdin)
    module = _load()
    verdict = module.build_trade_verdict(
        payload["tool"], payload.get("rows"), payload.get("meta"), payload.get("legal"))
    json.dump({"verdict": verdict}, sys.stdout)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
