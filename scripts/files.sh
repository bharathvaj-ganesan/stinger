#!/bin/sh
# Builds the file browser and serves it until Ctrl+C, with its files in .stinger/files/stored:
#
#   scripts/files.sh [PORT]
#
# With CHECK=1 it uses the page in headless Chrome and ends. SHOTS=FOLDER keeps screenshots. WebAssembly needs
# a clang and a wasm-ld like `stinger dev`: set BLOOD_CC and BLOOD_WASM_LD where they are not found.
set -eu
cd "$(dirname "$0")/.."
port=${1:-8091}
web=.stinger/files
mkdir -p "$web" bin
for folder in /opt/homebrew/opt/llvm/bin /opt/homebrew/opt/lld/bin /usr/lib/llvm-18/bin; do
  if [ -x "$folder/clang" ]; then : "${BLOOD_CC:=$folder/clang}"; fi
  if [ -x "$folder/wasm-ld" ]; then : "${BLOOD_WASM_LD:=$folder/wasm-ld}"; fi
done
export BLOOD_CC="${BLOOD_CC:-clang}" BLOOD_WASM_LD="${BLOOD_WASM_LD:-wasm-ld}"
blood build stinger.files_page.turn --emit cdylib --target wasm32-unknown-unknown --opt z -o "$web/files.wasm"
blood build stinger.shell.turn --emit cdylib --target wasm32-unknown-unknown --opt z -o "$web/shell.wasm"
blood build files_example.main -o bin/files
cat packages/page/app.js packages/ui/ui.js > "$web/app.js"
cat packages/ui/stinger.css packages/shell/shell.css packages/files_page/files.css > "$web/app.css"
if [ -z "${CHECK:-}" ]; then exec bin/files "$port"; fi
stored=$(mktemp -d)
bin/files "$port" "$stored" > "$web/server.log" 2>&1 < /dev/null &
server=$!
trap 'kill $server 2> /dev/null; rm -rf "$stored"' EXIT
tries=0
until curl -fsS -o /dev/null "http://127.0.0.1:$port/files" 2> /dev/null; do
  tries=$((tries + 1)); [ $tries -lt 50 ] || { cat "$web/server.log"; exit 1; }; sleep 0.1
done
node scripts/files.mjs "http://127.0.0.1:$port" ${SHOTS:+"$SHOTS"}
