#!/bin/sh
set -eu
start=$PWD
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
compile() {
  cc -std=c11 -O2 -Wall -Wextra -Werror -DSLIDETAG_PORT ../sound/tone.c ../prototype/prototype.c \
    ../prototype/r30_ring.c ../prototype/sound_service.c storage.c tag_sound.c test_board.c "$@"
}
compile -DTEST_STORAGE -fsanitize=address,undefined -fno-sanitize-recover=all -o "$work/test"
"$work/test"
./build.sh "$work"
browser=0
if [ "${1:-}" = "--browser" ]; then
  browser=1
  shift
fi
run_python() {
  uv run --no-project --with unicorn==2.1.4 --with pyelftools==0.33 "$@"
}
base=$PWD
(cd "$start" && run_python python -B "$base/arm_test.py" "$work/test-only.elf" "$@")
if [ "$browser" = 1 ]; then
  compile -fPIC -shared -o "$work/board.so"
  run_python --with playwright==1.66.1 python -B browser_test.py "$work/board.so" "$work/test-only.elf"
fi
