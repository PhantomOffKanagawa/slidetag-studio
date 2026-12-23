# What Memory Link can ask a stock SlideTag to play

**The app can request the tag’s built-in identification sound.** Its `playSound` setting is a boolean on a single identify request. The inspected path has no note list, frequency, duration, audio file, tune ID or persistent sound setting. No supported melody upload was found in this app. That leaves undocumented device capabilities unresolved.

This is a static review of Memory Link Android 1.0.1.91 and Studio’s display protocol. No tag was contacted, no sound was played and no firmware was written.

## From the update screen to Bluetooth

1. In `assets/index.android.bundle`, Hermes function 15580 (`firmwareUsesFactoryReboot`, offset `0x4818e5`) compares the parsed installed version against 1.0.29. In function 26701 (offset `0x5c48a7`), instructions `+0x985` through `+0xab5` set `playSound` to the inverse of that test, then call `bindScannedDevice` with `silent: false`. Both sound choices are logged alongside their packet bytes. These offsets apply to this APK build.
2. In `classes.dex`, `co.retopro.memorylink.bridge.KodachromeBridgeModule.lambda$bindScannedDevice$13` reads `silent`, `playVoice` and `playSound` using `getBoolean`. An explicit `silent` takes precedence. Otherwise either positive sound flag requests the audible variant. Another app flow passes `playVoice: true`.
3. The bridge’s `sendPlayVoice0x1A` chooses a fixed frame for the two update-screen cases. It converts the hex to bytes, gets the display connection through `HH_BleCommunicator.GetFDDBLE`, listens for a reply and calls `BLE.Write`. The separate explicit `silent: true` path calls the single-integer helper with zero and has a fallback to the quiet two-byte payload.
4. In `classes2.dex`, `com.xt.xtandroidbleditherprotocol.XTBleProtocol.getPlayVoiceAndLightWhenFindDeviceWithTimes` has two overloads. Both build command 0x1A. One supplies the low byte of a count. The other appends a boolean converted to 0 for true and 1 for false. The helper alone cannot establish what counts the physical tag accepts.

| Installed version in the firmware screen | Requested effect according to the app | Complete XTE frame |
| --- | --- | --- |
| 1.0.29 and later | Quiet identify | `58 54 45 01 09 1C 1A 01 01` |
| Earlier parsed versions | Audible identify | `58 54 45 01 09 1B 1A 01 00` |

The last byte selects sound for this request. Byte 5 (zero-based) is the low byte of the sum from the opcode onward, so changing that flag also changes the checksum. The 0x20 update-mode restart is a separate operation. The table describes the caller’s intent. Actual beep or LED behavior can vary with firmware.

## Display, tracker and preview are separate

* Studio’s [findDeviceCommand and parseResponse](../../www/src/protocol.js) use the quiet frame and interpret the reply’s model and tracking-network state. [Tag identification](../../www/src/tag.js) may still blink or beep. Observing network state in a display response does not give the display command control over tracker sounds.
* Tracker locating, unwanted-tracking warnings and physical disablement feedback have separate purposes. Preserve these functions, their volume and their timing. [RETO’s support guide](https://www.kodak.retopro.co/pages/support?view=slide-tag-cs) describes a distinct chord and indicator when tracking is switched off. Nothing in the reviewed request selects a replacement for that sound.
* [Sound lab](../../www/sounds.html) previews notes locally. The [embedded buzzer analysis](custom-firmware.md) describes potential internal tone records. Neither the preview format nor an internal record establishes an upload protocol. A supported persistent chime feature would need a documented vendor interface or development firmware and a tested restore path. Keep any prototype limited to an optional non-safety event.
