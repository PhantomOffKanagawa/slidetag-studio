// Turning arbitrary RGBA pixels into the tag's six palette codes.
// Pure functions over typed arrays, so they are testable outside the browser.

import { PALETTE } from './protocol.js';

// How the panel actually renders each ink, as used by the vendor's own preview.
// Dithering against these instead of the ideal primaries compensates for the
// panel's darker, less saturated colours.
export const PANEL_RGB = {
  0: [20, 20, 20],
  1: [225, 225, 225],
  2: [255, 255, 0],
  3: [155, 5, 5],
  5: [0, 0, 220],
  6: [25, 150, 25],
};

export const DITHERS = {
  none: [],
  'floyd-steinberg': [
    [1, 0, 7 / 16],
    [-1, 1, 3 / 16],
    [0, 1, 5 / 16],
    [1, 1, 1 / 16],
  ],
  atkinson: [
    [1, 0, 1 / 8],
    [2, 0, 1 / 8],
    [-1, 1, 1 / 8],
    [0, 1, 1 / 8],
    [1, 1, 1 / 8],
    [0, 2, 1 / 8],
  ],
  stucki: [
    [1, 0, 8 / 42],
    [2, 0, 4 / 42],
    [-2, 1, 2 / 42],
    [-1, 1, 4 / 42],
    [0, 1, 8 / 42],
    [1, 1, 4 / 42],
    [2, 1, 2 / 42],
    [-2, 2, 1 / 42],
    [-1, 2, 2 / 42],
    [0, 2, 4 / 42],
    [1, 2, 2 / 42],
    [2, 2, 1 / 42],
  ],
};

function paletteFor(matchPanel) {
  return PALETTE.map((p) => ({ code: p.code, rgb: matchPanel ? PANEL_RGB[p.code] : p.rgb }));
}

function nearest(palette, r, g, b) {
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const [pr, pg, pb] = palette[i].rgb;
    const dr = r - pr;
    const dg = g - pg;
    const db = b - pb;
    // Weighted towards green/red, where the eye is most sensitive.
    const dist = 0.299 * dr * dr + 0.587 * dg * dg + 0.114 * db * db;
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  return palette[best];
}

/** Brightness (-100..100), contrast (-100..100), saturation (-100..100) on RGBA data, in place. */
export function adjust(rgba, { brightness = 0, contrast = 0, saturation = 0 } = {}) {
  const b = (brightness / 100) * 255;
  const c = (259 * (contrast * 2.55 + 255)) / (255 * (259 - contrast * 2.55));
  const s = 1 + saturation / 100;
  for (let i = 0; i < rgba.length; i += 4) {
    let r = c * (rgba[i] - 128) + 128 + b;
    let g = c * (rgba[i + 1] - 128) + 128 + b;
    let bl = c * (rgba[i + 2] - 128) + 128 + b;
    const grey = 0.299 * r + 0.587 * g + 0.114 * bl;
    r = grey + (r - grey) * s;
    g = grey + (g - grey) * s;
    bl = grey + (bl - grey) * s;
    rgba[i] = Math.max(0, Math.min(255, r));
    rgba[i + 1] = Math.max(0, Math.min(255, g));
    rgba[i + 2] = Math.max(0, Math.min(255, bl));
  }
  return rgba;
}

/**
 * Quantise RGBA pixels to palette codes.
 * Returns one code per pixel (Uint8Array of width * height).
 */
export function quantize(rgba, width, height, { dither = 'floyd-steinberg', matchPanel = false } = {}) {
  const kernel = DITHERS[dither];
  if (!kernel) throw new Error(`unknown dither: ${dither}`);
  const palette = paletteFor(matchPanel);
  const n = width * height;
  const work = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    // Composite onto white: the panel has no transparency.
    const a = rgba[i * 4 + 3] / 255;
    work[i * 3] = rgba[i * 4] * a + 255 * (1 - a);
    work[i * 3 + 1] = rgba[i * 4 + 1] * a + 255 * (1 - a);
    work[i * 3 + 2] = rgba[i * 4 + 2] * a + 255 * (1 - a);
  }
  const codes = new Uint8Array(n);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const r = Math.max(0, Math.min(255, work[i * 3]));
      const g = Math.max(0, Math.min(255, work[i * 3 + 1]));
      const b = Math.max(0, Math.min(255, work[i * 3 + 2]));
      const p = nearest(palette, r, g, b);
      codes[i] = p.code;
      const er = r - p.rgb[0];
      const eg = g - p.rgb[1];
      const eb = b - p.rgb[2];
      for (const [dx, dy, w] of kernel) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= width || ny >= height) continue;
        const j = (ny * width + nx) * 3;
        work[j] += er * w;
        work[j + 1] += eg * w;
        work[j + 2] += eb * w;
      }
    }
  }
  return codes;
}

// ---------- the vendor app's "standard" dither ----------
//
// A port of PicDither9 from the official app's libBLEControl_jni.so, as it is
// called for six-colour tags (HH_PicUtils.PicDitherXT2, type BING_CHE_1).
// Checked pixel-for-pixel against the native library; see test/image.test.mjs.
//
// Each ink has a "match" colour that error diffusion works against, which is
// how the app compensates for the panel's dark red and green and dull yellow.
// Order matters: on a tie the earlier ink wins.
export const VENDOR_INKS = [
  { code: 0, match: [0, 0, 0] }, // black
  { code: 1, match: [255, 255, 255] }, // white
  { code: 3, match: [155, 0, 0] }, // red
  { code: 2, match: [210, 210, 0] }, // yellow
  { code: 6, match: [0, 155, 0] }, // green
  { code: 5, match: [0, 0, 255] }, // blue
];

// [dy, dx, weight]. The weights add up to 15.5/21, so some error is dropped.
const f32 = Math.fround;
const VENDOR_KERNEL = [
  [0, 1, f32(4 / 21)],
  [0, 2, f32(2 / 21)],
  [1, -2, f32(1 / 21)],
  [1, -1, f32(2 / 21)],
  [1, 0, f32(4 / 21)],
  [1, 1, f32(2 / 21)],
  [1, 2, f32(0.5 / 21)],
];

/**
 * Quantise RGBA pixels exactly as the official app's standard dither does.
 * Returns one palette code per pixel. With `dither: false` each pixel simply
 * takes its nearest ink (the app's "colour level" behaviour for this palette).
 */
export function quantizeVendor(rgba, width, height, { dither = true } = {}) {
  const n = width * height;
  // The native code keeps 32-bit floats; Float32Array reproduces its rounding.
  const work = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    // Composite onto white: the panel has no transparency.
    const a = rgba[i * 4 + 3];
    for (let c = 0; c < 3; c++) {
      const v = rgba[i * 4 + c];
      work[i * 3 + c] = a === 255 ? v : Math.round((v * a + 255 * (255 - a)) / 255);
    }
  }
  const codes = new Uint8Array(n);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      // Nearest ink by plain squared distance on the truncated integer colour.
      const r = Math.trunc(work[i]);
      const g = Math.trunc(work[i + 1]);
      const b = Math.trunc(work[i + 2]);
      let best = 0;
      let bestDist = Infinity;
      for (let k = 0; k < VENDOR_INKS.length; k++) {
        const m = VENDOR_INKS[k].match;
        const dist = (r - m[0]) ** 2 + (g - m[1]) ** 2 + (b - m[2]) ** 2;
        if (dist < bestDist) {
          bestDist = dist;
          best = k;
        }
      }
      const ink = VENDOR_INKS[best];
      codes[y * width + x] = ink.code;
      if (!dither) continue;
      for (let c = 0; c < 3; c++) {
        const err = f32(work[i + c] - ink.match[c]);
        for (const [dy, dx, weight] of VENDOR_KERNEL) {
          const ny = y + dy;
          const nx = x + dx;
          if (ny >= height || nx < 0 || nx >= width) continue;
          const j = (ny * width + nx) * 3 + c;
          // Clamped after every single addition, as the native code does.
          const v = f32(f32(weight * err) + work[j]);
          work[j] = v > 255 ? 255 : v < 0 ? 0 : v;
        }
      }
    }
  }
  return codes;
}

/** RGBA preview of palette codes, either as ideal primaries or as the panel renders them. */
export function codesToRgba(codes, { panelColours = true } = {}) {
  const out = new Uint8ClampedArray(codes.length * 4);
  const ideal = Object.fromEntries(PALETTE.map((p) => [p.code, p.rgb]));
  for (let i = 0; i < codes.length; i++) {
    const rgb = (panelColours ? PANEL_RGB : ideal)[codes[i]] ?? [255, 255, 255];
    out[i * 4] = rgb[0];
    out[i * 4 + 1] = rgb[1];
    out[i * 4 + 2] = rgb[2];
    out[i * 4 + 3] = 255;
  }
  return out;
}
