import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTION, MODE, buildPages, buildXtek, chunk, clearCacheCommand, command, encodeImage,
  firmwareTimestamp, imageConfirmCommand, packSixColor, pagePacket, parseResponse, rleRange,
  switchModeCommand, timeSyncCommand,
} from '../www/src/protocol.js';
import { quantize } from '../www/src/image.js';

const hex = (b) => Buffer.from(b).toString('hex');

test('command framing matches the vendor literal for command 5', () => {
  // The vendor code hard-codes this exact frame ("58544501070505").
  assert.equal(hex(command(5)), '58544501070505');
});

test('time sync carries big-endian unix seconds', () => {
  // 1700000000 = 0x6553F100; checksum = 07+65+53+f1+00 = 0x1b0 -> b0
  assert.equal(hex(timeSyncCommand(1700000000)), '5854450' + '10bb0076553f100');
});

test('clear cache: total length, two zero words, slot', () => {
  const f = clearCacheCommand(3, 28838);
  assert.equal(f.length, 20);
  assert.equal(hex(f.subarray(6)), '01' + '000070a6' + '00000000' + '00000000' + '03');
  assert.equal(f[5], (0x01 + 0x70 + 0xa6 + 0x03) & 255);
});

test('image confirm layout', () => {
  const f = imageConfirmCommand({ mode: MODE.ALBUM, action: ACTION.SAVE_AND_DISPLAY, imageIndex: 7, now: 0x01020304 });
  assert.equal(hex(f.subarray(6)), '1b' + '02010700' + '01020304' + '00000000');
  assert.equal(f[4], 19);
});

test('switch mode', () => {
  assert.equal(hex(switchModeCommand(true)), '585445010' + '81d1c01');
});

test('firmware timestamp is local wall clock minus 8h', () => {
  assert.equal(firmwareTimestamp(1700000000, 8 * 3600), 1700000000);
  assert.equal(firmwareTimestamp(1700000000, -6 * 3600), 1700000000 - 14 * 3600);
});

test('six-colour packing: high nibble first, rows padded to 4 px', () => {
  assert.equal(hex(packSixColor([1, 2, 3, 5, 6, 0, 1, 1, 1, 1], 5, 2)), '12356000' + '01111000');
  assert.equal(packSixColor(new Uint8Array(240 * 240), 240, 240).length, 28800);
});

test('rle splits runs longer than 255', () => {
  assert.deepEqual(rleRange(new Uint8Array(300).fill(9), 0, 300), [255, 9, 45, 9]);
  assert.deepEqual(rleRange(Uint8Array.from([1, 1, 2]), 0, 3), [2, 1, 1, 2]);
});

test('XTEK container: header fields and checksum', () => {
  const body = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
  const f = buildXtek(body, 4, 4, { compress: true }); // RLE would be larger -> stays raw
  assert.equal(f.length, 38 + 8);
  assert.equal(hex(f.subarray(0, 4)), '5854454b');
  const v = new DataView(f.buffer);
  assert.equal(v.getUint32(8), f.length);
  assert.equal(f[12], 1);
  assert.equal(v.getUint32(13), 17);
  assert.equal(v.getUint32(25), 4);
  assert.equal(v.getUint32(29), 4);
  assert.equal(f[33], 0);
  assert.equal(v.getUint32(34), 8);
  let sum = 0;
  for (let i = 12; i < f.length; i++) sum += f[i];
  assert.equal(v.getUint32(4), sum);
});

test('XTEK compresses flat images as two RLE halves', () => {
  const f = encodeImage(new Uint8Array(240 * 240).fill(1));
  assert.equal(f[33], 1);
  // each 14400-byte half of 0x11: 56 full runs + one of 120
  const half = [...Array(56).fill([255, 0x11]).flat(), 120, 0x11];
  assert.deepEqual([...f.subarray(38)], [...half, ...half]);
});

test('pages: 1211-byte payloads with count, index and checksum', () => {
  const file = encodeImage(new Uint8Array(240 * 240).map((_, i) => [0, 1, 2, 3, 5, 6][i % 6]), 240, 240, { compress: false });
  assert.equal(file.length, 28838);
  const pages = buildPages(file);
  assert.equal(pages.length, 24);
  assert.equal(pages[0].length, 1220);
  assert.equal(pages[23].length, 28838 - 23 * 1211 + 9);
  const p = pages[5];
  assert.equal(hex(p.subarray(0, 4)), '58544502');
  assert.equal((p[4] << 8) | p[5], p.length);
  assert.equal(p[7], 24);
  assert.equal(p[8], 5);
  let sum = 0;
  for (let i = 7; i < p.length; i++) sum += p[i];
  assert.equal(p[6], sum & 255);
  assert.deepEqual(chunk(p).map((c) => c.length), [244, 244, 244, 244, 244]);
  assert.equal(hex(pagePacket(Uint8Array.from([1]), 0, 1)), '58544502000a02010001');
});

test('responses', () => {
  const ok = Uint8Array.from([0x58, 0x54, 0x45, 0x04, 8, (0x1b + 0xff) & 255, 0x1b, 0xff]);
  assert.deepEqual(parseResponse(ok), { cmd: 0x1b, ok: true, status: 0xff });
  const bad = Uint8Array.from([0x58, 0x54, 0x45, 0x04, 8, (0x01 + 0x68) & 255, 0x01, 0x68]);
  assert.equal(parseResponse(bad).ok, false);
  assert.equal(parseResponse(Uint8Array.from([0x58, 0x54, 0x45, 0x04, 8, 0, 0x1b, 0xff])), null); // bad checksum
  assert.equal(parseResponse(Uint8Array.from([1, 2, 3])), null);
});

test('quantize maps pure colours to their codes without dithering noise', () => {
  const px = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 0, 255, 255, 0, 0, 255, 0, 0, 255, 255, 0, 255, 0, 255]);
  assert.deepEqual([...quantize(px, 6, 1, { dither: 'floyd-steinberg' })], [0, 1, 2, 3, 5, 6]);
  // transparent pixels become white
  assert.deepEqual([...quantize(new Uint8ClampedArray(4), 1, 1)], [1]);
});

test('macFromName reads the MAC out of the advertised name', async () => {
  const { macFromName } = await import('../www/src/protocol.js');
  assert.equal(macFromName('a1b2c3d4e5f60012'), 'A1:B2:C3:D4:E5:F6');
  assert.equal(macFromName('A1B2C3D4E5F612'), 'A1:B2:C3:D4:E5:F6');
  assert.equal(macFromName('Pixel Buds'), null);
  assert.equal(macFromName(undefined), null);
});

test('parseAdvert decodes battery, firmware and MAC', async () => {
  const { parseAdvert } = await import('../www/src/protocol.js');
  const bytes = Uint8Array.from([0x58, 0x54, 0xfd, 0x02, 0x12, 0x03, 0x00, 0x12, 87, 0x31, 0xa1, 0xb2, 0xc3, 0xd4, 0xe5, 0xf6]);
  assert.deepEqual(parseAdvert(bytes), {
    hardware: 2, firmware: '1.2.3', deviceNumber: 0x12, battery: 87, mac: 'A1:B2:C3:D4:E5:F6',
  });
  assert.equal(parseAdvert(Uint8Array.from([0x4c, 0x00, 0xfd, 0, 0, 0, 0, 0, 0, 0])), null);
  assert.equal(parseAdvert(Uint8Array.from([0x58, 0x54, 0x01, 0, 0, 0, 0, 0, 0, 0])), null);
  // A battery byte above 100 is not a percentage.
  assert.equal(parseAdvert(Uint8Array.from([0x58, 0x52, 0xfe, 0, 0, 0, 0, 0, 200, 0])).battery, null);
});

test('find-device command matches the official app and its reply yields the model ID', async () => {
  const { findDeviceCommand, parseResponse: parse, toHex: hex } = await import('../www/src/protocol.js');
  assert.equal(hex(findDeviceCommand()).replace(/ /g, ''), '58544501091c1a0101');
  const reply = [0x58, 0x54, 0x45, 0x04, 12, 0, 0x1a, 0xff, 0xee, 0x90, 0xf8, 1];
  reply[5] = reply.slice(6).reduce((a, b) => a + b, 0) & 255;
  assert.deepEqual(parse(Uint8Array.from(reply)), { cmd: 0x1a, ok: true, status: 0xff, modelId: 'EE90F8', findState: 1 });
  // A plain acknowledgement carries no model ID.
  const ack = [0x58, 0x54, 0x45, 0x04, 8, 0, 0x1a, 0xff];
  ack[5] = (0x1a + 0xff) & 255;
  assert.equal(parse(Uint8Array.from(ack)).modelId, undefined);
});
