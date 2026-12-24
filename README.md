<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/readme/wordmark-dark.png">
    <img src="docs/readme/wordmark-light.png" alt="SlideTag Studio" width="520">
  </picture>
</p>

<p align="center">
  <img src="docs/readme/banner.png" alt="A picture dithered to the tag's six ink colours, shown close up, whole, and in the app's album" width="100%">
</p>

<p align="center">
  Your own pictures, albums, calendar and countdowns on a KODAK SlideTag, from a web page or an Android app.
</p>

<p align="center">
  <a href="#what-it-does"><img src="docs/readme/btn-what.png" alt="What it is" width="200"></a>
  <a href="https://tagstudio.spooo.ky/"><img src="docs/readme/btn-live.png" alt="Try it live" width="200"></a>
  <a href="#install"><img src="docs/readme/btn-install.png" alt="Install it" width="200"></a>
</p>

An unofficial replacement for the KODAK Memory Link app. The SlideTag is a small Bluetooth
tag with a 240×240 six-colour e-ink screen; this app prepares pictures for it and sends them.
One codebase runs as a web page and as an Android app.

Not affiliated with Kodak or RETO.

<p align="center">
  <img src="docs/readme/screens-1.png" alt="Home, photo editor with colour and dithering panel, and album screens" width="100%">
</p>
<p align="center">
  <img src="docs/readme/screens-2.png" alt="Calendar, countdown and Your tags screens" width="100%">
</p>

## Install

- **Web:** open <https://tagstudio.spooo.ky/> in Chrome or Edge
  (Android, Windows, macOS, Linux, ChromeOS). Nothing to install; it works offline after the
  first visit and can be added to the home screen.
- **Android app:** download the APK from the
  [latest release](https://github.com/PhantomOffKanagawa/slidetag-studio/releases/latest) and
  open it. It is a debug build, so Android asks you to allow installing from your browser, and
  a newer release cannot be installed over an older one: uninstall first.
- **iPhone / iPad:** see [iOS](#ios).

## Custom ringtones · optional P2 web beta

[Open Ring Studio](https://tagstudio.spooo.ky/ring.html) to draw a ring or
import your own MIDI, tone-v1 JSON or ZIP collection. Choose a MIDI track,
trim by note, and preview the result. The editor and local library work
without firmware changes.
To send a ring, use Chrome on Android and a compatible MS01 running P2.

[Read the installation guide](docs/p2-beta.md) before
[setting up P2](https://tagstudio.spooo.ky/firmware.html#rings).
You need the original T015D004 1.0.30 update ZIP. Studio guides older stock
tags through an initial stock update and a separate version check. The beta has been tested on one tag. Installation can permanently
disable a tag and no independent recovery has been verified. The Android APK
release is separate from this web beta.

## What it does

| Screen | What you get |
| --- | --- |
| **Photo** | A photo (gallery, paste, drop) with pinch zoom, rotation, text and colour tuning, shown immediately. The preview shows the exact pixels that are sent |
| **Album** | Up to 12 pictures stored on the tag, changed with the button on the back or automatically every 1–30 days. Tap to edit, drag to reorder |
| **Calendar** | Six layouts; the tag draws the date over a built-in or custom background |
| **Countdown** | Four styles; the tag draws the number of days, the title and label can be moved and resized |
| **Your tags** | Several tags with names, a picture of each tag's shell design, battery level (Android app), clock sync, a jump to Google's Find Hub |

The default dithering ("Kodak app") reproduces the official app's standard dither pixel for
pixel; `test/image.test.mjs` checks it against output of the official app's own library.

Whenever the app needs the tag it shows a sheet asking you to press the button on the back,
and connects as soon as the tag wakes up. Errors say what to do with the tag, not just what failed.

Not carried over from the official app: firmware updates, NFC pairing, the cloud account,
phone-scheduled picture changes, to-do lists and stickers.

## Layout

```
www/                  the whole app: static files, no build step
  src/protocol.js     wire format (frames, XTEK image file, paging) — no DOM, unit tested
  src/tag.js          one tag session and the jobs (show, album, calendar, …)
  src/transport/      web.js = Web Bluetooth, native.js = Capacitor BLE plugin
  src/session.js      connect sheet ("press the button"), job runner, advice for errors
  src/v2/             the screens
  vendor/capacitor.js prebuilt plugin bundle, loaded only inside the app
native/entry.js       source of that bundle
android/              Capacitor Android project
test/                 node --test
```

## Web

```sh
npm run serve        # http://localhost:8080
npm test
```

Web Bluetooth needs HTTPS or localhost, and Chrome or Edge (Android, Windows, macOS, Linux,
ChromeOS). Pushing `main` runs the tests and publishes `www/` to GitHub Pages
(`.github/workflows/pages.yml`; set Settings → Pages → Source to "GitHub Actions" once).

## Android

Needs Node 22+, JDK 21 and the Android SDK.

```sh
npm install
npm run android:apk  # android/app/build/outputs/apk/debug/app-debug.apk
```

Pushing a tag such as `v0.1.0` builds the APK and attaches it to a GitHub release
(`.github/workflows/release.yml`).

The app scans for tags itself (so it can list them with battery level and reconnect to a
saved tag without a chooser), opens Find Hub directly, and on a foldable keeps the two panes
on either side of the hinge (`MainActivity` reports the hinge; WebView has no CSS API for it).

## iOS

- **Web page today:** Safari has no Web Bluetooth. The page works in the
  [Bluefy](https://apps.apple.com/app/bluefy-web-ble-browser/id1492822055) browser, which adds it.
- **App later:** the BLE plugin used here supports iOS, so `npm i @capacitor/ios && npx cap add ios`
  on a Mac with Xcode gives the same app. Installing it needs an Apple developer account
  (TestFlight) or a sideloading tool; that part cannot be done from Linux.

## Protocol

Worked out from the official Android app (v1.0.1.91). One GATT service,
`00002760-08c2-11e1-9073-0e8ac72e1001`, with a write characteristic (`…0001`)
and a notify characteristic (`…0002`). No pairing or encryption on this path.

Command frame: `58 54 45 01 <len> <sum> <cmd> <params…>`, where `sum` is the
low byte of the sum of `cmd` and the params. Replies come back as
`58 54 45 04 <len> <sum> <cmd> <status>`; status `ff` means accepted.

Sending an image:

| step | frame |
| --- | --- |
| set clock | `07` + unix seconds (u32 BE) |
| announce | `01` + file length, 0, 0 (u32 BE each) + slot |
| data | pages of ≤1211 bytes: `58 54 45 02 <len16> <sum> <pages> <index> <data>`, written in 244-byte chunks |
| commit | `1b` + mode, action, slot, interval days, now, target time |

Modes: 1 show, 2 album, 3 slideshow, 4 calendar, 5 countdown. Actions: 0 show
only, 1 save and show, 2 save only, 3 delete one, 4 delete all. The timestamps
in `1b` are local wall-clock seconds minus eight hours, unlike `07`.

The file is an `XTEK` container (38-byte header, then pixels) holding 4 bits per
pixel, two pixels per byte, high nibble first. Colour codes: 0 black, 1 white,
2 yellow, 3 red, 5 blue, 6 green. The body may be stored as two run-length
encoded halves when that is smaller.

`src/protocol.js` is free of browser APIs, so it can be reused elsewhere.


Calendar is `0x1B` with mode 4 and layout 1–6 after uploading a background; countdown is mode 5
with template 1–4 and the target time. Albums and slideshows are written slot by slot on one
connection, optionally after `0x1C` (order) and a delete-all (`0x1B` action 5).

## Status

Sending photos and albums works on a real SlideTag from Chrome on Android. The current
screens have been walked through in headless Chromium, but not all of them against hardware
yet: reading the shell design (command `0x1A`, which may make the tag blink or beep), and the
colour and exact position of the countdown number the tag draws, are taken from the official
app and unconfirmed. The Bluetooth log under Your tags → Tools & settings shows every frame.

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md): free to use, change and share for any
noncommercial purpose. Commercial use is not allowed.

Required Notice: Copyright (c) 2026 PhantomOffKanagawa (https://github.com/PhantomOffKanagawa)
