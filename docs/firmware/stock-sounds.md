# Stock SlideTag sound paths

**The retail firmware has a sound library. The supplied MemoryLink 1.0.1.91 app exposes a sound on/off choice during binding, but I found no supported way to select a custom ringtone or upload notes.** The most important distinction for a sound prototype is that the locator path and ordinary UI sounds use the same player. The locator has its own record, shared by multiple tracking paths.

This is a read-only comparison of the supplied T015D004 releases. Function locations below are file offsets in the extracted 1.0.30 application BIN. Names such as “loader” describe observed behavior. The binaries do not contain a full symbol map. No hardware was tested.

## How the stock records reach the player

The configuration import code at `0x25258–0x252fe` takes slices from a configuration buffer and passes their offsets, lengths and internal nonvolatile storage IDs to a common store routine via `0x3ec8`. The slices line up with the packaged prefix in [the image layout](custom-firmware.md). The sound lookup at `0x795c` uses the same groups and lengths. This independent match provides stronger evidence than simply finding numbers resembling musical notes.

| Prefix offset | Group ID | Bytes | Stock sound IDs, decimal | Bytes per record |
|---|---|---:|---|---:|
| `0x160` | `0x84` | 128 | 0–7 | 16 |
| `0x1e0` | `0x85` | 112 | 8–11 | 28 |
| `0x250` | `0x86` | 104 | 12–13 | 52 |
| `0x2b8` | `0x87` | 104 | 14–15 | 52 |
| `0x320` | `0x88` | 196 | 30 | 196 |
| `0x3e4` | `0x89` | 200 | 16–17 | 100 |

The full 844 bytes match across 1.0.27, 1.0.29 and 1.0.30. There is no change to these packaged tunes between releases. This comparison cannot tell whether an upgrade imports the defaults on a particular unit or preserves existing settings. Internal storage IDs are not Bluetooth commands.

- **UI sounds.** A dispatcher at `0x25998` admits IDs 0–17 and 30. The routine at `0x81bc` calls the lookup via `0x51ee`, reads the encoding and payload length, converts the payload at `0x8246`, and on the ordinary playback branch calls the queueing routine at `0x82ec`. The ascending and descending tones occupy IDs 12 and 13. Their exact user-facing events remain unresolved.
- **Find My.** Two routines labeled by the `sound.fmna` log string, at `0x3364c` and `0x336cc`, can reach `0x29bc4` → `0x4d14` → `0x25c78`. The last routine loads group `0x88`, converts the data, and can reach the same player at `0x25e0c`.
- **Fast Pair.** The `fp_sound_play` diagnostic in the routine at `0x3548c` names volume, time and callback parameters. One branch calls `0x25c78` at `0x354f8`. Other branches exist. The image also contains a low-battery volume limit.
- **Locator default.** Group `0x88` contains ID 30, with three first-field values of 3800 and three on-times of 300. This is consistent with a three-pulse locator sound. The above call paths do not prove that every alert plays exactly three pulses. Callers also supply durations and the firmware contains looping logic.

The display application contains these tracking callbacks. The distinct Bluetooth identities seen for the display and tracker do not establish physically separate processors or independent sound storage. The retail app's display binding prompt also does not establish control over network locator or safety alerts.

## What the converter does

In `0x6f88`, ordinary format-1 records use three bytes per note. The first byte indexes the table at `0x5322c` for values 0–59. Its first 48 entries span 262–3951, with 440 at index 9. The final 12 entries range from 800 to 5000. The next two bytes each scale by ten in the ordinary path. Special values take separate branches. The raw path at `0x7056` copies six-byte records comprising three little-endian 16-bit fields. Frequency, on-time and gap are consistent with the table and arithmetic. The exact acoustic output and timing have not been measured.

## Where the retail controls stop

The app's `KodachromeBridgeModule` reads `silent`, `playVoice` and `playSound` through `ReadableMap.getBoolean` on the binding path leading to `sendPlayVoice0x1A`. The Hermes bundle includes `playSound` alongside the binding parameters. There is no note data in that option. A firmware diagnostic saying “play sound” describes playback, and the “singletone” diagnostic citing 2402 MHz refers to radio testing.

The two direct calls I identified to the configuration update routine at `0x25ad4` use groups `0x7a` and `0x8c`, outside the six sound groups. The importer above is a separate internal operation. These findings do not rule out manufacturer tooling. They do not establish a supported retail writer. For a custom UI cue, obtain a documented sound interface and event mapping from the manufacturer before assuming that a locator alert would remain unaffected.

## Reproduce the table check

Run this in the directory containing the three original ZIPs. It reads in memory, checks every record ID and payload bound, and compares the sound regions across releases.

```python
from pathlib import Path
from zipfile import ZipFile
from struct import unpack_from

groups = [(0x160, 16, range(8)), (0x1e0, 28, range(8, 12)),
          (0x250, 52, range(12, 14)), (0x2b8, 52, range(14, 16)),
          (0x320, 196, [30]), (0x3e4, 100, range(16, 18))]
regions = []
for r in (27, 29, 30):
    archive, = Path('.').glob(f'firmware-1.0.{r}-*T015D004*R{r}-OTA*.zip')
    with ZipFile(archive) as z:
        image = z.read('firmware.bin')
    for base, size, ids in groups:
        for i, expected in enumerate(ids):
            pos = base + i * size
            sound, encoding, length, extra = image[pos:pos + 4]
            assert sound == expected and length <= size - 4
    regions.append(image[0x160:0x4ac])
    print(r, unpack_from('<9H', image, 0x324))
assert len(set(regions)) == 1 and len(regions[0]) == 844
```

For the call paths, disassemble R30 as little-endian Arm Thumb, using the offsets above. Resolve PC-relative literal strings with the vector table at file offset `0x1000` corresponding to linked address `0x00404000`. Check the `sound.fmna` and `fp_sound_play` references before attributing a call to a specific tracking feature.

## Executed audio path on R30

The [offline integration test](../../firmware/prototype/README.md#check-the-retail-locator-audio-routine-offline) starts the supplied application at each of four audio call sites, supplies an in-memory record and stops at the player call. Heap allocation, record retrieval, deallocation and peripheral setup are simulated. The loader’s length check, copy, conversion and player argument calculation execute as compiled. The stock record produced three 3800 Hz entries with on-times of 300 and gaps of 30, 30 and 1040. A synthetic 32-note record fit the 192-byte limit. All 13 private test melodies produced the expected player arguments for both modeled owner requests. This demonstrates format compatibility up to the playback boundary. Whether a real device can distinguish the requests, install a custom image or store a score independently of other alerts remains open.

## Ring request routing

These are decompressed R30 file offsets. They identify audio paths, without establishing who requested a ring.

| Call site | Evidence | Prototype behavior |
|---|---|---|
| `0x4908c` | Fast Pair call with a requested volume, duration in 100 ms units and a completion callback | Allow only with separate trusted owner confirmation |
| `0x48d94` | Fast Pair call with fixed 12,000 ms duration and no callback | Always preserve stock |
| `0x3247a` | Find My branch into `0x336cc`, logged as sound start | Allow only with separate trusted owner confirmation |
| `0x33624` | Find My branch into `0x3364c`, logged as sound start while separated | Always preserve stock |

The two Fast Pair calls converge at `0x3548c`. Both Find My branches can reach `0x29bc4`. On the paths tested, these ultimately reach the same group lookup. Patching the packaged default would affect multiple routes. The emulated [adapter](../../firmware/prototype/r30_ring.c) instead operates on a per-request copy. No global owner flag or persistent edit to group 0x88 is used.

The test harness injects a classification for each invocation and stubs hardware-dependent functions. It does not establish that the variable-duration path is exclusive to owner requests. Google [documents ringing during unwanted tracking protection](https://developers.google.com/nearby/fast-pair/specifications/extensions/fmdn). A real port must retain the stock behavior whenever classification is uncertain and preserve the original stop, timing, volume, thermal and battery handling.

A hardware port remains unverified. The chip identification is tentative. [OnMicro’s OM6626 developer resource list](https://bbs.onmicro.com.cn/OM6626/381.html) describes an SDK request through sales or engineering contacts under NDA. Even with that SDK, the retail tracking callbacks, storage layout, update tooling and recovery process still need board-specific confirmation.
