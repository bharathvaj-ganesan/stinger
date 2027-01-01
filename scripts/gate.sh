#!/usr/bin/env bash
# The one check of this repository. It runs here and nowhere else.
#
#   scripts/gate.sh quick   after every step: check, lint, and the tests of what changed against origin/main and of
#                           the packages that use it, on SQLite
#   scripts/gate.sh         before a push to main: the same, then PostgreSQL, then a new project in Chrome if the change
#                           can reach one
#   scripts/gate.sh all     everything
#   scripts/gate.sh linux   all tests in a Linux container with two processors
#
# It stops at the first part that fails and names it. PostgreSQL and Linux need Docker. A new project needs Chrome, Node 22
# and a clang that makes WebAssembly, see README.md.
set -euo pipefail
cd "$(dirname "$0")/.."
mode=${1:-full}
case $mode in quick|full|all|linux) ;; *) echo "usage: gate.sh [quick|all|linux]" >&2; exit 2 ;; esac

work=$(mktemp -d)
database=
linux=
started=$SECONDS
cleanup() {
  [ -z "$database" ] || docker rm -f "$database" >/dev/null 2>&1 || :
  [ -z "$linux" ] || docker rm -f "$linux" >/dev/null 2>&1 || :
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# A Mac that falls asleep makes tests time out.
awake=; if command -v caffeinate >/dev/null; then awake="caffeinate -i"; fi

# part SECONDS NAME COMMAND...: runs a part within a time, quietly unless it fails.
part() {
  local limit=$1 name=$2 from=$SECONDS status=0; shift 2
  printf '%-44s ' "$name"
  $awake perl -e 'my $s = shift; my $p = fork // die; if (!$p) { setpgrp(0, 0); exec @ARGV or die "$ARGV[0]: $!\n" }
    for my $n ("INT", "TERM") { $SIG{$n} = sub { kill "TERM", -$p; waitpid $p, 0; exit 130 } }
    $SIG{ALRM} = sub { print STDERR "gate: stopped after $s seconds\n"; kill "TERM", -$p; sleep 2; kill "KILL", -$p; exit 124 };
    alarm $s; waitpid $p, 0; exit($? & 127 ? 1 : $? >> 8)' "$limit" "$@" >"$work/log" 2>&1 </dev/null || status=$?
  if [ "$status" != 0 ]; then
    echo "FAILED after $((SECONDS - from)) s"
    grep -vE '^  #[0-9]+ ' "$work/log" | tail -n 60 >&2 || :
    echo "gate: $name failed" >&2
    exit 1
  fi
  echo "$((SECONDS - from)) s"
}

if [ "$mode" = linux ]; then
  # What Git knows or would add, so that no build output goes in.
  git ls-files -co --exclude-standard | while read -r f; do [ -f "$f" ] && echo "$f"; done | COPYFILE_DISABLE=1 tar --no-xattrs -cf "$work/source.tar" -T -
  linux=stinger-gate-linux-$$
  part 3600 "all tests on Linux" bash -c 'exec docker run --rm -i "${@:2}" <"$1"' - "$work/source.tar" --name "$linux" --cpus 2 ubuntu:24.04 bash -ec '
    mkdir /stinger && cd /stinger && tar x --warning=no-unknown-keyword
    apt-get -qq update >/dev/null && apt-get -qq install -y ca-certificates clang curl git lld >/dev/null
    scripts/install-blood.sh /opt/blood && export PATH="/opt/blood:$PATH"
    blood pkg fetch && blood check --frozen && blood test --skip-tag postgres'
  echo "gate: passed in $((SECONDS - started)) s"
  exit
fi

# ── What changed ────────────────────────────────────────────────────────────────────────────────

base=$(git merge-base HEAD origin/main)
changed=$({ git diff --name-only "$base"; git ls-files -o --exclude-standard; } | sort -u)
touches() { [ "$mode" = all ] || grep -qE "$1" <<<"$changed"; }

name_of() { sed -n 's/^    name: "\([^"]*\)".*/\1/p' "$1/package.blood" | head -1; }
folders=$(git ls-files -co --exclude-standard '*package.blood' | grep -v '^templates/' | sed 's#/package.blood$##' | sort -u)
# The folders of the packages to test: those that changed, and all that use them, however far away.
targets=
add() { case " $targets " in *" $1 "*) return ;; esac; targets="$targets $1"; }
for f in $folders; do if touches "^$f/|^workspace\.blood$"; then add "$f"; fi; done
before=
while [ "$before" != "$targets" ]; do
  before=$targets
  for t in $before; do
    for f in $(grep -lF "Dep { name: \"$(name_of "$t")\"" $(printf '%s/package.blood ' $folders) | sed 's#/package.blood$##'); do add "$f"; done
  done
done

# ── The parts ───────────────────────────────────────────────────────────────────────────────────

part 300 "packages" blood pkg fetch
part 600 "check" blood check --frozen
part 600 "lint" blood lint
if [ -n "$targets" ]; then
  echo "testing:$(for t in $targets; do printf ' %s' "$(name_of "$t")"; done)"
  part 1800 "tests on SQLite" blood test $targets --skip-tag postgres
fi
if [ "$mode" = quick ]; then echo "gate: quick passed in $((SECONDS - started)) s"; exit; fi

# What builds a new project has a cache of its own, which goes with it. Downloaded packages are copied: Blood refuses a link.
mkdir -p "$work/home/.cache/blood/v1"
packages=${XDG_CACHE_HOME:-$HOME/.cache}/blood/v1/pkgs
cp -cR "$packages" "$work/home/.cache/blood/v1/" 2>/dev/null || cp -R "$packages" "$work/home/.cache/blood/v1/"
apart=(env -u XDG_CACHE_HOME HOME="$work/home")
free_port() { local p; while p=$((20000 + RANDOM)); nc -z 127.0.0.1 "$p" 2>/dev/null; do :; done; echo "$p"; }
# start_database: PostgreSQL on a free port. `url NAME` is an empty database in it.
start_database() {
  [ -z "$database" ] || return 0
  database=stinger-gate-$$
  docker run -d --rm --name "$database" -e POSTGRES_PASSWORD=stinger -p 127.0.0.1::5432 postgres:16 >/dev/null
  server=postgres://postgres:stinger@$(docker port "$database" 5432)
  for _ in $(seq 120); do docker exec "$database" pg_isready -q -h 127.0.0.1 && return; sleep 0.5; done
  echo "gate: PostgreSQL did not start" >&2; exit 1
}
url() { docker exec "$database" psql -q -h 127.0.0.1 -U postgres -c "CREATE DATABASE $1" >/dev/null; echo "$server/$1"; }

if [ -n "$targets" ]; then
  start_database
  part 1800 "tests on PostgreSQL" env STINGER_TEST_DATABASE_URL="$server/postgres" blood test $targets --tag postgres
fi
project='^(cli|templates|examples/todos|scripts|packages/(page|ui|auth|http|start|shell|settings|files_page))/'
if touches "$project"; then
  part 2400 "a new project in Chrome, on SQLite" "${apart[@]}" BROWSER=1 PORT="$(free_port)" scripts/smoke.sh sqlite
fi
if touches '^(examples/gallery|packages/(page|ui))/|^scripts/(gallery|chrome)'; then
  part 900 "every component in Chrome" env CHECK=1 scripts/gallery.sh "$(free_port)"
fi
if touches '^packages/(admin|admin_pages|admin_trial|shell|page|ui)/|^scripts/(admin|chrome)'; then
  part 1200 "the internal area in Chrome" "${apart[@]}" CHECK=1 scripts/admin.sh "$(free_port)"
fi
if touches '^packages/(jobs|jobs_trial|start)/'; then
  part 900 "a worker that is killed" packages/jobs_trial/run.sh
fi
if [ "$mode" = all ]; then
  part 2400 "a new project on PostgreSQL" "${apart[@]}" DATABASE_URL="$(url shop)" PORT="$(free_port)" scripts/smoke.sh postgres
  part 900 "a worker that is killed, on PostgreSQL" env DATABASE_URL="$(url trial)" packages/jobs_trial/run.sh
fi
echo "gate: passed in $((SECONDS - started)) s"
