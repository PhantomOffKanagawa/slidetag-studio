#!/bin/sh
set -eu
out=${1:?specify output directory}
mkdir -p "$out"
out=$(cd "$out" && pwd)
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
zig() { uv run --no-project --with ziglang==0.13.0 python -m ziglang "$@"; }
for src in ../sound/tone.c ../prototype/prototype.c ../prototype/r30_ring.c ../prototype/sound_service.c storage.c tag_sound.c; do
  zig cc -target thumb-freestanding-eabi -mcpu=cortex_m4 -Oz -ffunction-sections -fdata-sections -fno-lto -Wall -Wextra -Werror -ffreestanding -DSLIDETAG_PORT -c "$src" -o "$work/$(basename "$src" .c).o"
done
zig ar rcs "$work/libtag_sound.a" "$work"/*.o
cp "$work/libtag_sound.a" "$out/"
# A link test of the actual library. This file lacks retail startup code and
# uses separate synthetic memory for all fixture storage and test registers.
sed 's/LENGTH = 4K/LENGTH = 8K/' ../prototype/synthetic.ld >"$work/test.ld"
zig cc -target thumb-freestanding-eabi -mcpu=cortex_m4 -g -Oz -ffreestanding -nostdlib -Wall -Wextra -Werror \
  -Wl,-T,"$work/test.ld" -Wl,-e,reset_handler arm_fixture.c "$out/libtag_sound.a" -o "$out/test-only.elf"
