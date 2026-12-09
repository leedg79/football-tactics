#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
mkdir -p tools/v13-results
for mode in mixed short; do for seed in $(seq 1 20); do echo "$mode $seed"; done; done | xargs -P "${WORKERS:-4}" -n 2 sh -c 'out=tools/v13-results/$0-$1.json; if [ ! -s "$out" ]; then node tools/check-v13.mjs "$0" "$1" normal > "$out.tmp" && mv "$out.tmp" "$out"; fi'
