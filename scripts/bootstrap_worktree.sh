#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat >&2 <<'USAGE'
usage: bootstrap_worktree.sh <name> [base-ref] [--skip-npm] [--port N]

Creates a ready-to-run git worktree of this repo at $HOME/dime-<name>-wt:
  - guards against self-linking, nested paths and symlink targets
  - copies backend/.env and the warehouse files as real copies
    (symlinked duckdb files break concurrent hosts silently)
  - symlinks backend/.venv from the main checkout (running ensure_venv.sh
    first if it is missing or broken)
  - runs npm ci + build in backend/analyst unless --skip-npm
  - with --port N, fails if the port is already occupied
  - preflight-verifies warehouse files, venv and the analyst build
USAGE
  exit 2
}

NAME=""
BASE_REF="origin/dev"
SKIP_NPM=0
PORT=""
POSITIONAL=()
while [ $# -gt 0 ]; do
  case "$1" in
    --skip-npm) SKIP_NPM=1 ;;
    --port) PORT="${2:?--port needs a value}"; shift ;;
    --port=*) PORT="${1#--port=}" ;;
    --*) echo "unknown flag: $1" >&2; usage ;;
    *) POSITIONAL+=("$1") ;;
  esac
  shift
done
if [ "${#POSITIONAL[@]}" -gt 0 ]; then NAME="${POSITIONAL[0]}"; fi
if [ "${#POSITIONAL[@]}" -gt 1 ]; then BASE_REF="${POSITIONAL[1]}"; fi
if [ "${#POSITIONAL[@]}" -gt 2 ]; then echo "unexpected extra arguments" >&2; usage; fi
[ -n "$NAME" ] || usage

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DIME_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
TARGET="$HOME/dime-${NAME}-wt"

resolve() { readlink -f "$1" 2>/dev/null || echo "$1"; }

if [ "$(resolve "$TARGET")" = "$(resolve "$DIME_ROOT")" ]; then
  echo "FATAL: TARGET resolves to the main checkout itself" >&2
  exit 1
fi
case "$(resolve "$TARGET")" in
  "$(resolve "$DIME_ROOT")"/*)
    echo "FATAL: TARGET resolves inside the main checkout" >&2
    exit 1
    ;;
esac
if [ -L "$TARGET" ]; then
  echo "FATAL: TARGET is a symlink — refusing to remove near symlinked paths" >&2
  exit 1
fi
if [ -n "$PORT" ]; then
  if command -v lsof >/dev/null 2>&1 && lsof -ti "tcp:$PORT" >/dev/null 2>&1; then
    echo "FATAL: port $PORT is already occupied" >&2
    exit 1
  fi
fi
if [ -e "$TARGET" ]; then
  echo "removing pre-existing $TARGET"
  rm -rf "$TARGET"
fi

git -C "$DIME_ROOT" worktree add "$TARGET" -b "wt-${NAME}-$(date +%s)" "$BASE_REF" >&2

if [ -f "$DIME_ROOT/backend/.env" ]; then
  cp "$DIME_ROOT/backend/.env" "$TARGET/backend/.env"
else
  echo "WARNING: no backend/.env in the main checkout — copy one before running the host" >&2
fi

if [ ! -e "$DIME_ROOT/backend/.venv/bin/python" ]; then
  echo "main venv missing or broken — running ensure_venv.sh first" >&2
  bash "$DIME_ROOT/backend/scripts/ensure_venv.sh" >&2
fi
if [ -L "$DIME_ROOT/backend/.venv" ] && [ ! -e "$DIME_ROOT/backend/.venv" ]; then
  echo "FATAL: main .venv is a dangling symlink after ensure — refusing to propagate" >&2
  exit 1
fi
ln -sfn "$DIME_ROOT/backend/.venv" "$TARGET/backend/.venv"

mkdir -p "$TARGET/backend/data"
DATASRC="$DIME_ROOT/backend/data"
copied_any=0
for f in warehouse-runtime.duckdb warehouse.duckdb state.duckdb data_dictionary.json; do
  if [ -f "$DATASRC/$f" ]; then
    cp "$DATASRC/$f" "$TARGET/backend/data/$f"
    copied_any=1
  fi
done
if [ ! -f "$TARGET/backend/data/warehouse.duckdb" ] && [ -f "$TARGET/backend/data/warehouse-runtime.duckdb" ]; then
  cp "$TARGET/backend/data/warehouse-runtime.duckdb" "$TARGET/backend/data/warehouse.duckdb"
fi
for d in pi-sources pi-private; do
  [ -d "$DATASRC/$d" ] && cp -r "$DATASRC/$d" "$TARGET/backend/data/$d"
done
[ "$copied_any" -eq 1 ] || echo "WARNING: no warehouse files found in $DATASRC — backend reads will fail until one is provisioned" >&2

if [ "$SKIP_NPM" -eq 0 ]; then
  (cd "$TARGET/backend/analyst" && npm ci --ignore-scripts >/dev/null 2>&1 && npm run build >/dev/null 2>&1) || {
    echo "FATAL: analyst npm ci/build failed in $TARGET" >&2
    exit 1
  }
fi

preflight_fail=0
if [ "$copied_any" -eq 1 ]; then
  for f in backend/data/warehouse.duckdb backend/data/warehouse-runtime.duckdb; do
    if [ -e "$TARGET/$f" ] && { [ -L "$TARGET/$f" ] || [ ! -f "$TARGET/$f" ]; }; then
      echo "FATAL preflight: $f is a symlink or not a regular file in $TARGET" >&2
      preflight_fail=1
    fi
  done
fi
[ -x "$TARGET/backend/.venv/bin/python" ] || { echo "FATAL preflight: backend/.venv/bin/python not executable" >&2; preflight_fail=1; }
if [ "$SKIP_NPM" -eq 0 ] && [ ! -f "$TARGET/backend/analyst/dist/host.js" ]; then
  echo "FATAL preflight: backend/analyst/dist/host.js missing (build failed)" >&2
  preflight_fail=1
fi
[ "$preflight_fail" -eq 0 ] || exit 1

echo "ready: $TARGET"
