# SlideTag application staging and boot metadata

**The application contains code for two alternate firmware destinations and a temporary backup of boot metadata. Independent recovery after a bad boot remains unverified.** An intact previous image could still be inaccessible. The packaged code shows how the running application requests a change of image. It does not show how an earlier boot stage responds when the requested image fails.

This is a static comparison of the T015D004 1.0.27, 1.0.29 and 1.0.30 application packages. There were no hardware operations. The offsets in the code discussion are byte offsets in decompressed R30 `firmware.bin`. Storage offsets belong to the firmware's storage driver and must be distinguished from file offsets and CPU addresses. These observations do not specify a device programming procedure.

## Two destinations for the same image type

Each BIN contains a 32-byte descriptor labeled `Application`. Its first four little-endian words are type 0, two candidate offsets, and a size limit. The adjacent descriptor is labeled `Dummy`. Both application destinations are in the **same** descriptor.

| Release | Descriptor file offset | BIN bytes | Rounded up to 4 KiB |
|---|---:|---:|---:|
| 1.0.27 | `0x5342c` | 443,356 | 446,464 |
| 1.0.29 | `0x53c3c` | 447,528 | 450,560 |
| 1.0.30 | `0x544ac` | 448,516 | 450,560 |

The candidates start at `0x4000` and `0x7a000`. Each has a declared limit of `0x75800` (481,280 bytes). The corresponding exclusive ends at that limit are `0x79800` and `0xef800`. They do not overlap even after rounding up to a sector. Neither offset identifies which image is active on a particular tag.

The selector at `0x36394` starts with the second destination. For application type 0 it reads image metadata. It chooses the first destination only when the read succeeds and the stored address falls between the second start and that start plus its limit, inclusively. A read error or an address outside that interval leaves the second destination selected. **This is fallback when picking a write destination.** There is no test here of whether either image boots. An invalid metadata read therefore prevents any guarantee that the active slot is preserved.

## Transfer and validation

| R30 location | Observed logic |
|---|---|
| `0x47a4e`, `0x47a72` | Dispatch into the application's control and packet handlers at `0x17558` and `0x17cd0`. |
| `0x17672–0x176a2` | SELECT places `0x10000000` in the response before distinguishing object types. This explains the phone's 256 MiB response. It cannot establish storage capacity. |
| `0x175ae–0x175e4`, `0x17638–0x1765a`, `0x17af4–0x17b1c` | Command CREATE enforces 128 bytes. Command processing checks a format marker, descriptor count and available bytes, then compares the declared application length against its descriptor limit. The callback at `0x174c4` compares the image version word with `0x6626a100`, common to the supplied DATs. It does not distinguish these three release numbers. |
| `0x175c4` → `0x176a4`, `0x1772e–0x1775e` | Data CREATE selects the destination and invokes the erase operation for the declared image length. This happens before packet streaming. The erase helper at `0x1c7dc` handles nonzero lengths in 4 KiB units. Even a zero transfer counter cannot prove no erase occurred. |
| `0x17de6`, `0x17e26–0x17eba` | The packet handler selects a destination and assembles writes in a 128-byte RAM buffer, flushing on a full buffer or the end of the image. A partial final buffer is expected. |
| `0x178d0`, `0x17912–0x179a8` | The execute path selects the destination again and reads back data in chunks of at most 128 bytes. A mismatch against the accumulated transfer CRC branches away from the metadata update. |
| `0x179aa–0x17a10` | The path labeled `Update MBR` prepares a 12-byte argument with destination, length and a 16-bit check value. The stored entry is larger than this argument. |

The selectors used in erase, write and readback are separate calls. The code assumes consistent metadata across them. The checks above do not establish signature policy, downgrade support or persistence of partial transfer counters.

## The 4 KiB prefix and a separate settings region

For application images the metadata callback at `0x47bcc` calls `0x254dc` with the staged address. The success path handles 2,048 bytes of configuration, references storage offset `0xf9000` and calls the configuration initializer. When that helper returns zero, the callback adds 4 KiB to the address and subtracts 4 KiB from the length before registering the executable. This agrees with the packaged vector table at file offset `0x1000`. The remaining R30 executable would be 444,420 bytes on this path. The distinction between the configuration length and the whole prefix matters.

Configuration handling precedes the metadata change. Alternating application destinations therefore cannot guarantee rollback of settings. For the sound records shared across all three releases, see [stock sounds](stock-sounds.md). The firmware also has external photo storage routines. Their copy and promotion messages do not demonstrate application rollback.

## Two metadata sectors, one preferred record

- At `0x42bf0` the application reads two-byte markers at offset `0x1fe` within sectors 1 and 2. The marker is `0xaa55`. The reader prefers sector 1 if both match and otherwise accepts sector 2 if marked. If neither matches, the read-only path signals failure. A separate initialization path can initialize a marker. This does not reconstruct a previous working application.
- The metadata reader at `0x42c74` reads 16-byte entries, with an application entry corresponding to ID `0x60`. It converts the stored sector index into an address and returns length and a 16-bit check field. The same reader is used in the application's startup diagnostic at `0x3e94e`.
- The change path at `0x42e80–0x42ed4` reads 512 bytes, copies the old block to the other sector, invalidates the original marker, updates the entry in RAM, rewrites the original sector, then invalidates the temporary copy. The block helper at `0x42cec` erases a 4 KiB sector, writes and compares readback via `0x42d7a`. The marker helper at `0x42dd6` is a separate operation.
- This is evidence of temporary redundancy during a metadata rewrite. The marker is part of the copied block. The code reviewed does not establish atomicity for every power-loss timing or a retained history of known-good images. The wrapper at `0x47c02` calls the metadata updater and then returns zero without forwarding its result. A final transfer acknowledgement by itself cannot certify the boot record.

## What SELECT can change after a disconnect

**A first data SELECT after an interrupted disconnect can discard the saved offset.** On the R30 path below it reports zero bytes and may still report a nonzero CRC. Neither zero nor a residual CRC establishes what is in storage. A browser should avoid automatic preflight SELECT after interruption.

The RAM session base is `0x20005228` in R30 and `0x2000522c` in R29. The following trace uses R30. Relative fields `+0x04` and `+0x08` hold the saved CRC and offset. Data CREATE resets the pair at `0x177e0` after the erase dispatch. Buffer flushes update the pair at `0x17ea4–0x17eba`. The CRC request at `0x175f6` instead uses live values updated per packet at `0x17f04–0x17f24` (offset `+0x14`, CRC `+0x18`). Data EXECUTE clears the saved offset at `0x17854` before readback finishes.

1. The disconnect handler at `0x4c7c0` calls `0x479e4` at `0x4c7ea`. The end status byte at `0x20004f60` starts at `0xff` on connection and DFU begin (`0x479c8`, `0x1727c`) and is updated at `0x1730c`. Zero leads to the reboot path. For a nonzero status, cleanup at `0x17444` clears the active session pointer at `0x1747e`.
2. SELECT at `0x17674` and CREATE at `0x175b4` call the initializer at `0x17344`. With the pointer cleared, the call at `0x17356` zeros 44 bytes from `+0x0c` through `+0x37`. This clears the command acceptance flag at `+0x34` and leaves the saved pair alone. Command SELECT returns zero offset and CRC at `0x1769c–0x1769e`.
3. Data SELECT at `0x17768` requires both a positive saved offset and the acceptance flag. Without either, the branch to `0x177fe` clears the saved offset at `0x17802`. The response still loads the saved CRC at `0x17a68–0x17a6c`.
4. Successful init command EXECUTE sets `+0x34` to one at `0x17be4–0x17bf2`. With the flag set and a surviving positive offset, data SELECT has a path to reuse the saved pair at `0x1777e–0x177cc` and `0x17a64–0x17a6c`. Setting the flag cannot reconstruct a discarded offset.

This trace covers one disconnect path in the application. It establishes no persistent progress journal, guarantees about RAM retention across reset, or safe procedure for replaying initialization.

## Independent entry remains an open question

The ZIP contains no separately identified first-stage loader, boot ROM dump or supported recovery image. The application itself contains DFU callbacks and display feedback for progress. The startup reason list includes ISP and watchdog reset. Neither name establishes a physical entry sequence, automatic fallback on failed startup, a boot-attempt counter, or a period in which a new image must mark itself healthy. The observed EH-TEST-FF advertisement after a normal restart shows only that a functioning tag can enter update mode. Whether another stage can independently advertise DFU, use the temporary metadata copy or revert to an older application requires vendor documentation or separate authorized recovery evidence. Follow [the recovery checklist](recovery.md) if a transfer stops.

### Why the update advertisement is inconclusive

The stock application itself can construct the observed name. R30 at `0x2428e–0x242a8` copies two four-byte literals into a length-prefixed string. It places `EH-T` before `EST-` and appends two uppercase hexadecimal characters. The length is ten. The subsequent code prepares advertising field type 9 (complete local name). The same 30-byte construction sequence occurs at file offsets `0x23b06` and `0x23fd2` in R27 and R29. The little-endian DFU control and packet UUIDs occur at `0x53e08` and `0x56538` in R30. Thus neither the name nor these characteristics identify a physically separate rescue loader.

## Reproduce the static checks

Run in the folder containing the supplied ZIPs. This only reads archive members and compares bytes. The image pointer conversion follows the vector mapping in [the layout notes](custom-firmware.md).

```python
from pathlib import Path
from struct import pack, unpack_from
from zipfile import ZipFile

images = {}
for r in (27, 29, 30):
    archive, = Path('.').glob(f'firmware-1.0.{r}-*T015D004*R{r}-OTA*.zip')
    with ZipFile(archive) as z:
        b = images[r] = z.read('firmware.bin')
        d = z.read('firmware.dat')
    pattern = pack('<4I', 0, 0x4000, 0x7a000, 0x75800)
    assert b.count(pattern) == 1
    p = b.index(pattern)
    base = unpack_from('<I', b, 0x1024)[0] - 0x1000
    for delta, name in [(0, b'Application'), (32, b'Dummy')]:
        text = unpack_from('<I', b, p + delta + 16)[0] - base
        assert b[text:].startswith(name + b'\0')
    assert d[16:20] == b[0x1034:0x1038] == bytes.fromhex('00 a1 26 66')
    assert int.from_bytes(d[20:24], 'little') == len(b)
    print(r, hex(p), len(b), (len(b) + 4095) // 4096 * 4096)

for old, new, length in [(0x35c8c, 0x36394, 112), (0x424a4, 0x42bf0, 132)]:
    assert images[29][old:old+length] == images[30][new:new+length]
```

The final comparison checks the selector and marker selection bodies across R29 and R30. For the control-flow observations use little-endian Arm Thumb disassembly at the R30 file offsets above. In R29, the equivalent control handler begins at `0x173c0`, the prefix adjustment at `0x47430`, and the metadata updater at `0x426b4`.
