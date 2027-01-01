#!/usr/bin/env bash
# Makes a project with `stinger new` and uses it the way a person would: check, test, migrate,
# serve, sign in, call, review a destructive migration, build a release. Prints every request.
#
#   scripts/smoke.sh sqlite
#   DATABASE_URL=postgres://... scripts/smoke.sh postgres     (an empty database)
#
# With BROWSER=1 it also uses `stinger dev` and the release in headless Chrome, which needs Node.
set -euo pipefail

db=${1:?usage: smoke.sh sqlite|postgres}
home=$(cd "$(dirname "$0")/.." && pwd)
port=${PORT:-18080}
work=$(cd "$(mktemp -d)" && pwd -P)
server=
# Blood keeps up to a gigabyte for each project it built, also after the project is gone.
clean() {
  [ -z "$server" ] || kill "$server" 2>/dev/null || :
  rm -rf "$work"
  local store
  for store in "${HOME:?}"/.cache/blood/v1/ws/*/; do
    if grep -qsF "\"physical_path\":\"$work/" "$store/origin"; then chmod -R u+w "$store"; rm -rf "$store"; fi
  done
}
trap clean EXIT
trap 'echo "smoke: failed at line $LINENO" >&2' ERR

say() { printf '\n== %s\n' "$*"; }
# Expects a command to end with a status.
ends() { local want=$1 got=0; shift; "$@" || got=$?; [ "$got" = "$want" ] || { echo "smoke: '$*' ended with $got, not $want" >&2; return 1; }; }
has() { grep -qF -- "$1" || { echo "smoke: no '$1' in the output" >&2; return 1; }; }
# The path with the code that opens the setup, from what a server printed.
setup_path() { sed -n 's/.*\(\/setup?code=[0-9a-f]*\).*/\1/p' "$1" | tail -1; }
answers() { for _ in $(seq "$1"); do curl -s -o /dev/null "http://127.0.0.1:$port/login" && return; sleep 0.5; done; return 1; }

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
export PORT=$port
stinger check
stinger test

say "the server does not start while a migration is pending"
ends 1 stinger db status
ends 1 ./bin/server 2>refused.txt
cat refused.txt
has "Pending: 1 accounts, 2 sessions, 3 key_value_store" <refused.txt

say "processes that migrate together apply it once"
stinger db plan
pids=()
for i in 1 2 3 4; do ./bin/server db migrate >"migrate$i.txt" 2>&1 & pids+=($!); done
for pid in "${pids[@]}"; do wait "$pid"; done
cat migrate?.txt
[ "$(cat migrate?.txt | grep -c '^Applied 1, 2, 3, 4, 5, 6, 7, 8, 9\.$')" = 1 ]
ends 0 stinger db status

# call STATUS METHOD PATH [curl arguments]: the answer is also left in answer.txt.
call() {
  local want=$1 method=$2 path=$3; shift 3
  printf '\n> %s %s %s\n' "$method" "$path" "${*//${token:-none}/TOKEN}"
  curl -sS -i -X "$method" "http://localhost:$port$path" "$@" | tr -d '\r' >answer.txt
  grep -iE '^(HTTP|content-type|x-request-id|www-auth|location|\{|\[)' answer.txt
  head -1 answer.txt | has " $want "
}

say "the first account needs the code from the log, and signs in"
./bin/server 2>server.log & server=$!
answers 20
here=(-H "Origin: http://localhost:$port")
call 303 GET / -H 'Accept: text/html'
call 422 POST /setup "${here[@]}" -d 'code=guess&email=ada@example.com&password=correct horse'
call 403 POST /setup -H 'Origin: https://evil.example' -d 'code=guess&email=ada@example.com&password=correct horse'
code=$(setup_path server.log); code=${code#*code=}
call 303 POST /setup "${here[@]}" -d "code=$code&email=ada@example.com&password=correct horse"
call 303 POST /setup "${here[@]}" -d "code=$code&email=eve@example.com&password=correct horse"
call 422 POST /login "${here[@]}" -d 'email=ada@example.com&password=wrong'
call 303 POST /login "${here[@]}" -d 'email=ada@example.com&password=correct horse'
token=$(sed -n 's/^Set-Cookie: session=\([^;]*\);.*/\1/p' answer.txt)
[ -n "$token" ]
for _ in 1 2 3 4 5; do call 422 POST /login "${here[@]}" -d 'email=eve@example.com&password=guess' >/dev/null; done
call 429 POST /login "${here[@]}" -d 'email=eve@example.com&password=guess'

say "the API creates, reads, updates, deletes and lists"
auth=(-H "Authorization: Bearer $token")
call 200 GET /api/todos "${auth[@]}"
call 201 POST /api/todos "${auth[@]}" -d '{"title":"First"}'
id=$(sed -n 's/.*"id":"\([^"]*\)".*/\1/p' answer.txt)
call 200 GET "/api/todos/$id" "${auth[@]}"
call 200 PUT "/api/todos/$id" "${auth[@]}" -d '{"title":"Changed","done":true}'
say "the page has the todo in its HTML"
call 200 GET / -H "Cookie: session=$token"
has '>Changed</span>' <answer.txt

say "and it refuses with typed problems"
call 401 POST /api/todos -d '{"title":"No"}'
has '"code":"unauthenticated"' <answer.txt
call 403 POST /api/todos -H "Cookie: session=$token" -H 'Origin: https://evil.example' -d '{"title":"No"}'
has '"code":"cross_site_request"' <answer.txt
call 422 POST /api/todos "${auth[@]}" -d '{"title":""}'
has '"code":"validation_failed"' <answer.txt
call 404 GET /api/todos/unknown "${auth[@]}"
has '"code":"not_found"' <answer.txt
call 204 DELETE "/api/todos/$id" "${auth[@]}"
call 404 GET "/api/todos/$id" "${auth[@]}"

say "a job of the app runs when an administrator starts it"
call 201 POST /api/todos "${auth[@]}" -d '{"title":"Old","done":true}'
call 201 POST /admin/api/jobs "${auth[@]}" -d '{"name":"todo_cleanup","input":{"days_to_keep":0}}'
job=$(sed -n 's/.*"id":"\([^"]*\)".*/\1/p' answer.txt)
for _ in $(seq 50); do call 200 GET "/admin/api/jobs/$job" "${auth[@]}" >/dev/null; grep -q '"state":"completed"' answer.txt && break; sleep 0.1; done
has '"output":{"deleted":1}' <answer.txt

say "a file goes up and comes back"
head -c 300000 /dev/urandom >photo.bin
curl -sS -H "Authorization: Bearer $token" -F "file=@photo.bin" "http://localhost:$port/api/files/upload" | has '"name":"photo.bin"'
curl -sS -H "Authorization: Bearer $token" "http://localhost:$port/api/files/download?path=photo.bin" | cmp - photo.bin

say "an AI client with a key adds a todo"
call 201 POST /api/mcp/keys "${auth[@]}" -d '{"name":"smoke","expires_in_days":1}' >/dev/null
secret=$(sed -n 's/.*"secret":"\([^"]*\)".*/\1/p' answer.txt)
call 200 POST /mcp -H "Authorization: Bearer $secret" -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -H 'MCP-Protocol-Version: 2025-11-25' -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"create_todo","arguments":{"title":"From an AI"}}}' >/dev/null
call 200 GET /api/todos "${auth[@]}"
has 'From an AI' <answer.txt

say "the internal area knows about the server, and super admins are named on it"
call 200 GET /admin/api/overview "${auth[@]}"
has '"healthy":true' <answer.txt
call 404 GET /api/users
stinger admin list | has 'ada@example.com'
ends 1 ./bin/server admin remove ada@example.com

say "signing in is limited"
for _ in $(seq 30); do curl -s -o /dev/null "${here[@]}" -d 'email=eve@example.com&password=guess' "http://localhost:$port/login"; done
call 429 POST /login "${here[@]}" -d 'email=ada@example.com&password=correct horse'

say "SIGTERM stops it cleanly, and it logged one line per request"
kill -TERM "$server"
ends 0 wait "$server"
server=
tail -2 server.log
[ "$(grep -c "$(sed -n 's/^X-Request-Id: //p' answer.txt)" server.log)" = 1 ]
if grep -F "$secret" server.log; then echo "smoke: the log holds an API key" >&2; exit 1; fi
has '"msg":"stopped"' <server.log
if grep -F "$token" server.log; then echo "smoke: the log holds a session token" >&2; exit 1; fi

say "a destructive migration needs approval of exactly that plan"
add_migration() {
  awk -v item="$1" '/^    \]$/ { print item } { print }' app/migrations.blood >m.tmp && mv m.tmp app/migrations.blood
}
add_migration '        sql.Migration { version: 10, name: "drop_todos", up: "DROP TABLE todos;" },'
ends 1 stinger db migrate | tee plan.txt
has "[destructive]" <plan.txt
plan_hash() { stinger db plan --json | sed -n 's/.*"hash":"\([0-9a-f]*\)".*/\1/p'; }
hash=$(plan_hash)
add_migration '        sql.Migration { version: 11, name: "tags", up: "CREATE TABLE tags (name TEXT PRIMARY KEY);" },'
ends 1 stinger db migrate --approve "$hash" 2>other.txt >/dev/null
cat other.txt
has "that approval is for another plan" <other.txt
ends 1 stinger db status
stinger db migrate --approve "$(plan_hash)"

say "an edited migration that was applied is refused"
sed -i.bak 's/DROP TABLE todos;/DROP TABLE  todos;/' app/migrations.blood
ends 1 stinger db migrate 2>edited.txt
cat edited.txt
has "Edited after they were applied: 10 drop_todos" <edited.txt
mv app/migrations.blood.bak app/migrations.blood

say "a route without an access rule keeps the server from starting"
sed -i.bak 's/\(@http.delete.*\) @stinger.http.session/\1/' app/todos.blood && rm app/todos.blood.bak
blood build server.main --dev -o bin/server
ends 1 ./bin/server 2>undeclared.txt
cat undeclared.txt
has "No access rule for DELETE /api/todos/{id}" <undeclared.txt

if [ "$db" = sqlite ]; then
  say "a release is one program that runs in an empty folder"
  cd "$work" && stinger new release --db sqlite >/dev/null && cd release
  stinger build
  mkdir "$work/empty" && cp bin/server "$work/empty/" && cd "$work/empty"
  export DATABASE_URL=app.db
  ./server db migrate
  ./server 2>server.log & server=$!
  answers 20
  call 200 GET "/setup"
  has '<p class="brand">Release</p>' <answer.txt
  for file in $(grep -o '/assets/[^"]*' answer.txt); do
    curl -sS -o /dev/null -w "$file %{http_code}, %{size_download} bytes\n" -H 'Accept-Encoding: br, gzip' "http://localhost:$port$file" | tee file.txt
    has " 200," <file.txt
  done
  if [ -n "${BROWSER:-}" ]; then
    say "the release in a browser"
    node "$home/scripts/browser.mjs" "http://127.0.0.1:$port" "$(setup_path server.log)" "${SHOTS:-}"
    kill -TERM "$server"; ends 0 wait "$server"; server=
    say "its settings, passkeys and AI clients in a browser"
    # A new database, and the address that passkeys belong to.
    rm -rf app.db* && ./server db migrate
    ORIGIN="http://localhost:$port" ./server 2>server.log & server=$!
    answers 20
    node "$home/scripts/settings.mjs" "http://localhost:$port" "$(setup_path server.log)" "${SHOTS:-}"
    kill -TERM "$server"; ends 0 wait "$server"; server=
    say "its files in a browser"
    rm -rf app.db* && ./server db migrate
    ./server 2>server.log & server=$!
    answers 20
    node "$home/scripts/files.mjs" "http://localhost:$port" "$(setup_path server.log)" "${SHOTS:-}"
  fi
  kill -TERM "$server"; ends 0 wait "$server"; server=
  unset DATABASE_URL

  if [ -n "${BROWSER:-}" ]; then
    say "stinger dev in a browser"
    cd "$work" && stinger new dev --db sqlite >/dev/null && cd dev
    stinger dev >dev.txt 2>&1 & server=$!
    answers 240 || { cat dev.txt; exit 1; }
    node "$home/scripts/dev.mjs" "http://127.0.0.1:$port" "$(setup_path dev.txt)" "$PWD" || { cat dev.txt; exit 1; }
    kill -INT "$server"; ends 0 wait "$server"; server=
  fi
fi

say "smoke: $db passed"
