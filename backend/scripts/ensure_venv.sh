#!/usr/bin/env bash
set -euo pipefail

VENV_HOME="${DIME_VENV_HOME:-$HOME/venvs/dime-backend}"
LINK="$(cd "$(dirname "$0")/.." && pwd)/.venv"

if [ -L "$LINK" ]; then
  target="$(readlink "$LINK")"
  if [ "$target" = "$VENV_HOME" ] && [ -x "$VENV_HOME/bin/python" ]; then
    exit 0
  fi
  if [ -x "$target/bin/python" ] && [ "$target" != "$VENV_HOME" ]; then
    echo "foreign venv at $target — venvs are non-relocatable, recreating at $VENV_HOME" >&2
    rm "$LINK"
  else
    rm -f "$LINK"
  fi
elif [ -d "$LINK" ] && [ -x "$LINK/bin/python" ]; then
  echo "in-tree venv is non-relocatable — recreating at $VENV_HOME and removing" >&2
  rm -rf "$LINK"
elif [ -e "$LINK" ]; then
  rm -f "$LINK"
fi

if [ ! -x "$VENV_HOME/bin/python" ]; then
  echo "creating venv at $VENV_HOME" >&2
  mkdir -p "$(dirname "$VENV_HOME")"
  python3 -m venv "$VENV_HOME"
  "$VENV_HOME/bin/pip" install -q -r "$(dirname "$LINK")/requirements.txt" -r "$(dirname "$LINK")/requirements-test.txt" 2>&1 | tail -1
fi

ln -sfn "$VENV_HOME" "$LINK"
echo "venv ready: $LINK -> $VENV_HOME"
