# STR1 owner sound transfer

[Sound lab’s browser client](../../www/src/sound/ble.js) sends a short score to a development device implementing [the STR1 service](../../firmware/prototype/sound_service.c). **The stock SlideTag has no confirmed STR1 service.** The prototype runs in a simulator. A physical device still needs a BLE adapter, trusted ownership checks, persistent storage and playback integration. No real hardware was used to test this client.

## How to use the client

Run from a secure browser context with Web Bluetooth. In a button handler, call `await uploadSound(events)` directly so the browser can show its chooser. `validateSound(events)` checks the same limits synchronously and throws on invalid input. Only select a development board you control. The chooser filters by the custom service alone. A missing device is expected for an unmodified retail tag.

* Service UUID `2c0b97f0-a163-47f7-9ede-50189dc37d63` must be advertised and exposed as a primary service.
* Characteristic UUID `2c0b97f1-a163-47f7-9ede-50189dc37d63` must support reads and writes with response. The client requests no other service and has no name or generic characteristic fallback.
* The board must authenticate the owner and enforce encryption on each access. The browser never supplies an owner flag. The service UUID, protocol greeting, sequence counter and CRC cannot establish ownership. The adapter must clear the session on disconnect or loss of authorization, exclude other clients and reject writes without response.
* Start on a fresh connection. The first authorized read returns exactly four ASCII bytes, `STR1`. The browser uploads one score, waits for the commit acknowledgement and disconnects. It sends no playback, pairing, tracker, display or firmware commands.

## Score format

The input is an array of 1–128 pairs of integers `[frequencyHz, durationMs]`. Frequency is 200–4000 Hz or 0 for a rest. Each event lasts 10–1000 ms, with a maximum total of 16 seconds. The first event must be audible. No more than 32 events may be audible. The radio score keeps rests as separate events. Playback integration can add consecutive rests to the preceding note’s gap. A clip that works in the browser’s local preview may exceed these stricter limits.

Each pair becomes two unsigned little-endian 16-bit integers. Only the resulting 4–512 bytes of score data enter the upload, never the original recording. For example, `[[440,100]]` encodes as `b8 01 64 00`.

## Exchange

Each operation consists of a characteristic write with response followed by a characteristic read. The ATT write response confirms transport, and the read supplies the application result. Multibyte integers use little-endian encoding. Each request starts with a one-byte sequence counter and a one-byte opcode. Sequence numbers start at 1 and increment once per operation.

| Operation | Opcode | Remaining request bytes | Successful reply after sequence, opcode and zero status |
| --- | --- | --- | --- |
| BEGIN | 1 | Total byte count (u16), CRC32 of the complete encoded score (u32) | Empty |
| WRITE | 2 | Byte offset (u16), next 1–16 bytes | Empty |
| READ | 3 | Byte offset (u16), byte count (u8) | Exactly that many staged bytes |
| COMMIT | 4 | Empty | Empty |

Offsets start at zero independently for the write and read passes. A maximum-size score takes 66 requests. The browser compares every staged byte before issuing COMMIT. It rejects any unexpected sequence, opcode, status, length or readback. Only one upload runs at a time in a page. Every GATT operation has a 15-second timeout and no automatic retry. The browser chooser waits for the user.

If the link fails before COMMIT, disconnect and check the board before starting a fresh transfer. If the commit reply is lost, the result is unknown. Check the saved sound locally before retrying. A successful acknowledgement establishes what the service reported. Verify persistence after a restart and test actual audio separately. Keep owner customization separate from unwanted-tracking and disablement alerts.

## Testing

Run `node --test test/sound-ble.test.mjs` from the repository root. The tests use simulated GATT devices without opening Bluetooth. See the [firmware notes](custom-firmware.md) for limits on applying simulator results to hardware.
