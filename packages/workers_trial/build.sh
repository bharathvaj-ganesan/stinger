#!/usr/bin/env bash
# Puts a project together the way `stinger new` does, with the notes example as its app and a Worker
# beside it, and compiles the Worker to build/app.wasm. Needs clang and wasm-ld: set BLOOD_CC and
# BLOOD_WASM_LD if Blood does not find them.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
home=$(cd "$here/../.." && pwd)
project="$here/build/project"
rm -rf "$project"
mkdir -p "$project/vendor/stinger"
cp "$here"/project/*.blood "$project/"
cp -R "$home/examples/notes" "$project/app"
cp -R "$here/worker" "$project/worker"
for package in db http jobs workers; do
  cp -R "$home/packages/$package" "$project/vendor/stinger/"
  # As in a new project, vendored packages leave their tests behind.
  sed -i.bak -e '/^    test_caps: /d' -e '/^    test_deps: \[/,/^    \]/d' "$project/vendor/stinger/$package/package.blood"
done
find "$project" \( -name '*_tests.blood' -o -name '*.bak' \) -delete

cd "$project"
blood pkg lock
blood check
blood build stinger.workers_trial --emit cdylib --target wasm32-unknown-unknown --release -o "$here/build/app.wasm"
