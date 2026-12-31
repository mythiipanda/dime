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

api_port=${DIME_API_PORT:-8010}
web_port=${DIME_WEB_PORT:-3000}
node -e 'function fail(message) { console.error(message); process.exit(1) }
const [major, minor] = process.versions.node.split(".").map(Number)
if (major < 22 || (major === 22 && minor < 19)) fail("Dime requires Node.js 22.19 or later.")
const ports = { DIME_API_PORT: process.argv[1], DIME_WEB_PORT: process.argv[2] }
if (ports.DIME_API_PORT === ports.DIME_WEB_PORT) fail("DIME_API_PORT and DIME_WEB_PORT must be different.")
// Mirror the Next.js browser port restrictions before npm ci. curl accepts these ports.
const blocked = [
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95,
  101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179,
  389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601,
  636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 5060, 5061, 6000, 6566,
  6665, 6666, 6667, 6668, 6669, 6697, 10080,
]
for (const [name, port] of Object.entries(ports)) {
  if (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535)
    fail("Invalid local port. Set " + name + " to a number from 1 to 65535.")
  if (blocked.includes(Number(port))) fail("Browsers block port " + port + ". Set " + name + " to another port.")
  require("node:net").createServer().once("error", () => {
    const hint = name === "DIME_WEB_PORT" ? " Reopen saved work on your usual web port." : ""
    fail(name + "=" + port + " is unavailable. Free that port or set " + name + " to another port." + hint)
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
set -- analyst/dist/host.js
if [ -f backend/.env ]; then set -- --env-file=.env "$@"; fi
(cd backend && node "$@" manifest "$DIME_EXPECTED_ASSET_MANIFEST")
(cd backend && exec env PORT="$api_port" node "$@") &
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
