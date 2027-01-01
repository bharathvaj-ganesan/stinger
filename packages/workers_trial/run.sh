#!/usr/bin/env bash
# Builds the trial and uses it in a local workerd. Needs Node and, once, the network for wrangler.
#
#   packages/workers_trial/run.sh              (PORT, 18080 by default)
#   packages/workers_trial/run.sh bucket       (only the checks with this in their name)
set -euo pipefail

cd "$(dirname "$0")"
./build.sh
[ -d node_modules ] || npm ci --no-audit --no-fund
node check.mjs "$@"
