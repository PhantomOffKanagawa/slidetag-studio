# Firmware updates

Open **Your tags → Firmware updates**. No provider, firmware archive or manufacturer account is included. Only use a provider you trust to supply software for this exact device. Anyone controlling both the metadata and archive can supply a matching checksum.

## Check a release

1. Wake the display with the rear button. Use **Read tag** for MS01 or enter its verified installed version. A saved version is a hint from the last scan. If Chrome cannot read advertisements directly, use **Check tag** with a possible version and select your isolated MS01. The [chooser filter](https://developer.chrome.com/docs/capabilities/bluetooth#manufacturer-data-filter) matches the packed version bytes before selection. A blank list or cancellation proves nothing. Wake the display and try again. The provider version is only a candidate until matched. The tracker’s Device Information service reports a separate software revision.
2. Paste the complete HTTPS metadata URL. The provider is contacted only on **Check for updates**. The address is saved locally only if requested. Avoid saving URLs with embedded tokens. Forgetting an address clears the saved preference.
3. Studio compares the three numeric version fields. A blank installed version still allows a release lookup. Equal, older and paused releases cannot be installed. After a link expires, check again.
4. Read the [preservation checklist](preservation.md). Keep an independent copy of your photos, settings and original release information. Keep the original ZIP if available. There is no verified key export or downgrade path.
5. Download and verify before restarting. Keep other tags away, unlink from the owner’s network, then close other Bluetooth apps. For 1.0.29 and above the restart action checks the binding reply and sends a single restart request. For older versions follow the manufacturer's power-cycle procedure. Select **EH-TEST-FF** promptly. This name does not prove device identity.
6. Only use preflight for a fresh update. If a transfer stopped, avoid reconnecting for a data query because it can clear the saved position. For fresh updates, check both SELECT results. An existing offset or CRC blocks installation. Installing is a separate explicit action. Keep the tab in front, screen awake, battery fresh and phone close. An interrupted transfer may require manufacturer service. See [recovery](recovery.md).
7. After an acknowledgement, wait for startup and verify the display's advertised version. An acknowledgement alone cannot prove a successful boot. Recheck the display and re-enroll tracking separately.

The update is for the T015D004 display. One physical 1.0.29 → 1.0.30 transfer succeeded using the earlier browser prototype on Android Chrome. This integrated flow has been tested with simulated Bluetooth. Linux Chromium can hide both secondary GATT services. Native Android uses the Capacitor BLE plugin.

## Provider contract

Use the full latest-release endpoint, in the same format as RETO's Memory Link API. No URL is inferred. The app sends a GET without cookies, device identity, or installed version. Both the JSON and package must be directly accessible over HTTPS, with CORS allowing the app origin. Use public or short-lived signed links. Avoid HTTP redirects. The service worker bypasses these requests.

```json
{
  "version": "1.0.30",
  "updatesEnabled": true,
  "downloadUrl": "./release.zip",
  "sizeBytes": 297209,
  "checksumSha256": "0eebac0fc236960f74d940abfe371317cd2dcafb5946da6be21b7e12fd24248e",
  "notes": "Example release",
  "notesTexts": { "en": "Example localized notes" }
}
```

The sample size and digest identify the analyzed R30 ZIP. Replace them with the actual file's values. The URL may be relative to the metadata or absolute. Localized notes, size and the boolean updatesEnabled flag are optional. An explicit false pauses downloads and allows metadata-only replies. The enabled format requires a 64-digit SHA-256 in hexadecimal. Extra provider fields are ignored. No download link or package is saved in Studio's preferences.

The decoder accepts the observed three-file application ZIP format with stored or raw DEFLATE entries, at most 2 MiB compressed and 481,280 bytes for the image. It checks entry CRCs, manifest, DAT marker, matching supported compatibility words and image length, T015D004 family text and embedded XR version. These format checks do not establish the manufacturer’s signature policy. New formats need review before use.

## Research and first sound prototype

- [Owner ring ARM library, verification and remaining hardware requirements](../../firmware/port/README.md)
- [Browser sound upload protocol](sound-ble.md) and [owner versus safety ring routing](ring-routing.md)

- [Firmware layout, buzzer evidence and development milestones](custom-firmware.md)
- [Keep owner data safe and evaluate self-hosted tracking](preservation.md)
- [Application slots, boot metadata and volatile transfer state](boot-layout.md)
- [Same-version restoration and independent entry](stock-restore.md)
- [Chip identification and physical recovery](hardware-recovery.md)
- [Recovery design and interruption tests](recovery.md)
- [Listen to the original adventure cue](lantern.wav) or [inspect the score](beep-score.json). Regenerate with `python3 scripts/preview-chime.py`. It is a sound preview only. No tag firmware is modified.
