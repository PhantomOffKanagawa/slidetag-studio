# Sound controller for a simulated Cortex-M4

This prototype boots an independent sound controller in Unicorn. It shares the score validator and slot selection logic in [tone.c](../sound/tone.c) with a browser build. It includes an offline mailbox and a separate handler for a proposed Bluetooth service. Both run in simulation. Do not send these frames or binaries to a retail tracker.

## Run it

Use a POSIX shell, Node.js 18+ and uv. The scripts use pinned Zig, Unicorn and pyelftools packages. The first build may download them. Run from this directory.

```sh
./test.sh
./build.sh /tmp/slidetag-prototype
uv run --no-project --with unicorn==2.1.4 --with pyelftools==0.33 python emulate.py /tmp/slidetag-prototype/prototype.elf
```

The demo transfers an original rising chime, compares every staged byte, commits the score and prints the callback sequence. Expect 523 Hz, a rest, then 784, 988 and 1175 Hz. Append a raw score filename to the last command to play a different score. Use four bytes per event, a little-endian unsigned 16-bit frequency followed by a little-endian unsigned 16-bit duration. Frequency is 200–4000 Hz or zero for a rest. Duration is 10–1000 ms. Each score needs an audible event, at most 128 events and at most 16 seconds total.

## Offline emulator mailbox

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

## STR1 owner sound transfer

The [service handler](sound_service.c) accepts only operations 01–05 from the table. Keep the mailbox private, including all playback, status and ring commands. The service and characteristic UUIDs are defined in [sound_service.h](sound_service.h). The characteristic supports ordinary reads and writes with response. Reject nonzero offsets, prepared writes and writes without response in the platform adapter.

1. The first authorized read claims the session and returns ASCII `STR1`. The platform must supply a unique nonzero connection lifetime ID and fresh, verified encryption and owner flags on every operation. Never accept these values from the peer. Serialize service calls with playback and storage.
2. Prefix every request with a sequence byte starting at 1. Keep the entire request within 20 bytes. Read each reply before writing again. Replies are sequence, opcode, status and optional data. An expected sequence is consumed even on a protocol error. The sequence never wraps. Use 16-byte chunks where possible.
3. Compare all returned bytes before COMMIT. Transfer the original event bytes including rests. The first event must sound and at most 32 events may sound. The handler checks complete readback, CRC and score bounds before saving. CRC checks for accidental corruption only.
4. A successful COMMIT or ABORT ends the session. The last reply remains readable until disconnect. If the final reply is lost after disconnect, the outcome is unknown. STR1 cannot query the saved score. Call `sound_disconnect(id)` on disconnect or loss of authorization to erase staging and responses. Other connections cannot evict this session.

Wasm tests supply simulated platform state to `sound_read(id, encrypted, owner)` and `sound_write(id, encrypted, owner, length)`. Use `sound_request_ptr()` for input and `sound_response_ptr()` for output. Read returns a byte count or zero on refusal. Write returns zero on acceptance. These tests exercise the handler without verifying a radio or owner identity.

The [board integration library](../port/README.md) defines `SLIDETAG_PORT`. This excludes the synthetic boot, test mailbox and playback controls, and uses platform-supplied storage operations. The board calls `tag_sound_init` before registering the service.

## Runtime and limits

- The synthetic linker script defines code at 0x10000, RAM at 0x100000 and two independent 544-byte storage records at 0x200000. The emulator loads the initial stack and Thumb entry from the synthetic vector table, then advances the mailbox at each breakpoint. The host supplies elapsed milliseconds. The output callback records the frequency, with zero for silence. This models scheduling, without driving an electrical buzzer.
- The Wasm build exports `memory`, `boot()`, `request_ptr()`, `response_ptr()`, `exchange(length)`, `advance(ms)`, `frequency()`, `remaining()` and `slots_ptr()`. Write the request at the request pointer and copy the returned length of bytes at the response pointer. Boot clears playback and staging while preserving slots. To simulate persistence between instances, save and restore exactly 1088 bytes at the slot pointer and call boot before playback. Only restore while idle.
- The controller writes the inactive slot body first, verifies it byte by byte, writes the four-byte marker last and rechecks the selected record. The ARM test corrupts a body byte before verification and models all 545 prefixes of a replacement record with an intact previous record. The Wasm test confirms the fallback after marker corruption. Simulated byte writes cannot establish flash erase isolation, voltage tolerance, retention or power-loss guarantees on real hardware. This protects only prototype score data. It does not establish a firmware rollback path.

## Check the retail locator audio routine offline

From the project root, run the following with an extracted T015D004 R30 BIN and optional Sound Lab JSON exports. The harness checks the input SHA-256 before executing the known ARM routine. Keep retail firmware and any private scores outside the repository.

```sh
firmware/prototype/check-r30.sh /path/to/firmware.bin /path/to/buzzer-score.json
```

The test builds the ARM controller, stages a score, resets the emulated controller and verifies the saved notes. It then loads the compiled ARM [ring adapter](r30_ring.c) and a read-only snapshot of both sound slots alongside the R30 application. The stock firmware starts at one of four call sites. The harness emulates a storage read and passes its temporary copy into the adapter. The original loader and converter run on that result. The harness executes the retail player at file offset `0x24c3c` and the queue insertion routine at `0x24784`. It compares every queued frequency, duration and gap with the expected score, checks the entire queue and its indices, and checks the returned duration. The timer and platform calls are stubbed. A correct sum does not prove the physical sound lasts that long or repeats correctly.

The queue test starts a maximum-length 32-note tune at each of the 188 circular buffer positions. It repeats each start with only three entries free, requiring the stock three-note sound to fit without changing any earlier entry. This isolates queue behavior with the player initialized and no concurrent producer. The platform must guarantee an idle player through enqueue before authorizing substitution.

The test keeps the original code, score slots and permanent sound record read-only. A valid owner request allows the adapter to fold rests into the previous gap and replace only the temporary payload and length. The six-byte representation handles 32 audible notes within 192 bytes. A leading rest, more than 32 notes, both scores corrupt, unknown ownership, or an excluded route leaves the original copy intact. The controller’s 128-event editor and this representation have different limits.

The emulator supplies the origin, owner decision and idle state. The call site alone cannot authenticate an owner. See [the route evidence](../../docs/firmware/stock-sounds.md#ring-request-routing). The hardware integration still needs a trusted event source, an owner-authorized configuration channel and independently verified storage. No radio, physical volume, boot, installation, or rollback is tested. This emits no OTA package. Never flash the synthetic ELF or WASM.
