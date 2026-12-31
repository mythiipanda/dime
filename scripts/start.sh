#!/bin/sh
set -eu
umask 077
unset CDPATH
cd "$(dirname "$0")/.."

case "${1:-}" in
  "") export DIME_IMPORTS_ONLY=1 ;;
  --warehouse)
    export DIME_IMPORTS_ONLY=0
    case "${DIME_WAREHOUSE:-}" in
      "") export DIME_WAREHOUSE="$PWD/backend/data/warehouse.duckdb" ;;
      /*) ;;
      *) export DIME_WAREHOUSE="$PWD/$DIME_WAREHOUSE" ;;
    esac
    if [ ! -f "$DIME_WAREHOUSE" ] || [ ! -r "$DIME_WAREHOUSE" ]; then
      echo "No NBA warehouse found. Run ./scripts/start.sh to use your own files or see README.md for warehouse setup." >&2
      exit 1
    fi ;;
  *) echo "Usage: ./scripts/start.sh [--warehouse]" >&2; exit 1 ;;
esac

for tool in node npm uv curl; do
  command -v "$tool" >/dev/null || { echo "Install $tool before starting Dime. See README.md." >&2; exit 1; }
done
node -e 'const [major, minor] = process.versions.node.split(".").map(Number)
if (major < 22 || (major === 22 && minor < 19)) { console.error("Dime requires Node.js 22.19 or later."); process.exit(1) }'

api_port=${DIME_API_PORT:-8010}
web_port=${DIME_WEB_PORT:-3000}
node -e 'const ports = process.argv.slice(1)
if (ports.some(port => !/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535)) { console.error("Invalid local port."); process.exit(1) }
if (ports[0] === ports[1]) { console.error("DIME_API_PORT and DIME_WEB_PORT must be different."); process.exit(1) }
for (const port of ports) {
  require("node:net").createServer().once("error", () => {
    console.error("Port " + port + " is unavailable. Set DIME_API_PORT and DIME_WEB_PORT to two free ports."); process.exit(1)
  }).listen(Number(port), "127.0.0.1", function () { this.close() })
}' -- "$api_port" "$web_port"

if [ ! -x backend/.venv/bin/python ]; then uv venv --python 3.11 backend/.venv; fi
if ! cmp -s backend/requirements.txt backend/.venv/.dime-requirements; then
  uv pip install --python backend/.venv/bin/python -r backend/requirements.txt
  cp backend/requirements.txt backend/.venv/.dime-requirements
fi
install_node_deps() (
  cd "$1"
  stamp=node_modules/.dime-package-lock.json
  if [ -x "node_modules/.bin/$2" ] && cmp -s package-lock.json "$stamp"; then exit 0; fi
  echo "Installing $1 dependencies…"
  shift 2
  # A partial npm ci can leave the executable behind. Only stamp a successful install.
  rm -f "$stamp"
  if ! npm ci --include=dev "$@"; then
    echo "Dependency install failed. Check the npm errors above and retry." >&2
    exit 1
  fi
  cp package-lock.json "$stamp"
)
install_node_deps backend/analyst tsc --ignore-scripts
install_node_deps frontend next
(cd backend/analyst && npm run build)

api="http://127.0.0.1:$api_port"
export CORS_ALLOWED_ORIGINS="http://localhost:$web_port,http://127.0.0.1:$web_port"
export DIME_EXPECTED_ASSET_MANIFEST="$PWD/backend/manifest/local.json"
export DIME_HOST=127.0.0.1
export PATH="$PWD/backend/.venv/bin:$PATH"
(cd backend && node --env-file-if-exists=.env analyst/dist/host.js manifest "$DIME_EXPECTED_ASSET_MANIFEST")
(cd backend && exec env PORT="$api_port" node --env-file-if-exists=.env analyst/dist/host.js) &
host=$!
web=""
stop() {
  trap '' HUP INT TERM
  if [ -n "$web" ]; then kill "$web" 2>/dev/null || true; fi
  kill "$host" 2>/dev/null || true
  if [ -n "$web" ]; then wait "$web" 2>/dev/null || true; fi
  wait "$host" 2>/dev/null || true
}
trap stop EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

running() {
  kill -0 "$host" 2>/dev/null && { [ -z "$web" ] || kill -0 "$web" 2>/dev/null; }
}
wait_ready() {
  attempt=0
  while running; do
    if curl -q --noproxy '*' -fs --max-time 90 "$1" >/dev/null; then
      if running; then return 0; fi
      break
    else
      status=$?
    fi
    attempt=$((attempt + 1))
    # Retry connection refusals while starting, never a failed page compilation.
    if [ "$status" -ne 7 ] || [ "$attempt" -ge 60 ]; then break; fi
    sleep 1
  done
  echo "Could not load $1. Check the startup errors above." >&2
  exit 1
}
wait_ready "$api/api/health"
(cd frontend && exec env NEXT_PUBLIC_BACKEND_URL="$api" node node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port "$web_port") &
web=$!
project="http://127.0.0.1:$web_port/project"
wait_ready "$project"
printf '\nOpen %s\nPress Ctrl+C to stop Dime.\n' "$project"

# POSIX sh cannot wait for the first of two processes to exit.
while running; do sleep 1; done
echo "A Dime service stopped unexpectedly. Check the errors above and run ./scripts/start.sh again." >&2
exit 1
