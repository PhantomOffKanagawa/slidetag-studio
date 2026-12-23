# Owner ring firmware component

**Do not flash either build product.** The ARM library needs a board application. The ELF runs on a synthetic Cortex-M4 board with breakpoints and simulated storage. Neither contains SlideTag startup, a radio stack, a bootloader or a recovery image. The test never writes to an attached device.

## Build and verify

Run from the repository root with a C compiler supporting ASan and UBSan, uv and Python. The scripts use pinned Zig, Unicorn and pyelftools packages through uv.

```sh
firmware/port/build.sh /tmp/tag-sound
firmware/port/test.sh
uv run --no-project --with playwright==1.66.1 playwright install chromium
firmware/port/test.sh --browser
```

To include an extracted, unmodified 1.0.30 application and exported tone-v1 scores, append their paths after the optional browser flag. The retail routine harness checks the exact image digest. No manufacturer files are required for the other tests.

```sh
firmware/port/test.sh --browser /path/to/firmware.bin /path/to/scores/*.json
```

| Test | What it checks | What remains untested |
|---|---|---|
| Native storage | 4,096 interrupted erase positions, 545 program boundaries, 136 power checks and 104 failed reads during a replacement | Real erase units, voltage, wear, write timing and boot recovery |
| Linked ARM library | Upload, verify, commit, reset RAM, remount, then compare every note on all five request classes with three owner flag values | Retail startup, task scheduling and source of trust |
| Optional R30 | Execute four stock audio paths with a simulated read callback and a read-only snapshot of the ARM score records. Check queued notes, reported duration, busy player and corrupted-record fallback | Live dispatch, electrical output and audible duration |
| Optional Chromium | Select a simulated peripheral, send a score through the Sound Lab page, verify saved state after reset and check owner and non-owner output on native C and ARM | Real BLE pairing, radio reliability and phone permissions |

## Board integration contract

Link `libtag_sound.a` with a compatible Thumb EABI application and include [tag_sound.h](tag_sound.h). The library excludes the offline playback mailbox. All entry points share one serialized execution context. Keep the board's safety alerts responsive while servicing storage and GATT. Verify timing, stack usage and watchdog behavior on the target.

1. Supply a static [storage callback table](storage.h) to `tag_sound_init`. Reserve two dedicated, independently erasable regions, each with at least 544 usable bytes. The fixture assumes 4 KiB per region. No retail addresses are selected. Require independent four-byte programming at offset 540, coherent readback and adequate power for each operation. Keep both regions separate from all firmware, update metadata, settings, keys and identity. Refuse writes during DFU. On mount or verification failure keep the original sound and investigate before remounting.
2. Register [STR1](../../docs/firmware/sound-ble.md) only after successful mount. Pass encrypted, owner-authorized connections to the read and write callbacks with fresh platform context for each operation. Reject unsupported ATT forms. Call `sound_disconnect` on disconnect, authorization loss and session expiry. Never accept owner status from the browser. The device verifies the staged score and reads storage back before confirming a save.
3. Call `tag_sound_filter` on a temporary 196-byte copy of the matching stock record after a successful read. Require trusted authorization for **this ring request** before setting the owner flag. Preserve stock behavior for all unknown, separated and safety requests. Pass `player_idle=1` only when the player is idle with an empty queue and the platform can serialize access through enqueue. Pass zero if uncertain. Retain the platform's original stop and duration controls. The [retail routing evidence](../../docs/firmware/ring-routing.md) does not supply this authorization. Leave the flag clear on an unverified platform.

## Release decision

**Hold hardware installation.** The APK and release archives do not establish a board memory reservation, a supported method of integrating this library, an authenticated owner event or a recovery path independent of a working application. Re-entering DFU from a running stock application only tests that application. The two score records only protect score changes after integration.

Before a first installation, obtain a verified board layout and build target, prove independent restore of the exact stock version and preservation of provisioning on recoverable hardware, and verify the platform callbacks above. See [hardware recovery](../../docs/firmware/hardware-recovery.md), [stock restore](../../docs/firmware/stock-restore.md) and [preservation](../../docs/firmware/preservation.md).
