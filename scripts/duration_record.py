import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from shared.duration_telemetry import append_duration_records, duration_record, iso_timestamp


def parse_args(argv):
    parser = argparse.ArgumentParser()
    parser.add_argument("--path", required=True)
    parser.add_argument("--runner", required=True)
    parser.add_argument("--kind", required=True)
    parser.add_argument("--suite", required=True)
    parser.add_argument("--subject")
    parser.add_argument("--started-ms", required=True, type=int)
    parser.add_argument("--finished-ms", required=True, type=int)
    parser.add_argument("--exit-code", required=True, type=int)
    return parser.parse_args(argv)


def main(argv=None):
    args = parse_args(sys.argv[1:] if argv is None else argv)
    duration_ms = max(0, args.finished_ms - args.started_ms)
    row = duration_record(
        args.runner,
        args.kind,
        args.suite,
        args.subject,
        "passed" if args.exit_code == 0 else "failed",
        args.exit_code,
        iso_timestamp(args.started_ms),
        duration_ms,
    )
    append_duration_records(args.path, [row])
    return 0


if __name__ == "__main__":
    sys.exit(main())
