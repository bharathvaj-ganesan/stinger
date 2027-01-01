#!/usr/bin/env bash
# Runs a small app with jobs and requests that fail on demand, and its pages at /admin, until Ctrl+C:
#
#   scripts/admin.sh [PORT]
#
# With CHECK=1 it uses every page in headless Chrome and ends. SHOTS=FOLDER keeps screenshots. WebAssembly needs a
# clang and a wasm-ld like `stinger dev`: set BLOOD_CC and BLOOD_WASM_LD where they are not found.
set -euo pipefail
cd "$(dirname "$0")/.."
port=${1:-8091}
work=$(mktemp -d)
trap 'kill "${server:-}" 2>/dev/null || :; rm -rf "$work"' EXIT
for folder in /opt/homebrew/opt/llvm/bin /opt/homebrew/opt/lld/bin /usr/lib/llvm-18/bin; do
  if [ -x "$folder/clang" ]; then : "${BLOOD_CC:=$folder/clang}"; fi
  if [ -x "$folder/wasm-ld" ]; then : "${BLOOD_WASM_LD:=$folder/wasm-ld}"; fi
done
export BLOOD_CC="${BLOOD_CC:-clang}" BLOOD_WASM_LD="${BLOOD_WASM_LD:-wasm-ld}"

mkdir "$work/web"
for program in admin.pages:admin shell:shell; do
  blood build "stinger.${program%%:*}.turn" --emit cdylib --target wasm32-unknown-unknown --opt z -o "$work/web/${program##*:}.wasm"
done
cat packages/page/app.js packages/ui/ui.js >"$work/web/app.js"
cat packages/ui/stinger.css packages/shell/shell.css packages/admin_pages/admin.css >"$work/web/app.css"
blood build stinger.admin.trial.main --dev -o "$work/trial"

cd "$work"
export DATABASE_URL=trial.db PORT=$port ADMIN_AUTH_KEY=a-key-for-the-trial-of-the-admin-pages FILES_DIR="$work/files" ORIGIN="http://localhost:$port"
./trial db migrate
./trial 2>server.log & server=$!
for _ in $(seq 100); do curl -fsS -o /dev/null "http://localhost:$port/health" 2>/dev/null && break; sleep 0.1; done
setup=$(grep -o '/setup?code=[A-Za-z0-9_-]*' server.log | head -1)
[ -n "$setup" ] || { cat server.log; exit 1; }
if [ -z "${CHECK:-}" ]; then echo "Open http://localhost:$port$setup, make the first account, and go to /admin."; wait "$server"; exit; fi
cd - >/dev/null
node scripts/admin.mjs "http://localhost:$port" "$setup" "${SHOTS:-}" || { tail -20 "$work/server.log"; exit 1; }
