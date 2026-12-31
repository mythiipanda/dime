#!/bin/sh
set -eu
umask 077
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
    if [ ! -r "$DIME_WAREHOUSE" ]; then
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
node -e 'for (const port of process.argv.slice(1)) {
  if (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535) { console.error("Invalid local port."); process.exit(1) }
  require("node:net").createServer().once("error", () => {
    console.error("Port " + port + " is unavailable. Set DIME_API_PORT and DIME_WEB_PORT to two free ports."); process.exit(1)
  }).listen(Number(port), "127.0.0.1", function () { this.close() })
}' "$api_port" "$web_port"

if [ ! -x backend/.venv/bin/python ]; then uv venv --python 3.11 backend/.venv; fi
if ! cmp -s backend/requirements.txt backend/.venv/.dime-requirements; then
  uv pip install --python backend/.venv/bin/python -r backend/requirements.txt
  cp backend/requirements.txt backend/.venv/.dime-requirements
fi
if [ ! -x backend/analyst/node_modules/.bin/tsc ]; then (cd backend/analyst && npm ci --ignore-scripts); fi
if [ ! -x frontend/node_modules/.bin/next ]; then (cd frontend && npm ci); fi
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
  trap - EXIT INT TERM
  if [ -n "$web" ]; then kill "$web" 2>/dev/null || true; fi
  kill "$host" 2>/dev/null || true
  wait "$host" 2>/dev/null || true
}
trap stop EXIT
trap 'exit 130' INT TERM
attempt=0
until curl -fs "$api/api/health" >/dev/null; do
  if ! kill -0 "$host" 2>/dev/null || [ "$attempt" -ge 60 ]; then
    echo "Could not start the Dime server at $api." >&2
    exit 1
  fi
  attempt=$((attempt + 1))
  sleep 1
done
echo "Open http://127.0.0.1:$web_port/project once Next.js is ready. Press Ctrl+C to stop Dime."
(cd frontend && exec env NEXT_PUBLIC_BACKEND_URL="$api" node node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port "$web_port") &
web=$!
wait "$web"
