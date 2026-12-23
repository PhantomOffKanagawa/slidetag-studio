# SlideTag custom sound and firmware feasibility

**The best first prototype is a short melody on a development board with a passive piezo.** The supplied firmware contains likely note sequences and a buzzer player. No supplied file establishes a supported way to install a user-composed tune on a retail tag. A full replacement firmware needs considerably more information than the sound player alone.

## What the images show

The application BIN, 24-byte DAT and manifest for 1.0.27, 1.0.29 and 1.0.30 were extracted locally. These files are excluded from the repository. No device was used for this analysis. All offsets below refer to the **decompressed application BIN**, starting at zero.

| Location | Evidence | Interpretation |
|---|---|---|
| `0x0000–0x0fff` | Structured records, a build-like ID at `0x04c0` ending in R9 on R27 and R10 on both R29 and R30, then `ff` padding from `0x0500` | Likely a configuration prefix. All 4,096 bytes match between R29 and R30. This ID alone would misidentify the installed release. |
| `0x1000` | Initial words are `0x20012460`, `0x200124c0` and `0x200124e0` respectively, followed by `0x004040e1` on all three | Consistent with an Arm Cortex-M vector table, initial stack pointer and Thumb reset vector. |
| `0x1024` and `0x1028` | `0x00404000` followed by the ASCII bytes `R2SF` | Supports a linked application base of `0x00404000`. The purpose of the marker is unknown. |
| `0x10e0` | Thumb disassembly begins with interrupt masking followed by several branch-with-link instructions | Consistent with the reset address above using the application base and clearing the Thumb bit. |
| R30 `0x3eb04`, `0x4e374` | Full build identifier ending in R30 at both locations | Confirms this is the R30 payload despite the earlier R10 string. |

**Hardware confidence.** OnMicro OM6x is a plausible family. The application address matches several Cortex-M4 devices in [SEGGER’s OM6x memory map](https://kb.segger.com/OnMicro_OM6x), and the image contains `OM_GFP_DEMO`. Several models share the same address. Identifying a specific SoC requires a BOM, readable chip marking or vendor confirmation. In particular, deriving a physical flash destination for the package prefix by subtracting 4 KiB would be unsafe. SEGGER identifies that region as factory calibration on some variants.

The R30 image contains `QD_LIB_V2.0.2`, `EhLibVersion`, `ehong_malloc`, `eh_buzzer_std.c`, `eh_ext_flash_hwspi.c`, `epd_gpio_init done`, `Non-OS running` and names associated with Apple Find My and Google Fast Pair. These suggest vendor-specific embedded software with external SPI flash and a display interface. Several alternative accelerometer driver names occur, so individual strings do not prove the fitted components. A Nordic-compatible Bluetooth update service identifies only the protocol. The [Kodak product page](https://www.kodak.com/en/consumer/product/accessories/slidetag-keychain-photo-display-and-tracker/) identifies RETO Production as the manufacturer and seller. [Ehong](https://ehonglink.com/en/) is another potential source of development information given the library names.

## Buzzer evidence

In R30, the routine at file offset `0x24c3c` checks a count against 188. It reads three halfwords per entry, advances six bytes, and sums the second and third fields. The helper at `0x24784` queues these three values in a circular buffer with 188 slots. This is an internal queue capacity. It does not establish the capacity of a saved tune or an over-the-air command. Nearby diagnostic strings refer to tone length, sound player initialization and `eh_buzzer_std.c`. The conversion logic around `0x25d78` and the `nvdata_to_music_data` diagnostic suggest there are multiple sound encodings.

All three releases contain the same four candidate tone records below. Reading the bytes after a four-byte header as little-endian unsigned 16-bit triples produces the following patterns.

| Record offset | First header byte | Observed pattern |
|---|---|---|
| `0x0250` | `0c` | Five ascending first fields of 1200, 1500, 1800, 2200 and 3000 |
| `0x0284` | `0d` | Exact reverse of the preceding five triples |
| `0x0320` | `1e` | Three 3800 pulses, each with duration 300 and gaps of 30, 30 and 1040 |
| `0x03e4` | `10` | Nine short pulses using 2000, 2600 and 2800 |

For example, the first triple after `0x0250` is `(1200, 90, 20)`. Frequency in Hz, on-time in milliseconds and silence in milliseconds is a strong working hypothesis. Those units, which events play which records, active settings in nonvolatile memory, the buzzer circuit and its drive pin remain unverified. The image also mentions battery-aware volume and sound synchronization with LEDs. These observations do not establish a user-accessible sound upload command.

## Supported prototype path

1. [Lantern at the Pass](beep-score.json) is an original seven-note, 980 ms score. For each entry, generate a single tone for `on_ms`, stop it and wait `gap_ms`. The JSON is a portable prototype input. It has no verified SlideTag representation.
2. Use a development board with a documented passive piezo output, such as a board supported by the [Zephyr buzzer tone sample](https://docs.zephyrproject.org/latest/samples/drivers/buzzer/tone/README.html). Check pitch and timing at low volume using the board’s supported driver. A fixed-pitch active buzzer can reproduce only the rhythm.
3. Ask RETO for a supported sound customization interface or a development kit. For a firmware project, request the exact board revision, SoC, board support package, buzzer driver, memory layout, authorized packaging tools, update validation requirements and recovery procedure. Ask how to preserve battery safeguards and mandatory tracker alerts. Start with a vendor-approved development sample and a non-tracking demonstration.
4. Keep retail firmware unchanged pending those answers. The supplied set consists of application updates. It lacks a documented full-device recovery image, buildable source, linker script and board definition. A successful DFU preflight cannot establish whether a custom image is accepted or recoverable.

## Sound lab prototype

Open **Your tags → Sound lab** or `sounds.html`. Try the built-in three notes or select a short audio file. Play the source, compare the square-wave preview and export the notes as JSON. The analyzer takes the first 16 seconds of mixed audio and estimates a dominant pitch every 32 ms. Dense scores use 64 or 128 ms groups to fit the event budget. A preset can supply a timed score in its option’s `data-events` attribute to avoid transcribing echoes. Chords, drums and echoes can produce unexpected pitches. The original audio never goes into the simulated device.

Save one clip, choose another and press **Interrupt before commit**. Reload the page and use **Play saved sound**. The previous clip should play. Now save the replacement normally. The browser stores two simulated records in local storage and never opens Bluetooth from Sound lab.

### Portable module

[The C implementation](../../firmware/sound/tone.c) builds for WebAssembly and a generic Cortex-M4. This is a component for a future firmware project. It has no vector table, board drivers, tracker integration or retail update container. Never submit either build to a device updater.

* The exported `tone-v1` JSON has an `events` array of [frequency in Hz, duration in ms] pairs. The binary score uses two little-endian uint16 values per event. Bounds are 200–4000 Hz or zero for silence, 10–1000 ms, up to 128 events and 16000 ms total. At least one event must be audible.
* Each 544-byte slot has a 12-byte header (STN1, generation and byte count), score and erased padding through byte 535, CRC32 over those 536 bytes, then a four-byte SOK! commit marker. Both integers in the header and the CRC are little-endian uint32. CRC detects corruption and provides no sender authentication.
* Stage the full replacement in RAM. Only erase the inactive slot. Write and read back the body including CRC, then commit last. On boot validate both records and choose the newest valid generation. With neither valid, the application must supply its built-in safe default. The caller schedules the events returned by `event_at` on a timer and stops at zero.
* The model assumes independently erasable slots and an intact active slot. A board implementation needs a verified storage map, erase and program units, brownout behavior and endurance limits. Keep the commit marker in its own programming unit, adapting the layout as required.

### Reproduction

From the project root with uv and Node installed, run the following commands.

```sh
sh firmware/sound/build.sh
npm test
sh firmware/sound/check-arm.sh
```

The browser test module runs the compiled WASM against all 545 byte boundaries of a replacement and flips every bit of the newest record individually. The separate ARM test runs compiled Thumb instructions in Unicorn with synthetic memory, checks the same boundaries and verifies event decoding and CRC independently.

### Before hardware

A future owner-authorized sound service could accept a length-bounded score into RAM, confirm all bytes, request a commit and report the resulting generation and checksum. Reconnect and read back the generation before retrying. Only allow changing the owner-requested locator ring, with mandatory safety alerts independent of that storage. No such service has been confirmed on the retail tag. Test on a supported development board with a known recovery path before considering an install. A data-only change would then avoid further firmware installs.

### Controller integration

Sound Lab now runs the [controller](../../firmware/prototype/README.md) compiled to WebAssembly. The browser stages 16-byte chunks, compares every byte read back, asks the controller to commit, performs a simulated boot and checks the timed output against the requested score. The interrupt control stops before commit. The lower-level tests also simulate partial programming. To rebuild the browser controller and test the Cortex-M4 target, run these commands from the project root.

```sh
firmware/prototype/build.sh /tmp/slidetag-prototype
cp /tmp/slidetag-prototype/prototype.wasm www/src/sound/
firmware/prototype/test.sh
npm test
```

See the [stock firmware mapping](stock-sounds.md) and [app investigation](app-sounds.md). The same locator record serves multiple tracking paths. The prototype targets the ring requested by an owner in Find Hub or Find My. It handles one cycle and assumes the platform can distinguish an owner request. All other simulated requests use a fixed reference. This distinction is unverified in the retail callbacks. A working port must preserve the existing safety, volume, timing, stop and low-battery behavior. Google describes [ringing and unwanted tracking protection](https://developers.google.com/nearby/fast-pair/specifications/extensions/fmdn) separately. An incoming ring alone is insufficient to establish that the owner requested it.
