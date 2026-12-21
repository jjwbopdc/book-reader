#!/bin/sh
# test/run.sh out-dir file.pdf...   extract several PDFs at once
out=$1; shift; mkdir -p "$out"; cd "$(dirname "$0")/.."
for f in "$@"; do node test/dump.mjs "$f" > "$out/$(basename "$f" .pdf).txt" 2>&1 & done; wait; tail -qn1 "$out"/*.txt
