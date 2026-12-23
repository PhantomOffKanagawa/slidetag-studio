#!/bin/sh
# Run with the original R30 BIN and optional Sound Lab tone-v1 JSON files.
set -eu
base=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
"$base/build.sh" "$work"
uv run --no-project --with unicorn==2.1.4 --with pyelftools==0.33 python -B "$base/r30_audio.py" "$work/prototype.elf" "$@"
