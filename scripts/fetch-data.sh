#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")/.."
if [ "$#" -gt 1 ] || { [ "$#" -eq 1 ] && [ "$1" != --replace ]; }; then
  echo "Usage: ./scripts/fetch-data.sh [--replace]" >&2
  exit 1
fi
DATASET="${DIME_WAREHOUSE_DATASET:-mythiix/dime-warehouse}"
REVISION="${DIME_WAREHOUSE_REVISION:-main}"
mkdir -p backend/data
TMP="$(mktemp -d backend/data/.dime-fetch.XXXXXXXX)"
trap 'rm -rf "$TMP"' EXIT INT TERM
base="https://huggingface.co/datasets/${DATASET}/resolve/${REVISION}"
hf_curl() {
  if [ -n "${HF_TOKEN:-}" ]; then
    set -- -H @- "$@"
  fi
  code="$(printf 'Authorization: Bearer %s\n' "${HF_TOKEN:-}" | curl -fsSL --retry 3 -w '%{http_code}' "$@")" || {
    case "$code" in
      401|403) echo "fetch-data: access denied for ${DATASET}. Set HF_TOKEN to a read token with access to the dataset. To work with your own files, run ./scripts/start.sh." >&2 ;;
      *) echo "fetch-data: could not download ${DATASET} at ${REVISION} (HTTP ${code:-unknown}). Check your connection, dataset and revision." >&2 ;;
    esac
    exit 1
  }
}
checksum() {
  if command -v sha256sum >/dev/null; then
    sha256sum "$1"
  else
    shasum -a 256 "$1"
  fi | awk '{print $1}'
}
hf_curl -o "$TMP/warehouse.duckdb.sha256" "${base}/warehouse.duckdb.sha256"
expected="$(awk '{print $1}' "$TMP/warehouse.duckdb.sha256")"
case "$expected" in
  *[!0-9a-fA-F]*) echo "fetch-data: invalid checksum in warehouse.duckdb.sha256" >&2; exit 1 ;;
esac
if [ "${#expected}" -ne 64 ]; then
  echo "fetch-data: invalid checksum length in warehouse.duckdb.sha256" >&2
  exit 1
fi
canonical="backend/data/warehouse.duckdb"
runtime="backend/data/warehouse-runtime.duckdb"
existing_checksum() {
  if [ -L "$1" ] || { [ -e "$1" ] && [ ! -f "$1" ]; }; then
    echo "fetch-data: $1 is not a regular file. Choose a different location for your own data." >&2
    return 1
  fi
  if [ -f "$1" ]; then
    current="$(checksum "$1")"
    if [ "$current" != "$expected" ] && [ "$2" != --replace ]; then
      echo "fetch-data: $1 differs from the download. Back up both warehouse files before running ./scripts/fetch-data.sh --replace." >&2
      return 1
    fi
    printf '%s' "$current"
  fi
}
installed="$(existing_checksum "$canonical" "${1:-}")"
runtime_installed="$(existing_checksum "$runtime" "${1:-}")"
source="$canonical"
if [ "$installed" != "$expected" ]; then
  hf_curl -o "$TMP/warehouse.duckdb" "${base}/warehouse.duckdb"
  actual="$(checksum "$TMP/warehouse.duckdb")"
  if [ "$actual" != "$expected" ]; then
    echo "fetch-data: checksum mismatch for warehouse.duckdb (got $actual)" >&2
    exit 1
  fi
  source="$TMP/warehouse.duckdb"
fi
if [ "$runtime_installed" != "$expected" ]; then
  cp "$source" "$TMP/warehouse-runtime.duckdb"
fi
if [ "$source" != "$canonical" ]; then
  mv "$source" "$canonical"
fi
if [ "$runtime_installed" != "$expected" ]; then
  mv "$TMP/warehouse-runtime.duckdb" "$runtime"
  echo "fetch-data: warehouse-runtime.duckdb synced to canonical ($expected)"
fi
ls -la backend/data/warehouse.duckdb
echo "fetch-data: warehouse ready at backend/data/warehouse.duckdb ($expected)"
