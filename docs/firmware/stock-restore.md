# Returning a SlideTag to stock firmware

**No verified same-version reinstall or independent rescue path was found for T015D004.** On the test tag, installing stock 1.0.30 over 1.0.29 worked. On 1.0.30, opening update mode, querying the tag and disconnecting before any image write also worked. Neither test shows that an incomplete or broken application can enter update mode, or that a second copy of 1.0.30 would be accepted.

If an update has already failed, follow [interruption handling](recovery.md#if-an-update-stalls). Preserve power, the exact package and the attempt report. Avoid a factory reset, battery removal or another flash while the outcome is uncertain.

## Can the official app reinstall the current release?

The normal Android Memory Link 1.0.1.91 update screen **shows Done when versions match**. It does not offer a reinstall action on that branch. This is a software decision. The separate question of what the device itself would accept remains open.

The evidence below uses the supplied APK, SHA-256 `fc52c05da62209ac11fc1afd03056ab29a19ed8b8158fa1636c9f612943f89f0`. Numbers refer to Hermes functions in `assets/index.android.bundle`. Offsets following a plus sign are relative to the start of the function's instructions.

| Function | Observed behavior |
|---|---|
| 14641, `isDeviceFirmwareCurrent`, +0x6f–0x81 | Checks whether the parsed version comparison equals zero. If parsing fails, the earlier branch compares trimmed lower-case strings and requires a nonempty installed string. |
| 15597, `FirmwareUpdateAvailableScreen`, +0x2a4–0x2c4 and +0x6a3 | Compares the device’s firmware with the offered release. A match jumps to +0x80e and renders `common.done` at +0x822. The other branch contains `firmware.update` at +0x741 and additional availability checks. |
| 21187, +0x2a–0x4b | The update action leads to the disclaimer with a device ID and offered version. |
| 14642, `isDeviceFirmwareOutdated`, +0x9f–0xb4 | For two parsed versions this helper negates equality. A mismatch in this helper alone does not establish that an older release is supported. |

The Android bridge can pass a local package path to its DFU library. That lower-level capability does not provide a user-facing recovery workflow. Studio's [firmware page](../../www/src/firmware/page.js) separately requires a newer release for the update path. Retaining a verified ZIP allows offline comparisons and preserves the exact artifact. A provider rolling forward to another version does not make that new file suitable for resuming an older transfer.

## What does power-on entry mean?

Memory Link distinguishes ordinary startup, a manual update prompt and an automatic restart.

- Hermes function 15580, `firmwareUsesFactoryReboot`, compares the parsed version against 1.0.29 using greater-than-or-equal at +0xa2. Function 26701 references `prepareFirmwarePowerOff` at +0x59f and `sendFirmwareFactoryReboot` at +0x62f. The latter uses the running display's Bluetooth service. The Android power-off preparation method simply returns a result with `awaitingDeviceDisconnect` false.
- Function 15585 selects the on-screen power-on, automatic restart or power-off steps at +0xcb8–0xcca. Function 21165 selects different timeout prompts at +0x8c–0x9e. The English resources describe a manual sequence of five presses to turn off and one to turn on, a power-on-only prompt, and an automatic restart retry. The prompts concern a prepared update session. They do not document a cold-start boot override.
- [RETO’s SlideTag support guide](https://www.kodak.retopro.co/pages/kodak-slide-tag-support) describes a single press as waking the tag (question 1), five presses as disabling tracking (question 16), and a separate hardware reset for ownership changes (question 17). These actions have user-visible consequences. The guide does not identify any of them as a firmware rescue procedure.

The [recorded 1.0.30 test](recovery.md#observed-on-one-1030-display) saw two successful SELECT sessions and a return to MS01 about 5.1 seconds after the final disconnect. The earlier 1.0.29 observation saw EH-TEST-FF about 1.9 seconds after the display received a restart request. Both began with a working application. The tag's appearance under a different Bluetooth address is insufficient to infer a separate processor, immutable bootloader or protected flashing mode.

## What can the package establish?

All three supplied archives have only the application entry, a 24-byte initialization file and an application binary. The R30 application itself includes DFU diagnostics and test-mode advertising messages. In the extracted R30 BIN, `DFU begin` appears at byte 94912, `Test Ble ADV start!` at 313544 and a reset-reason list including power-on, deep sleep and ISP at 415822. A reset-reason label gives no evidence that the owner can invoke that mode on this board.

There is also a field labelled `img_version` in the application diagnostics. In R30, a Thumb routine logs three inputs and compares the third to a fixed word at file offset `0x17540`. The same word occurs at DAT bytes 16–19 in **all three** packages. It cannot distinguish the three retail release numbers. The diagnostic does not establish the full acceptance policy, rollback checks or flash layout. Reproduce the stock comparison using the original archives in a local folder.

```python
from pathlib import Path
from zipfile import ZipFile

words = set()
for revision in (27, 29, 30):
    archive, = Path('.').glob(f'firmware-1.0.{revision}-*T015D004*R{revision}-OTA*.zip')
    with ZipFile(archive) as z:
        image = z.read('firmware.bin')
        init = z.read('firmware.dat')
    location = image.index(b'image version error') - 4
    assert image[location:location + 4] == init[16:20]
    words.add(init[16:20])
    print(revision, hex(location))
assert len(words) == 1
```

Expected offsets are `0x16ed0`, `0x173a8` and `0x17540`, respectively. The application ZIP omits a separate provisioning backup. Read [preservation](preservation.md) before relying on a return to stock for tracker enrollment.

## Decision before custom firmware

1. Ask RETO for the supported recovery entry on the exact board revision when the application cannot start. Request the documented results for same-version installation, downgrade, interrupted erase and power loss. Ask whether a service fixture or return to the manufacturer is necessary.
2. Obtain a manufacturer-approved restoration package and confirmation of which factory data survives the procedure. An application archive alone cannot recreate missing device-specific credentials.
3. On a spare unit, first test a documented recovery entry without starting a transfer. A healthy unit reaching DFU proves only that route under healthy conditions. Require independent evidence for entry with an invalid application before relying on it.
4. If the vendor supports a same-version installation, verify it on a spare using the supported process. An unchanged advertised version cannot prove a write took place. Retain the transfer and commit log, verify normal startup and the display, button, sound and battery behavior, and test official tracker enrollment and safety functions.

Until those questions are settled, keep custom work in the [emulated sound controller](../../firmware/prototype/README.md). This review used local files and earlier observations only. No device was contacted or reflashed.
