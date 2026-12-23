# SlideTag firmware recovery and interruption handling

**One T015D004 tag completed a browser upgrade from 1.0.29 to 1.0.30. Recovery from an interrupted write, recovery after power loss, downgrading and booting custom firmware are unverified.** The tag advertised 1.0.30 as MS01 after installation. A successful transfer is insufficient evidence of a second bootable image or a protected rescue path.

**After interruption, avoid a diagnostic reconnect or a fresh install.** The [R30 session trace](boot-layout.md#what-select-can-change-after-a-disconnect) shows how a data SELECT can clear the saved position. The earlier pre-transfer exit test had no partial data to lose.

## If an update stalls

1. Keep power and Bluetooth on. Keep the page open while an operation is pending. The test tag accepted a single data object covering the entire image, so the final CRC may arrive only after all the data has been submitted. Avoid battery removal, factory resets and concurrent updaters.
2. Once the updater has stopped, save the phase, error, model, starting and target versions, package SHA-256, and last device-reported offset and CRC. Keep the exact ZIP locally. A provider’s latest release can change between attempts. Avoid sharing credentials, pairing material, addresses or private provider URLs.
3. Look for the display advertisement and verify the version. The separate tracker advertisement cannot confirm the display version. The MS01 address changed during testing. Physically isolate the tag and do not rely on the shared name EH-TEST-FF to identify it.
4. Use the following observations to decide what to do. No recovery sequence in this document authorizes an automatic write.

| Observation | Response |
|---|---|
| Expected version on the intended display | Verify the display, buttons and normal app connection. Avoid reflashing merely because the last acknowledgement was lost. |
| Previous version boots normally | Check tag identity and version again. If only discovery or SELECT failed before any update write, resolve the connection issue and repeat preflight. If a write started, seek vendor recovery guidance before a fresh attempt. |
| Only EH-TEST-FF is visible | Keep power on. Avoid querying the data object. Preserve the report and exact ZIP and ask RETO for a supported recovery path. |
| No confirmed display or DFU radio | Allow startup time, verify Bluetooth and check the normal wake action once the transfer is known to have stopped. Escalate to vendor service if the device remains unavailable. There is no verified hardware rescue sequence here. |

## Evidence from the supplied artifacts

The three ZIPs contain one application entry in `manifest.json`, one 24-byte `firmware.dat` and one `firmware.bin`. There is no separately packaged bootloader, device backup or recovery partition. These archives cannot restore a particular tag's provisioning. Keep an older official package for comparison without assuming the tag will accept it as a downgrade.

| Version | BIN bytes | CRC-32 of DAT | CRC-32 of BIN |
|---|---:|---|---|
| 1.0.27 | 443,356 | d8d41e49 | c7b88d92 |
| 1.0.29 | 447,528 | 39f2bbb6 | 7efc520c |
| 1.0.30 | 448,516 | 37c0244c | 1c1f87ad |

These fixture values use Python `binascii.crc32` on the uncompressed files. CRC checks detect transfer errors. They cannot establish publisher identity. Authenticate the release using a trusted source and verify the full archive digest before any reboot or transfer. A digest obtained from the same untrusted endpoint as the ZIP offers no independent release authentication.

### What the phone app can attempt

In MemoryLink 1.0.1.91, `classes.dex` bridge `co.retopro.memorylink.bridge.T0` hands the ZIP to Nordic's library, disables packet receipt notifications and sets a 400 ms data object preparation delay. The observed call chain does not explicitly disable resume. In `classes3.dex`, examine `no.nordicsemi.android.dfu.SecureDfuImpl`:

- `performDfu` checks `EXTRA_DISABLE_RESUME`. `sendInitPacket` compares the command offset and CRC with the corresponding DAT prefix. The method has branches for a matching partial prefix, a complete command and a reset stream.
- `sendFirmware` compares the reported data CRC with the archive stream's cumulative CRC at that offset. It can continue a matching partial object, handle a complete object boundary separately, and rewind the stream to the current object's start on mismatch. Checksum retries are bounded. Disconnects also have explicit failure paths.
- `selectObject` decodes three little-endian 32-bit fields. `DfuProgressInfo.getAvailableObjectSizeIsBytes` limits the next object to the smaller of the remaining image and the remaining object space.

This is **host library logic**. Its presence does not establish what this tag preserves on disconnect, after a reboot or after battery loss.

### What the tag disclosed

The owner's Android Chrome preflight on 1.0.29 reported maximum 268,435,456 (0x10000000), offset zero and CRC zero for both SELECT queries. Treat that maximum as a protocol limit. R30 therefore fits in one 24-byte command object and one 448,516-byte data object. There are no intermediate executed data-object checkpoints in this layout. A browser write resolving without response measures submitted bytes. The device's offset, CRC and execute result are separate evidence.

The table locates ASCII diagnostics at decimal byte offsets in each uncompressed BIN. Reproduce by searching each byte string for the exact prefix shown.

| String prefix | R27 | R29 | R30 |
|---|---:|---:|---:|
| `Data object CRC` | 95668 | 96908 | 97320 |
| `Update MBR,` | 95696 | 96936 | 97348 |
| `Update MBR failed` | 95756 | 96996 | 97408 |
| `Erasing 0x` | 411067 | 414635 | 415371 |
| `User abort DFU` | 411094 | 414662 | 415398 |
| `Update NVDS` | 411151 | 414719 | 415455 |
| `Created size NOT match` | 411217 | 414785 | 415521 |
| `DFU success` | 411250 | 414818 | 415554 |

The [storage analysis](boot-layout.md) identifies alternate application destinations, an erase before streaming, and temporary redundancy for boot metadata. It does not establish automatic rollback or safety after power loss.

## Browser design and verification gates

- Capture a local, per-attempt journal before the first write. Bind it to package and component SHA-256 digests, target model, version, component lengths, phase, and object boundaries. Track submitted and acknowledged bytes separately. Do not store provisioning secrets. Prevent simultaneous sessions in other tabs.
- For a verified fresh installation only, validate both SELECT replies before writing. Stop on any nonzero counter, CRC or incompatible size. Never treat an interrupted update as fresh because counters appear empty.
- Treat CREATE and all later steps as potentially destructive. After an error, stop writes and preserve the last known evidence. Never infer that a lost EXECUTE acknowledgement means the command failed. Do not blindly replay CREATE, EXECUTE, abort or erase.
- For offline analysis of previously captured state, compare each reported offset with its component length and compute CRC-32 over exactly the corresponding prefix. For example, a data offset of 2000 covers BIN bytes 0 through 1999. A mismatch, changed archive, conflicting component state, unverifiable target, or offset outside the file blocks resume. Even a match is only a candidate for recovery. At an exact boundary the write may already have been executed.
- Keep automatic resume and rollback disabled until validated on spare hardware with an independent restoration path. First simulate wrong package, partial command, partial data, stale CRC, duplicate replies, disconnect before and after every command, lost final acknowledgement, and changed device address. Require zero writes after uncertain failure.
- Restrict any physical interruption tests to expendable hardware with a documented restoration path. Keep link loss, reset and battery loss as separate experiments. Do not start with a data query after interruption.

## What the simulator proves

[Sound lab](custom-firmware.md#sound-lab-prototype) tests interruption of a separate sound record in software. The stock updater uses a different protocol and storage layout. No evidence from this test establishes application rollback, key preservation, or bootloader survival on retail hardware.

The lowest-risk hardware check starts with the isolated unlinked display and a known version. Observe the restart, confirm the expected DFU identity, query both SELECT results, then disconnect before CREATE or any packet write. Record whether MS01 advertises the same version again and whether its normal service reconnects. Distinguish spontaneous startup from a manual wake. Even a successful result only demonstrates exit before transfer.

### Observed on one 1.0.30 display

With an unbound status reply and the display identity checked, one restart was acknowledged. The known EH-TEST-FF appeared about 1.6 seconds later. Two local observers queried the same bootloader in succession before disconnecting. Command and data SELECT each reported maximum 268435456, zero offset and zero CRC on both connections. No CREATE, packet data, EXECUTE, reset or erase was sent to DFU.

MS01 advertised 1.0.30 under a changed address about 5.1 seconds after the final disconnect. The normal GATT name read returned MS01 about 1.1 seconds later. This demonstrates a repeated preflight and return to the display on that unit. These timings are observations from one run. Recovery after a partial image write or loss of power remains untested.

## Recovery tools in Studio

Before restart, choose **Save verified update ZIP** to retain a copy outside the provider. The browser saves the latest local installation attempt separately in site storage. This applies to future attempts made with this version of Studio. Clearing site data, switching browsers or using another origin loses access to that history. A later installation replaces it. Save the report before another attempt.

- Studio rechecks both objects before changing receipt settings. It records the current phase, object range, component lengths and hashes, and checkpoints submitted bytes every 2000 bytes and at object ends. A pending execute is recorded before sending it. Acknowledgement is recorded separately.
- A failed initial journal write prevents installation. Losing local storage after transfer begins may leave stale counters. Studio continues the transfer and warns about the incomplete history. Where Web Locks are available, updater actions exclude concurrent updater actions on the same origin during each operation. Close other tabs, devices and apps before beginning.
- After a stopped transfer, open **Review an interrupted transfer offline** to check the original package and both component digests against the local journal. This never connects to the tag. The previous diagnostic probe was removed because even a query can change the session.
- An incomplete recorded execution prompts for independent confirmation of normal startup and version before a new attempt. Even matching prefixes leave the execution status uncertain. The updater never resumes automatically.

The fault tests in `test/interruption.test.mjs` model loss before and after dispatch for every request and packet of a small multi-object installation. They check that no further action is dispatched after an error. Additional tests exercise an image the size of 1.0.30, bad offsets, checksum mismatch, ambiguous component state and a changed ZIP. These tests describe the host. They cannot reveal the chip's erase order, whether a separate rescue loader survives, or whether it accepts the same version again.

## Memory Link resume comparison

The table describes capabilities of the generic Nordic host library and offline analysis tools. The actual R30 application always returns empty command counters on the traced path. Do not infer that a generic matching-prefix case is reachable. In particular, a valid retained image offset can coexist with no command offset. The browser treats conflicting evidence conservatively.

Resume and automatic reconnection are separate behaviors. In the supplied 1.0.1.91 APK the constructor of `DfuServiceInitiator` in `classes3.dex` initializes `disableResume` to false and `numberOfRetries` to zero. The `T0` bridge in `classes.dex` calls neither override. The Nordic service compares the attempt counter with `EXTRA_MAX_DFU_ATTEMPTS` before restarting on that failure path. Other GATT connection retries and bounded CRC retries are separate. Do not rely on an app automatically reconnecting after a lost transfer.

| Evidence | Nordic SecureDfuImpl in Memory Link | Studio |
|---|---|---|
| Partial command with matching prefix | Can continue the remaining DAT bytes | Checks the remaining bytes offline |
| Partial data with matching prefix | Can continue inside the current object | Checks the remaining bytes offline and compares the recorded range |
| Complete bytes or object boundary | Has handling for executing an object and an already-executed response | Reports ambiguous execution and sends no EXECUTE |
| Different prefix CRC | Can reset the init stream or return to the start of a data object | Rejects the mismatch without a write |
| Missing final acknowledgement | Service outcome depends on the failure path | Preserves the pending phase and directs a normal startup check |

The offsets below are byte offsets within the respective DEX method instruction streams. In `SecureDfuImpl.sendInitPacket`, examine 0x00c2–0x019c for matching and resetting the stream. In `sendFirmware`, 0x012c–0x036a covers cumulative CRC comparison, an exact boundary and rewind. In `DfuBaseService.onHandleIntent`, locate the maximum attempts extra and comparison. These paths describe client behavior. They do not prove flash persistence or bootloader availability.

With Node 22.2+ and a retained package, run the following offline check. Supply the recorded digest from the original download.

```sh
node tools/check-resume.mjs "$ZIP" 1.0.30 "$SHA256"
```

The checker validates the package, compares the incremental prefix CRC with Node's independent zlib implementation at every byte offset and classifies each offset with the observed object maximum. It runs the full archive comparison at representative offsets and models a missing execute acknowledgement. For R29 and R30 the runs covered 447,529 and 448,517 image offsets and 25 command offsets per release. No Bluetooth connection is used.

Before a custom install, obtain a documented recovery entry independent of the application, an accepted stock restoration image for the exact board, and confirmation of how factory provisioning is preserved. A normal reboot and clean SELECT counters demonstrate none of these. Ask the manufacturer whether the same firmware revision is accepted, whether entry works with an invalid application, and whether a service tool can restore provisioning. If a spare is available, verify stock restoration and re-enrollment there before considering a modified image.


## What the software simulations cover

The [offline simulator](../../tools/dfu-simulator.mjs) runs Studio’s fresh installer against a receiver in memory. It has no device adapter. The generic model assumes both open objects survive a disconnect. It compares reported prefix checksums, requires the expected component and object range, and rechecks the selected state before continuing. At a boundary or a missing final acknowledgement it stops. The real ZIP checks above include two init interruptions and four image interruptions in one simulated run per package. For 1.0.27, 1.0.29 and 1.0.30, the final reconstructed files matched the original components exactly. No physical continuation has been demonstrated.

The separate R30 model represents the fields identified in the disconnect trace. It assumes the verified init state can be reestablished and RAM retained, solely to test consequences. At 2,000 bytes received, 1,920 bytes fall into completed 128-byte flushes. A premature data query can change the modeled position to zero and leave a stale CRC. With lost RAM there is no modeled position to recover. This is why the generic simulator's successful results do not authorize a real resume.
