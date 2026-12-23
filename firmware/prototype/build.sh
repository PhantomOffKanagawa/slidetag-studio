#!/bin/sh
set -eu
out=${1:?usage: build.sh output-directory}
mkdir -p "$out"
out=$(cd "$out" && pwd)
cd "$(dirname "$0")"
zigcc() {
    uv run --no-project --with ziglang==0.13.0 python -m ziglang cc \
        -Oz -Wall -Wextra -Werror -ffreestanding -nostdlib \
        prototype.c sound_service.c ../sound/tone.c "$@"
}
zigcc r30_ring.c -target thumb-freestanding-eabi -mcpu=cortex_m4 -g -Wl,-T,synthetic.ld \
    -Wl,-e,reset_handler -Wl,--no-gc-sections -o "$out/prototype.elf"
zigcc -target wasm32-freestanding -Wl,--no-entry -Wl,--export-memory \
    -Wl,--export=boot -Wl,--export=request_ptr -Wl,--export=response_ptr \
    -Wl,--export=exchange -Wl,--export=advance -Wl,--export=frequency \
    -Wl,--export=sound_request_ptr -Wl,--export=sound_response_ptr \
    -Wl,--export=sound_read -Wl,--export=sound_write -Wl,--export=sound_disconnect \
    -Wl,--export=slots_ptr -Wl,--export=remaining -o "$out/prototype.wasm"
