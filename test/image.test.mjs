// The vendor dither port must stay pixel-identical to the official app.
// The fixture is the output of PicDither9 in the app's libBLEControl_jni.so
// (x86_64 build, run natively) for the picture generated below.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { quantizeVendor } from '../www/src/image.js';

const W = 97;
const H = 53;

function picture() {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      rgba[i] = (x * 7 + y * 3) % 256;
      rgba[i + 1] = (x * x + y) % 256;
      rgba[i + 2] = (y * 11) % 256;
      rgba[i + 3] = 255;
    }
  }
  return rgba;
}

test('vendor dither matches the official app pixel for pixel', () => {
  const expected = readFileSync(new URL('./fixtures/vendor-dither-97x53.codes', import.meta.url));
  const codes = quantizeVendor(picture(), W, H);
  let different = 0;
  for (let i = 0; i < codes.length; i++) if (codes[i] !== expected[i]) different++;
  assert.equal(codes.length, expected.length);
  assert.equal(different, 0);
});

test('vendor dither keeps pure inks and uses only the six codes', () => {
  const px = new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 0, 255, 255, 0, 0, 255, 0, 0, 255, 255, 0, 255, 0, 255]);
  assert.deepEqual([...quantizeVendor(px, 6, 1, { dither: false })], [0, 1, 2, 3, 5, 6]);
  const codes = quantizeVendor(picture(), W, H);
  assert.ok(codes.every((c) => [0, 1, 2, 3, 5, 6].includes(c)));
});

test('vendor dither treats transparent pixels as white', () => {
  assert.deepEqual([...quantizeVendor(new Uint8Array([0, 0, 0, 0]), 1, 1)], [1]);
});
