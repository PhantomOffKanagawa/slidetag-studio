#!/bin/sh
set -eu
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
zigcc() { uv run --no-project --with ziglang==0.13.0 python -m ziglang cc -target thumb-freestanding-eabi -mcpu=cortex_m4 "$@"; }
zigcc -Oz -Wall -Werror -ffreestanding -c tone.c -o "$work/tone.o"
zigcc -nostdlib -Wl,-e,stage_score -Wl,--no-gc-sections "$work/tone.o" -o "$work/tone.elf"
uv run --no-project --with unicorn==2.1.4 --with pyelftools==0.33 python check_arm.py "$work/tone.elf"
