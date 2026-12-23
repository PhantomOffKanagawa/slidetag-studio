#!/bin/sh
set -eu
cd "$(dirname "$0")"
zigcc() { uv run --no-project --with ziglang==0.13.0 python -m ziglang cc "$@"; }
zigcc -target thumb-freestanding-eabi -mcpu=cortex_m4 -Oz -Wall -Werror -ffreestanding -c tone.c -o "${TMPDIR:-/tmp}/slidetag-tone.o"
zigcc -target wasm32-freestanding -Oz -nostdlib -Wl,--no-entry -Wl,--export=event_at -Wl,--export=workspace -Wl,--export=active_slot -Wl,--export=stage_score -Wl,--export=score_valid -Wl,--export-memory tone.c -o ../../www/src/sound/tone.wasm
