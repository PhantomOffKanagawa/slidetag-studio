// SlideTag ("XTE") BLE protocol — pure functions, no DOM / Bluetooth access.
// Everything here runs unchanged in the browser and in Node (see test/).

export const SERVICE_UUID = '00002760-08c2-11e1-9073-0e8ac72e1001';
export const WRITE_UUID = '00002760-08c2-11e1-9073-0e8ac72e0001';
export const NOTIFY_UUID = '00002760-08c2-11e1-9073-0e8ac72e0002';

// Advertising manufacturer data starts with ASCII "XT" or "XR"; read as a
// little-endian Bluetooth company identifier that is 0x5458 / 0x5258.
export const COMPANY_IDS = [0x5458, 0x5258];

export const PANEL_WIDTH = 240;
export const PANEL_HEIGHT = 240;

export const PAGE_PAYLOAD = 1211; // image bytes per page
export const PAGE_HEADER = 9;
export const CHUNK_SIZE = 244; // bytes per GATT write

export const CMD = {
  CLEAR_CACHE: 0x01,
  DOWNLOAD_STATE: 0x02,
  TIME_SYNC: 0x07,
  // "Find device" blink/beep. Its reply also carries the tag's Find-network
  // model ID, which is how the official app knows which shell design it is.
  FIND_DEVICE: 0x1a,
  IMAGE_CONFIRM: 0x1b,
  SWITCH_MODE: 0x1c,
};

export const MODE = { APP_DISPLAY: 1, ALBUM: 2, SLIDESHOW: 3, CALENDAR: 4, COUNTDOWN: 5 };

export const ACTION = {
  DISPLAY_ONLY: 0,
  SAVE_AND_DISPLAY: 1,
  SAVE_ONLY: 2,
  DELETE_ONE: 3,
  DELETE_ALL: 4,
  DELETE_ALL_NO_DISPLAY: 5,
};

// Panel colour codes (Spectra 6). Code 4 is unused by this panel.
export const PALETTE = [
  { code: 0, name: 'black', rgb: [0, 0, 0] },
  { code: 1, name: 'white', rgb: [255, 255, 255] },
  { code: 2, name: 'yellow', rgb: [255, 255, 0] },
  { code: 3, name: 'red', rgb: [255, 0, 0] },
  { code: 5, name: 'blue', rgb: [0, 0, 255] },
  { code: 6, name: 'green', rgb: [0, 255, 0] },
];

export function u32be(value) {
  const v = Number(value);
  if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) throw new RangeError(`not a uint32: ${value}`);
  return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
}

/** Command frame: 'X' 'T' 'E' 01 <len> <sum(cmd+params)> <cmd> <params...> */
export function command(cmd, params = []) {
  if (params.length > 248) throw new RangeError('too many command parameters');
  const out = new Uint8Array(7 + params.length);
  out[0] = 0x58;
  out[1] = 0x54;
  out[2] = 0x45;
  out[3] = 0x01;
  out[4] = out.length;
  out[6] = cmd & 255;
  out.set(params.map((p) => p & 255), 7);
  let sum = 0;
  for (let i = 6; i < out.length; i++) sum += out[i];
  out[5] = sum & 255;
  return out;
}

/** Announces an incoming image of `totalLength` bytes for slot `imageIndex`. */
export function clearCacheCommand(imageIndex, totalLength, segmentOffset = 0, segmentLength = 0) {
  return command(CMD.CLEAR_CACHE, [
    ...u32be(totalLength),
    ...u32be(segmentOffset),
    ...u32be(segmentLength),
    imageIndex & 255,
  ]);
}

/** Clock set. Takes plain Unix seconds (unlike the image-confirm timestamps). */
export function timeSyncCommand(unixSeconds) {
  return command(CMD.TIME_SYNC, u32be(unixSeconds));
}

export function imageConfirmCommand({ mode, action, imageIndex = 0, intervalDays = 0, now, target = 0 }) {
  return command(CMD.IMAGE_CONFIRM, [
    mode & 255,
    action & 255,
    imageIndex & 255,
    intervalDays & 255,
    ...u32be(now),
    ...u32be(target),
  ]);
}

/**
 * Ask the tag to identify itself, exactly as the official app does when a tag
 * is added (wire: 58 54 45 01 09 1C 1A 01 01). The tag may blink or beep once.
 */
export function findDeviceCommand() {
  return command(CMD.FIND_DEVICE, [1, 1]);
}

export function switchModeCommand(random) {
  return command(CMD.SWITCH_MODE, [random ? 1 : 0]);
}

/**
 * The tag's clock counts local wall-clock seconds from an epoch 8 hours after
 * the Unix epoch, so image-confirm timestamps are shifted by the local UTC
 * offset minus 8 h. `utcOffsetSeconds` is positive east of Greenwich.
 */
export function firmwareTimestamp(unixSeconds, utcOffsetSeconds) {
  const t = unixSeconds + utcOffsetSeconds - 28800;
  if (t <= 0 || t > 0xffffffff) throw new RangeError('firmware timestamp out of range');
  return t;
}

/** Pack palette codes (one per pixel) into 4 bits per pixel, rows padded to a multiple of 4 px. */
export function packSixColor(codes, width, height) {
  if (codes.length < width * height) throw new RangeError('not enough pixels');
  const stride = Math.ceil(width / 4) * 4;
  const out = new Uint8Array(Math.ceil((stride * height) / 2));
  let o = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < stride; x += 2) {
      const hi = x < width ? codes[y * width + x] & 15 : 0;
      const lo = x + 1 < width ? codes[y * width + x + 1] & 15 : 0;
      out[o++] = (hi << 4) | lo;
    }
  }
  return out;
}

/** Run-length encode bytes[start, end) as (count, value) pairs, count <= 255. */
export function rleRange(bytes, start, end) {
  const out = [];
  let i = start;
  while (i < end) {
    const value = bytes[i];
    let j = i + 1;
    while (j < end && bytes[j] === value) j++;
    let run = j - i;
    while (run > 255) {
      out.push(255, value);
      run -= 255;
    }
    if (run > 0) out.push(run, value);
    i = j;
  }
  return out;
}

/**
 * Wrap packed pixels in the "XTEK" single-image container.
 * With `compress`, the two halves of the body are RLE-encoded separately and
 * used only when that is not larger than the raw body.
 */
export function buildXtek(packed, width, height, { compress = true } = {}) {
  let body = packed;
  let compressFlag = 0;
  if (compress) {
    const half = Math.floor(packed.length / 2);
    const a = rleRange(packed, 0, half);
    const b = rleRange(packed, half, packed.length);
    if (a.length + b.length <= packed.length) {
      body = Uint8Array.from([...a, ...b]);
      compressFlag = 1;
    }
  }
  const HEADER = 17;
  const IMAGE_HEADER = 21;
  const out = new Uint8Array(HEADER + IMAGE_HEADER + body.length);
  const view = new DataView(out.buffer);
  out.set([0x58, 0x54, 0x45, 0x4b], 0); // "XTEK"
  view.setUint32(8, out.length); // total size
  out[12] = 1; // image count
  view.setUint32(13, HEADER); // offset of first image header
  // image header: 8 reserved bytes, width, height, compress flag, body length
  view.setUint32(HEADER + 8, width);
  view.setUint32(HEADER + 12, height);
  out[HEADER + 16] = compressFlag;
  view.setUint32(HEADER + 17, body.length);
  out.set(body, HEADER + IMAGE_HEADER);
  let sum = 0;
  for (let i = 12; i < out.length; i++) sum += out[i];
  view.setUint32(4, sum >>> 0);
  return out;
}

/** Full image file for the tag from one palette code per pixel. */
export function encodeImage(codes, width = PANEL_WIDTH, height = PANEL_HEIGHT, options) {
  return buildXtek(packSixColor(codes, width, height), width, height, options);
}

/** Page frame: 'X' 'T' 'E' 02 <len16> <sum(bytes 7..)> <pageCount> <pageIndex> <data> */
export function pagePacket(data, pageIndex, pageCount) {
  const len = data.length + PAGE_HEADER;
  const out = new Uint8Array(len);
  out[0] = 0x58;
  out[1] = 0x54;
  out[2] = 0x45;
  out[3] = 0x02;
  out[4] = (len >>> 8) & 255;
  out[5] = len & 255;
  out[7] = pageCount & 255;
  out[8] = pageIndex & 255;
  out.set(data, PAGE_HEADER);
  let sum = 0;
  for (let i = 7; i < len; i++) sum += out[i];
  out[6] = sum & 255;
  return out;
}

export function buildPages(file) {
  const pageCount = Math.ceil(file.length / PAGE_PAYLOAD);
  if (pageCount > 255) throw new RangeError('image too large for a single transfer');
  const pages = [];
  for (let i = 0; i < pageCount; i++) {
    pages.push(pagePacket(file.subarray(i * PAGE_PAYLOAD, (i + 1) * PAGE_PAYLOAD), i, pageCount));
  }
  return pages;
}

export function chunk(bytes, size = CHUNK_SIZE) {
  const out = [];
  for (let i = 0; i < bytes.length; i += size) out.push(bytes.subarray(i, i + size));
  return out;
}

/**
 * Parse a notification. Returns null for anything that is not a well-formed
 * "XTE" response, otherwise { cmd, ok, status, receivedPages }.
 * `receivedPages` (array of 0/1 per page) is present when the tag reports
 * which pages arrived; a 0 entry means that page must be resent.
 */
export function parseResponse(bytes) {
  if (!bytes || bytes.length < 8) return null;
  if (bytes[0] !== 0x58 || bytes[1] !== 0x54 || bytes[2] !== 0x45) return null;
  const declared = bytes[4];
  const len = declared <= bytes.length && declared >= 8 ? declared : bytes.length;
  let sum = 0;
  for (let i = 6; i < len; i++) sum += bytes[i];
  if ((sum & 255) !== bytes[5]) return null;
  const cmd = bytes[6];
  const status = bytes[7];
  const bits = (from) => {
    const out = [];
    for (let i = from; i < len; i++) for (let b = 7; b >= 0; b--) out.push((bytes[i] >> b) & 1);
    return out;
  };
  // 58 54 45 04 len sum 1A FF m0 m1 m2 state — same layout the official app parses.
  if (cmd === CMD.FIND_DEVICE && status === 0xff && len >= 12 && bytes[11] <= 2) {
    const modelId = [bytes[8], bytes[9], bytes[10]].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    return { cmd, ok: true, status, modelId, findState: bytes[11] };
  }
  if (cmd === CMD.DOWNLOAD_STATE) return { cmd, ok: true, status, receivedPages: bits(7) };
  if ((cmd === 0x04 || cmd === 0x05) && status === 0x68) {
    return { cmd, ok: false, status, receivedPages: bits(8) };
  }
  return { cmd, ok: status === 0xff, status };
}

export function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');
}

// ---------- identity & advertising ----------

/** Tags put their MAC in the advertised name: 12 hex chars, then 2 or 4 of device number. */
export function macFromName(name) {
  const match = /^([0-9a-f]{12})([0-9a-f]{2}|[0-9a-f]{4})$/i.exec(name ?? '');
  return match ? match[1].toUpperCase().match(/../g).join(':') : null;
}

/**
 * Decode manufacturer data from an advertisement. `bytes` includes the two
 * company-ID bytes ('X' then 'T' or 'R'). Returns null for anything that is not a tag.
 */
export function parseAdvert(bytes) {
  if (!bytes || bytes.length < 10 || bytes[0] !== 0x58) return null;
  if (bytes[1] !== 0x54 && bytes[1] !== 0x52) return null;
  if (![0xfc, 0xfd, 0xfe, 0x04].includes(bytes[2])) return null;
  const battery = bytes[8] <= 100 ? bytes[8] : null;
  const mac =
    bytes.length >= 16
      ? [...bytes.slice(-6)].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(':')
      : null;
  return {
    hardware: bytes[3],
    firmware: `${bytes[4] >> 4}.${bytes[4] & 0x0f}.${bytes[5]}`,
    deviceNumber: (bytes[6] << 8) | bytes[7],
    battery,
    mac,
  };
}
