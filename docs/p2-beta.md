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

1. Start with a stock MS01 and the original T015D004 1.0.30 update ZIP.
   Studio can fetch it from a trusted update provider or use an unopened
   ZIP from your supplier. Other versions and repacked files will fail verification.
2. Save your original photos and settings. Use fresh power, unlink the
   tag from Find Hub or Find My nearby, close other Bluetooth apps and
   move other tags away. Keep your phone charged, nearby and awake.
3. Open [Firmware updates](https://tagstudio.spooo.ky/firmware.html#rings)
   and choose **Custom ringtones**. Tap **Check my tag**. Studio reads the
   exact version when available. Otherwise it can confirm the range
   1.0.27–1.0.30. Choose an exact version and tap **Check both** to
   confirm it and the battery threshold together. **I know the version**
   skips the range check. An empty chooser is inconclusive.

   For older 1.0.x stock, prepare the original 1.0.30 update first using a
   provider or local ZIP. Follow the battery and install checks below.
   After an acknowledged install, wait for normal startup and check for
   1.0.30 before continuing. Stop if the outcome is unclear. The second
   update needs a separate review and confirmation.

   On 1.0.30, tap **Set up P2 beta**. Provider settings are optional.
   Studio checks the feed for the exact pinned SHA-256 before downloading,
   then verifies the bytes, ZIP entries, model and version locally.

4. If the ZIP wasn't verified automatically, choose the original file manually.
   This also works when the browser blocks cross-origin downloads.
   Set and repeat a unique 4–12 digit PIN.
   Remember it. Studio builds and verifies your update in the browser.
   Keep your PIN private and install away from other people. The PIN
   controls song changes and does not encrypt the firmware transfer.
5. Recheck the battery if needed (at least 50% within two minutes). Confirm the precautions,
   restart MS01 into update mode, and choose only the newly appearing
   EH-TEST-FF. Check the final button says **Install P2 beta**. Keep
   power on and stay on the page through completion.
6. Wait for confirmed completion and normal startup. The displayed version
   stays at 1.0.30. Do not install P2 a second time. If interrupted or
   unconfirmed, **keep power on and save the report**. Do not retry,
   reset or reconnect to the updater. A missing final reply can also mean
   the installation finished.

## Change your ring

1. Open **Your tags → Ring Studio**. Draw on the grid or use **Import**.
   For MIDI, choose a track and tap the overview to move the suggested section.
   Pinch or use **+** and **−** to zoom. Drag the green start or gold end,
   or move either by one note. Tap a time to bring that edge into view.
   **Preview solo** plays the excerpt. Tap **Use section** to edit it.
   Allow up to 29 notes in 16 seconds. The locator plays for 12 seconds
   including the optional two-second intro. Use **Tag preview** to hear the timing.
2. Enter your PIN and use **Try until restart**. This uses no permanent
   slot. Re-link your tracker if needed and test Ring and Stop.
3. To keep it, tap **Check tag storage** and then
   **Save across restarts**. Wait for confirmation. On an unclear result,
   leave power on and do not repeat or clear the write.
   Studio keeps the connection for 30 seconds between actions. Hiding
   the idle page releases it. The same tab remembers your selection until
   you disconnect, clear or change the PIN, leave, or encounter an error.
4. To check retention, use **Check tag storage** after a normal restart
   without sending anything first. Use the same browser profile. Studio
   keeps a song identifier locally for comparison. Another Bluetooth ID
   can match the same ring. This identifies the ring, not the physical tag.
5. Use **Check or reset → Clear saved ring** after checking storage to
   return to the stock ring. Clearing leaves old records on the tag.
   **Save to my library** stores a copy in the current browser only.
   Export a ZIP for backup before clearing site data. Import a ZIP of MIDI
   and tone-v1 JSON files to browse the collection without connecting a tag.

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

## Personal builds

The default **Custom ringtones · P2 beta** option loads the pinned Studio
patch. Select **My firmware** only for a trusted personal T015D004 build.
Choose a finished 1.0.30 OTA ZIP or a SlideTag PIN v1 `.stpin` for the exact
stock 1.0.30 base. Paste the file's SHA-256 from your build output and tap
**Verify my firmware**. A ZIP is already complete. A patch needs the stock
ZIP and a new PIN. Installation always requires separate confirmation.

File checks can detect corruption and incompatible package layouts. They
cannot confirm a custom image will boot, preserve keys or keep locator and
unwanted-tracking alerts working. The first-install restrictions still apply.
Switching sites also switches browser history. Never reinstall just because
a different site has no record of your earlier transfer.
