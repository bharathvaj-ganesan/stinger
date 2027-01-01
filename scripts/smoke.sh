#!/usr/bin/env bash
# Makes a project with `stinger new` and uses it the way a person would: check, test, migrate,
# serve, call, review a destructive migration. Prints every request and answer.
#
#   scripts/smoke.sh sqlite
#   DATABASE_URL=postgres://... scripts/smoke.sh postgres     (an empty database)
set -euo pipefail

db=${1:?usage: smoke.sh sqlite|postgres}
home=$(cd "$(dirname "$0")/.." && pwd)
port=${PORT:-18080}
work=$(mktemp -d)
server=
trap '[ -z "$server" ] || kill "$server" 2>/dev/null || :; rm -rf "$work"' EXIT
trap 'echo "smoke: failed at line $LINENO" >&2' ERR

say() { printf '\n== %s\n' "$*"; }
# Expects a command to end with a status.
ends() { local want=$1 got=0; shift; "$@" || got=$?; [ "$got" = "$want" ] || { echo "smoke: '$*' ended with $got, not $want" >&2; return 1; }; }
has() { grep -qF -- "$1" || { echo "smoke: no '$1' in the output" >&2; return 1; }; }

(cd "$home" && blood build stinger.cli.main --dev -o bin/stinger)
export PATH="$home/bin:$PATH"
cd "$work"

say "a new project checks and passes its tests"
stinger new shop --db "$db"
cd shop
if [ "$db" = postgres ]; then
  sed -i.bak "s#^DATABASE_URL=.*#DATABASE_URL=${DATABASE_URL:?set it to an empty database}#" .env && rm .env.bak
fi
unset DATABASE_URL
token=$(sed -n 's/^API_TOKEN=//p' .env)
export PORT=$port
stinger check
stinger test

say "the server does not start while a migration is pending"
ends 1 stinger db status
ends 1 ./bin/app 2>refused.txt
cat refused.txt
has "Pending: 1 create_notes" <refused.txt

say "processes that migrate together apply it once"
stinger db plan
pids=()
for i in 1 2 3 4; do ./bin/app db migrate >"migrate$i.txt" 2>&1 & pids+=($!); done
for pid in "${pids[@]}"; do wait "$pid"; done
cat migrate?.txt
[ "$(cat migrate?.txt | grep -c '^Applied 1\.$')" = 1 ]
ends 0 stinger db status

start() {
  ./bin/app 2>server.log & server=$!
  for _ in $(seq 100); do curl -s -o /dev/null "http://127.0.0.1:$port/" && return; sleep 0.1; done
  cat server.log >&2
  return 1
}
# call STATUS METHOD PATH [curl arguments]: the answer is also left in answer.txt.
call() {
  local want=$1 method=$2 path=$3; shift 3
  printf '\n> %s %s %s\n' "$method" "$path" "${*//$token/TOKEN}"
  curl -sS -i -X "$method" "http://127.0.0.1:$port$path" "$@" | tr -d '\r' >answer.txt
  grep -iE '^(HTTP|content-type|x-request-id|www-auth|$|\{|\[)' answer.txt
  echo
  head -1 answer.txt | has " $want "
}
auth=(-H "Authorization: Bearer $token")

say "the API creates, reads, updates, deletes and lists"
start
call 200 GET /notes
call 201 POST /notes "${auth[@]}" -d '{"title":"First","body":"Hello"}'
id=$(sed -n 's/.*"id":"\([^"]*\)".*/\1/p' answer.txt)
call 200 GET "/notes/$id"
call 200 PUT "/notes/$id" "${auth[@]}" -d '{"title":"Changed"}'
call 200 GET /notes
has '"title":"Changed"' <answer.txt
say "and it refuses with typed problems"
call 401 POST /notes -d '{"title":"No"}'
has '"code":"unauthenticated"' <answer.txt
call 422 POST /notes "${auth[@]}" -d '{"title":""}'
has '"code":"validation_failed"' <answer.txt
call 404 GET /notes/unknown
has '"code":"not_found"' <answer.txt
call 204 DELETE "/notes/$id" "${auth[@]}"
call 404 GET "/notes/$id"

say "SIGTERM stops it cleanly, and it logged one line per request"
kill -TERM "$server"
ends 0 wait "$server"
server=
tail -2 server.log
[ "$(grep -c "$(sed -n 's/^X-Request-Id: //p' answer.txt)" server.log)" = 1 ]
has '"msg":"stopped"' <server.log

say "a destructive migration needs approval of exactly that plan"
add_migration() {
  awk -v item="$1" '/^    \]$/ { print item } { print }' app/migrations.blood >m.tmp && mv m.tmp app/migrations.blood
}
add_migration '        sql.Migration { version: 2, name: "drop_notes", up: "DROP TABLE notes;" },'
ends 1 stinger db migrate | tee plan.txt
has "[destructive]" <plan.txt
hash=$(stinger db plan --json | sed -n 's/.*"hash":"\([0-9a-f]*\)".*/\1/p')
add_migration '        sql.Migration { version: 3, name: "tags", up: "CREATE TABLE tags (name TEXT PRIMARY KEY);" },'
ends 1 stinger db migrate --approve "$hash" 2>other.txt >/dev/null
cat other.txt
has "that approval is for another plan" <other.txt
ends 1 stinger db status
hash=$(stinger db plan --json | sed -n 's/.*"hash":"\([0-9a-f]*\)".*/\1/p')
stinger db migrate --approve "$hash"

say "an edited migration that was applied is refused"
sed -i.bak 's/DROP TABLE notes;/DROP TABLE  notes;/' app/migrations.blood
ends 1 stinger db migrate 2>edited.txt
cat edited.txt
has "Edited after they were applied: 2 drop_notes" <edited.txt
mv app/migrations.blood.bak app/migrations.blood

say "a route without an access rule keeps the server from starting"
sed -i.bak 's/ @stinger.http.admin//' app/notes.blood && rm app/notes.blood.bak
blood build app.main --dev -o bin/app
ends 1 ./bin/app 2>undeclared.txt
cat undeclared.txt
has "No access rule for DELETE /notes/{id}" <undeclared.txt

say "smoke: $db passed"
