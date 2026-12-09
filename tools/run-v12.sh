#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/.."
mkdir -p tools/v12-results
for profile in normal elite; do
 for mode in mixed short; do
  for seed in $(seq 1 10); do echo "$mode $seed $profile"; done
 done
done | xargs -P "${WORKERS:-4}" -n 3 sh -c 'out=tools/v12-results/$0-$2-$1.json; if [ ! -s "$out" ]; then node tools/check-v12.mjs "$0" "$1" "$2" > "$out.tmp" && mv "$out.tmp" "$out"; fi'
