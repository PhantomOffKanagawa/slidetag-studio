# Sound controller for a simulated Cortex-M4

This prototype boots an independent sound controller in Unicorn. It shares the score validator and slot selection logic in [tone.c](../sound/tone.c) with a browser build. The prototype defines a new mailbox protocol for experiments. No Bluetooth service, SlideTag board support, radio, bootloader or retail firmware package is included. Do not send these frames or binaries to a tracker.

## Run it

Use a POSIX shell, Node.js 18+ and uv. The scripts use pinned Zig, Unicorn and pyelftools packages. The first build may download them. Run from this directory.

```sh
./test.sh
./build.sh /tmp/slidetag-prototype
uv run --no-project --with unicorn==2.1.4 --with pyelftools==0.33 python emulate.py /tmp/slidetag-prototype/prototype.elf
```

The demo transfers an original rising chime, compares every staged byte, commits the score and prints the callback sequence. Expect 523 Hz, a rest, then 784, 988 and 1175 Hz. Append a raw score filename to the last command to play a different score. Use four bytes per event, a little-endian unsigned 16-bit frequency followed by a little-endian unsigned 16-bit duration. Frequency is 200–4000 Hz or zero for a rest. Duration is 10–1000 ms. Each score needs an audible event, at most 128 events and at most 16 seconds total.

## Prototype protocol

One request at a time, no larger than 20 bytes. Opcode and status are one byte. All multibyte integers are unsigned little-endian. Replies start with the opcode and status. The host must compare every READ reply with the source score before COMMIT.

| Opcode | Request after opcode | Behavior |
|---|---|---|
| 01 BEGIN | length u16, score CRC-32 u32 | Reserve a 4–512 byte score, multiple of four. CRC matches zlib.crc32 over the exact event bytes. |
| 02 WRITE | offset u16, 1–16 bytes | Append at the next offset, starting at zero. |
| 03 READ | offset u16, count u8 | Return 1–16 staged bytes after the reply header. Requires all writes and sequential reads from zero. |
| 04 COMMIT | empty | Require full readback and stopped playback. Validate CRC and score, save to inactive slot and check selection. |
| 05 ABORT | empty | Discard staging only. |
| 06 PLAY | empty | Restart playback of the active score, or the immutable 660 Hz, 100 ms fallback. |
| 07 STOP | empty | Immediately silence output. |
| 08 STATUS | empty | Return slot u8 (0, 1, 255 for default), playing u8, staged length u16, received u16 and readback u16. |
| 09 RING | event u8 | Simulate one ring cycle. 1 and 2 represent trusted Find Hub and Find My owner events. Other events and missing scores use a fixed three-pulse reference. |

These event labels exist only in the emulator. They confer no permissions. A real integration must obtain the event class from the trusted tracker stack, keep all unspecified and safety events on their original paths, and respect platform timing, loudness and stop handling. Never expose this mailbox as an unauthenticated Bluetooth service.

Status codes are 0 success, 1 malformed frame, 2 wrong state or sequence, 3 bounds, 4 checksum mismatch, 5 invalid score and 6 storage verification failure. After a protocol error, ABORT and start over. A lost COMMIT acknowledgement requires checking STATUS first. This protocol assumes a trusted emulator caller and does not authenticate commands.

## Runtime and limits

- The synthetic linker script defines code at 0x10000, RAM at 0x100000 and two independent 544-byte storage records at 0x200000. The emulator loads the initial stack and Thumb entry from the synthetic vector table, then advances the mailbox at each breakpoint. The host supplies elapsed milliseconds. The output callback records the frequency, with zero for silence. This models scheduling, without driving an electrical buzzer.
- The Wasm build exports `memory`, `boot()`, `request_ptr()`, `response_ptr()`, `exchange(length)`, `advance(ms)`, `frequency()`, `remaining()` and `slots_ptr()`. Write the request at the request pointer and copy the returned length of bytes at the response pointer. Boot clears playback and staging while preserving slots. To simulate persistence between instances, save and restore exactly 1088 bytes at the slot pointer and call boot before playback. Only restore while idle.
- The controller writes the inactive slot body first, verifies it byte by byte, writes the four-byte marker last and rechecks the selected record. The ARM test corrupts a body byte before verification and models all 545 prefixes of a replacement record with an intact previous record. The Wasm test confirms the fallback after marker corruption. Simulated byte writes cannot establish flash erase isolation, voltage tolerance, retention or power-loss guarantees on real hardware. This protects only prototype score data. It does not establish a firmware rollback path.

## Check the retail locator audio routine offline

From the project root, run the following with an extracted T015D004 R30 BIN and optional Sound Lab JSON exports. The harness checks the input SHA-256 before executing the known ARM routine. Keep retail firmware and any private scores outside the repository.

```sh
firmware/prototype/check-r30.sh /path/to/firmware.bin /path/to/buzzer-score.json
```

The test builds the ARM controller, stages a score, reboots its emulator and requests each modeled owner ring. Python folds rests into the preceding gap and supplies the result via a simulated storage read to a second ARM emulator. This runs the actual 1.0.30 locator loader and tone converter from a read-only image. The test captures the frequency, on-time and gap triples before the buzzer driver and compares them to the expected values. It also checks a fresh stock lookup, the prototype’s fixed reference event, a full 32-note sequence and invalid inputs.

This exercise covers the raw six-byte note representation, with a 192-byte payload ceiling. The prototype’s 128-event editor can generate scores beyond that limit. The test rejects more than 32 audible notes or a leading rest instead of silently truncating a song. The raw representation preserves millisecond timing. The compact representation is outside this test.

The two emulators are connected by a test harness. No production owner-event classification, tag storage writes, physical buzzer measurements, radio service, boot or installation are tested. The harness emits no OTA package. Never flash the synthetic ELF or WASM. Replacing the shared locator record globally could also change alerts outside owner requests.
