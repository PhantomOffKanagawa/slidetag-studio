#!/bin/sh
set -eu
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
./build.sh "$work"
uv run --no-project --with unicorn==2.1.4 --with pyelftools==0.33 python emulate.py "$work/prototype.elf" --test
node check.mjs "$work/prototype.wasm"
uv run --no-project --with unicorn==2.1.4 --with pyelftools==0.33 python -B check_service.py "$work/prototype.elf"
node check-service.mjs "$work/prototype.wasm"
