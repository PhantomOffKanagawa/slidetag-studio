# Custom ringtones for SlideTag MS01

[Ring Studio](https://tagstudio.spooo.ky/ring.html) lets you draw a ringtone
or import a MIDI or tone-v1 JSON file you have permission to use. Try the
editor without connecting a tag. Saving to the tag requires P2 firmware.

## Decide whether to install

P2 is an unofficial, experimental update for the T015D004 MS01 display.
One test tag retained its ring after battery removal and played it through
Google Find Hub. Stop also worked. The direct stock-to-P2 upgrade has
been simulated. The hardware test used an earlier experimental build
before installing P2. Other hardware revisions, battery life, and
unwanted-tracking behavior after this update have not been verified.

**A failed update can disable the tag permanently.** No verified rescue,
key backup, PIN reset or rollback is available. Use a spare tag. A custom
ring affects all locator alerts, including unwanted-tracking alerts. Keep
these audible and check playback. Longer sounds can use more battery.

## Install once with Android Chrome

1. Start with stock 1.0.30 and the matching original T015D004 update ZIP.
   Keep the ZIP unopened. Studio cannot extract it from the tag. If you
   do not have it, obtain it from your manufacturer or trusted supplier
   before starting. Other versions and repacked files will fail verification.
2. Save your original photos and settings. Use fresh power, unlink the
   tag from Find Hub or Find My nearby, close other Bluetooth apps and
   move other tags away. Keep your phone charged, nearby and awake.
3. Open [Firmware updates](https://tagstudio.spooo.ky/firmware.html#rings)
   and tap **Set up P2 beta**. No provider address or earlier beta is needed.
   Wake the tag with the rear button, check the version and select MS01.
   If it doesn't appear, stop and check compatibility.
4. Choose your original ZIP. Set and repeat a unique 4–12 digit PIN.
   Remember it. Studio builds and verifies your update in the browser.
   Keep your PIN private and install away from other people. The PIN
   controls song changes and does not encrypt the firmware transfer.
5. Complete the battery check (at least 50%). Confirm the precautions,
   restart MS01 into update mode, and choose only the newly appearing
   EH-TEST-FF. Check the final button says **Install P2 beta**. Keep
   power on and stay on the page through completion.
6. Wait for confirmed completion and normal startup. The displayed version
   stays at 1.0.30. Do not install P2 a second time. If interrupted or
   unconfirmed, **keep power on and save the report**. Do not retry,
   reset or reconnect to the updater. A missing final reply can also mean
   the installation finished.

## Change your ring

1. Open **Your tags → Ring Studio**. Choose **Import** or **Draw or edit
   notes**. Use up to 29 notes. Tap **Use edit** after drawing.
2. Enter your PIN and use **Try until restart**. This uses no permanent
   slot. Re-link your tracker if needed and test Ring and Stop.
3. To keep it, tap **Check tag storage**, select the same MS01, then
   **Save across restarts**. Wait for confirmation. On an unclear result,
   leave power on and do not repeat or clear the write.
4. To check retention, use **Check tag storage** after a normal restart
   without sending anything first. Use the same browser profile. Studio
   keeps a song identifier locally for comparison. Another Bluetooth ID
   can match the same ring. This identifies the ring, not the physical tag.
5. Use **Check or reset → Clear saved ring** after checking storage to
   return to the stock ring. Clearing leaves old records on the tag.
   **Remember song** stores a copy in the browser only.

P2 has 14 single-use slots. A changed save or clear consumes one slot.
The last slot is reserved for clearing, allowing up to 13 saves if you
never clear between them. Duplicate saves consume no slots. When storage
is full you can still try temporary rings. Do not reinstall to reclaim space.

## Package

The [unprovisioned patch](../www/SlideTag-PIN-1.0.30-p2.stpin) contains
no personal PIN or complete stock image. Studio checks the SHA-256 of
the patch and base ZIP before building locally. The expected patch digest
is `7cf6e0eb9a2b928fe0bc594ebbadecc7c425a8a8b2d2a4d1300d1faaa7559c40`.
The original ZIP digest is
`0eebac0fc236960f74d940abfe371317cd2dcafb5946da6be21b7e12fd24248e`.
