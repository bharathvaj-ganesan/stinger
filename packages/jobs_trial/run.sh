#!/usr/bin/env bash
# Starts real processes that share one queue, and kills one in the middle of a job.
#
#   packages/jobs_trial/run.sh                                      (SQLite, in a temporary folder)
#   DATABASE_URL=postgres://... packages/jobs_trial/run.sh          (an empty database)
set -euo pipefail

home=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
export DATABASE_URL=${DATABASE_URL:-$work/trial.db}
pids=()
trap 'for p in "${pids[@]:-}"; do [ -z "$p" ] || kill -9 "$p" 2>/dev/null || :; done; rm -rf "$work"' EXIT
trap 'echo "trial: failed at line $LINENO" >&2; tail -n 5 "$work"/*.log >&2 || :' ERR

(cd "$home" && blood build stinger.jobs_trial.main --dev -o "$work/trial")
trial="$work/trial"

# start PORT: a server with a worker. Its process ID is in $started.
start() {
  "$trial" work "$1" 2>"$work/$1.log" &
  started=$!
  pids+=("$started")
  until_true 100 curl -sf -o /dev/null -H 'Authorization: Bearer trial' "http://127.0.0.1:$1/jobs/stats"
}
# until_true TENTHS COMMAND...: waits for the command to succeed.
until_true() { local left=$1; shift; until "$@"; do left=$((left - 1)); [ "$left" -gt 0 ] || return 1; sleep 0.1; done; }
api() { curl -sS -H 'Authorization: Bearer trial' "http://127.0.0.1:$1/jobs/$2"; }
job_is() { api "$1" "$2" | grep -q "\"state\":\"$3\""; }
marked() { api "$1" stats | grep -q "\"completed\":$2,"; }
runs() { "$trial" report | grep -q "^$1 "; }

"$trial" migrate

echo "== a process is killed in the middle of a job, and another one runs the job again"
start 18191
first=$started
job=$("$trial" hang)
until_true 100 runs "runs=1 jobs=1"
job_is 18191 "$job" active
kill -9 "$first"
wait "$first" 2>/dev/null || :
start 18192
second=$started
until_true 150 job_is 18192 "$job" completed
"$trial" report | tee "$work/killed.txt"
grep -qx 'runs=2 jobs=1 processes=2' "$work/killed.txt"
api 18192 "$job/logs"; echo

echo "== two processes share 200 jobs, and each runs once"
start 18193
third=$started
"$trial" mark 200
until_true 600 marked 18192 201
"$trial" report | tee "$work/shared.txt"
# One more job than marks: the one from before, which ran twice. The third process came later.
grep -qx 'runs=202 jobs=201 processes=3' "$work/shared.txt"

echo "== SIGTERM stops both cleanly"
kill -TERM "$second" "$third"
wait "$second"
wait "$third"
grep -q '"msg":"stopped"' "$work/18192.log"
echo "trial: passed"
