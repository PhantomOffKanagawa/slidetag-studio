# Can R30 identify an owner's ring request?

**Keep all four retail paths on the stock sound unless the platform separately identifies this particular request as an owner's locator action.** In the supplied T015D004 1.0.30 application, I found no such signal at the playback boundary. In particular, the Find My state machine receives the same event from two different control paths. Fast Pair's variable-duration route also participates in unwanted tracking protection (UTP) handling.

This is a static trace of decompressed `firmware.bin`. Code and table locations below are file offsets. I did not test live requests, examine cryptographic internals or change the firmware. See [stock sounds](stock-sounds.md) for the shared player and the limits of the offline playback test.

## Find My routes by state

Two producers send the same start event.

- The handler at `0x32cec` references `fmna_nonowner_control_point.c` from `0x32d3c`. Its start branch calls `0x30df8` with flag index 2 and value 1, then posts event `0x0a` at `0x32d20–0x32d22`. Its stop branch posts `0x0b` at `0x32d54–0x32d56`.
- A separate path at `0x319d0` calls `0x2ff64`. Its start branch likewise sets flag 2 and posts `0x0a` at `0x2ffd4–0x2ffe0`. Its stop branch posts `0x0b` at `0x3000c–0x30012`. This path tests connection flag 5, which the connection handler sets alongside the “Encrypted” diagnostic at `0x308bc–0x308cc`. That fact alone cannot establish who requested the ring.

At `0x33804`, the event sender queues **one byte**. The callback at `0x1819c` loads that byte, sets the second argument to zero and branches to `0x317a0`. This dispatcher indexes the table at `0x55170` by current state and looks up the event byte. The two matching entries for start are shown below.

| State index | Entry | Handler | Playback branch |
|---|---|---|---|
| 2 | `0x55220` | `0x33618` | If eligible, `0x33624` calls `0x3364c`, logged as “sound start - separated”. |
| 7 | `0x550f8` | `0x32478` | `0x3247a` calls `0x336cc`, logged as “sound start”. |

There is another source of the same event. In state 2 the entry at `0x55218` handles event `0x12` by calling `0x335e8`, which posts `0x0a` again. A connection need not be identified in that event either.

The trace does **not** establish that every producer can reach every state. It shows why the ordinary start handler alone cannot prove ownership. State 7 would need a separately verified invariant across event enqueue, delivery and playback. The connection lookup and flag-5 test at `0x3243c–0x32470` select a response and clear flag 2. They do not supply an owner argument to either playback call. Likewise, the owner diagnostic at `0x31cea–0x31cf6` supplies a value to a log call. I found no binding of that value to the dispatched ring event.

## Fast Pair shares ring state with UTP handling

- The fixed 12-second call at `0x48d94` is conditional on `0x35eb4`. That helper reads a byte from settings ID `0x5c`. The clear and save helpers at `0x35e78` and `0x35ee0` use that ID and explicitly name the UTP mode flag in their error messages. Preserve this route unconditionally.
- The variable-duration branch at `0x4903a` consults a RAM field also updated by the UTP mode handling at `0x490ee–0x49114` and `0x49134–0x4914e`. Its playback call at `0x4908c` passes volume, scaled duration and a callback. The shared routine at `0x3548c` logs those arguments, applies battery-dependent volume handling, and on one branch reaches the locator loader at `0x354f8`. None of the three arguments labels the requester as an owner.

The RAM field and stored mode byte have distinct uses. A cleared field, a particular duration, a non-null callback or absence of an explicit UTP indication is insufficient evidence of ownership. This analysis does not classify individual phones or establish which combinations a deployed platform will send.

## Requirements for a future platform integration

Obtain a documented platform event that distinguishes an owner-initiated locator action from a safety, anonymous, shared-user or automatic action. Carry its classification with that request through queueing and completion. Discard it on cancellation, replacement or disconnect. A global “owner connected” flag can outlive a request or describe an unrelated connection. Preserve stock audio for missing, stale or ambiguous classifications, including when requests overlap. Preserve all existing stop, timer, volume and battery behavior. Treat the prototype's injected owner classification as a test fixture.

## Reproduce the Find My dispatch table

Run this read-only check alongside the extracted R30 BIN. The linked image base is `0x403000` and Thumb function pointers have bit 0 set. For the producer and consumer traces, disassemble the listed offsets as little-endian Arm Thumb.

```python
from pathlib import Path
from struct import unpack_from

image = Path("firmware.bin").read_bytes()
assert len(image) == 448516
base = 0x403000
hits = []
for state in range(9):
    table, count = unpack_from("<IB", image, 0x55170 + 8 * state)
    for slot in range(count):
        entry = table - base + 8 * slot
        event, handler = unpack_from("<B3xI", image, entry)
        if event == 0x0a and handler:
            hits.append((state, entry, (handler & ~1) - base))
assert hits == [(2, 0x55220, 0x33618), (7, 0x550f8, 0x32478)]
print([(state, hex(entry), hex(fn)) for state, entry, fn in hits])
```
