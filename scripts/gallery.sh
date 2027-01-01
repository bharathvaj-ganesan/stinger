#!/bin/sh
# Builds the gallery of components and serves it until Ctrl+C:
#
#   scripts/gallery.sh [PORT]
#
# With CHECK=1 it uses the gallery in headless Chrome and ends. SHOTS=FOLDER keeps screenshots. WebAssembly needs
# a clang and a wasm-ld like `stinger dev`: set BLOOD_CC and BLOOD_WASM_LD where they are not found.
set -eu
cd "$(dirname "$0")/.."
port=${1:-8090}
web=.stinger/gallery
mkdir -p "$web" bin
for folder in /opt/homebrew/opt/llvm/bin /opt/homebrew/opt/lld/bin /usr/lib/llvm-18/bin; do
  if [ -x "$folder/clang" ]; then : "${BLOOD_CC:=$folder/clang}"; fi
  if [ -x "$folder/wasm-ld" ]; then : "${BLOOD_WASM_LD:=$folder/wasm-ld}"; fi
done
export BLOOD_CC="${BLOOD_CC:-clang}" BLOOD_WASM_LD="${BLOOD_WASM_LD:-wasm-ld}"
blood build gallery.turn --emit cdylib --target wasm32-unknown-unknown --opt z -o "$web/app.wasm"
blood build gallery.main -o bin/gallery
cat packages/page/app.js packages/ui/ui.js > "$web/app.js"
cp packages/ui/stinger.css "$web/app.css"
if [ -z "${CHECK:-}" ]; then exec bin/gallery "$port"; fi
bin/gallery "$port" > "$web/server.log" 2>&1 < /dev/null &
server=$!
trap 'kill $server 2> /dev/null' EXIT
tries=0
until curl -fsS -o /dev/null "http://127.0.0.1:$port/" 2> /dev/null; do
  tries=$((tries + 1)); [ $tries -lt 50 ] || { cat "$web/server.log"; exit 1; }; sleep 0.1
done
node scripts/gallery.mjs "http://127.0.0.1:$port" ${SHOTS:+"$SHOTS"}
