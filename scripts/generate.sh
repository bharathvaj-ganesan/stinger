#!/usr/bin/env bash
# Makes a project with two resources from `stinger generate resource`, one referring to the other, and checks and
# tests it as it is. Then it uses both pages in headless Chrome, which needs Node:
#
#   scripts/generate.sh sqlite
#   STINGER_TEST_DATABASE_URL=postgres://... DATABASE_URL=postgres://... scripts/generate.sh postgres     (an empty database)
#
# SHOTS=FOLDER keeps screenshots. Set BLOOD_CC and BLOOD_WASM_LD as for `stinger dev`.
set -euo pipefail
db=${1:?usage: generate.sh sqlite|postgres}
home=$(cd "$(dirname "$0")/.." && pwd)
export PORT=${PORT:-18080}
work=$(cd "$(mktemp -d)" && pwd -P)
server=
clean() {
  [ -z "$server" ] || kill "$server" 2>/dev/null || :
  rm -rf "$work"
  # Blood keeps what it built for a project, also after the project is gone.
  local store
  for store in "${HOME:?}"/.cache/blood/v1/ws/*/; do
    if grep -qsF "\"physical_path\":\"$work/" "$store/origin"; then chmod -R u+w "$store"; rm -rf "$store"; fi
  done
}
trap clean EXIT

(cd "$home" && blood build stinger.cli.main --dev -o bin/stinger)
export PATH="$home/bin:$PATH"
cd "$work"
TIMEFORMAT='   took %R s'
time stinger new shop --db "$db" >/dev/null
cd shop
time stinger generate resource project name:text:max=100:unique 'status:choice(active,on_hold,done)' 'notes:longtext?' 'budget:int?:min=0'
time stinger generate resource task title:text 'project:ref(project)' 'due:date?' 'hours:number?:min=0:max=1000' done:bool points:int:min=1:max=10 >/dev/null
if [ "$db" = postgres ]; then sed -i.bak "s#^DATABASE_URL=.*#DATABASE_URL=${DATABASE_URL:?set it to an empty database}#" .env && rm .env.bak; fi
unset DATABASE_URL
stinger check
stinger test

stinger dev >dev.txt 2>&1 & server=$!
for _ in $(seq 600); do curl -s -o /dev/null "http://127.0.0.1:$PORT/login" && break; kill -0 "$server" 2>/dev/null || { cat dev.txt; exit 1; }; sleep 0.5; done
setup=$(sed -n 's/.*\(\/setup?code=[0-9a-f]*\).*/\1/p' dev.txt | tail -1)
[ -n "$setup" ] || { cat dev.txt; exit 1; }
node "$home/scripts/generate.mjs" "http://127.0.0.1:$PORT" "$setup" "${SHOTS:-}" || { tail -30 dev.txt; exit 1; }
