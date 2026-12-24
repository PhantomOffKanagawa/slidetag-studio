import { p2Hash } from './p2.js';
import { verifyPackage } from './provider.js';
import { provision } from '../ring/pin.js';
import { crc32 } from './dfu.js';
export async function digest(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('');
}
export const stockZip = '0eebac0fc236960f74d940abfe371317cd2dcafb5946da6be21b7e12fd24248e';
const version = '1.0.30';
export function crc16(data) {
  let crc = 0;
  for (const byte of data) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = ((crc << 1) ^ (crc & 32768 ? 0x1021 : 0)) & 65535;
  }
  return crc;
}
// Standard stored ZIP, exactly three entries. Preserve the original manifest.
function archive(image, init, manifest) {
  const chunks = [],
    directory = [];
  const text = (s) => new TextEncoder().encode(s);
  let used = 0;
  function header(size, fields) {
    const view = new DataView(new ArrayBuffer(size));
    for (const [offset, value, short] of fields) {
      if (short) view.setUint16(offset, value, true);
      else view.setUint32(offset, value, true);
    }
    return new Uint8Array(view.buffer);
  }
  for (const [name, data] of [
    ['manifest.json', manifest],
    ['firmware.dat', init],
    ['firmware.bin', image],
  ]) {
    const file = text(name);
    const shared = [
      [4, 20, true],
      [12, 33, true],
      [14, crc32(data)],
      [18, data.length],
      [22, data.length],
      [26, file.length, true],
    ];
    chunks.push(header(30, [[0, 0x04034b50], ...shared]), file, data);
    directory.push(
      header(46, [[0, 0x02014b50], [4, 20, true], ...shared.map(([a, b, c]) => [a + 2, b, c]), [42, used]]),
      file,
    );
    used += 30 + file.length + data.length;
  }
  const size = directory.reduce((n, d) => n + d.length, 0);
  const end = header(22, [
    [0, 0x06054b50],
    [8, 3, true],
    [10, 3, true],
    [12, size],
    [16, used],
  ]);
  return new Blob([...chunks, ...directory, end]).arrayBuffer().then((b) => new Uint8Array(b));
}
export async function personalize(delta, stock, pin) {
  const patchId = await digest(delta);
  if (patchId !== p2Hash) throw Error('Unrecognized PIN firmware patch.');
  if ((await digest(stock)) !== stockZip) throw Error('Choose the original T015D004 1.0.30 update ZIP.');
  const patch = JSON.parse(new TextDecoder().decode(delta));
  const {
    image: base,
    init,
    manifest,
  } = await verifyPackage(stock, { version, enabled: true, hash: stockZip });
  if ((await digest(base)) !== patch.base) throw Error('Unexpected base application.');
  const extra = Uint8Array.from(atob(patch.extension), (c) => c.charCodeAt(0));
  const image = new Uint8Array(base.length + extra.length);
  image.set(base);
  image.set(extra, base.length);
  for (const [i, v] of patch.changes) image[i] = v;
  image.set(base.subarray(0x320, 0x3e4), patch.copies[0]);
  image.set(image.subarray(0x320, 0x3e4), patch.copies[1]);
  const header = new DataView(init.buffer, init.byteOffset, init.length);
  header.setUint32(20, image.length, true);
  header.setUint16(14, crc16(image), true);
  if (
    (await digest(image)) !== patch.target ||
    (await digest(init)) !== patch.init ||
    patch.slot < base.length ||
    patch.slot + 178 > image.length ||
    image.subarray(patch.slot, patch.slot + 178).some(Boolean)
  )
    throw Error('Blank release template differs from SDK reference.');
  const config = await provision(pin);
  image.set(config, patch.slot);
  config.fill(0);
  header.setUint16(14, crc16(image), true);
  const zip = await archive(image, init, manifest);
  const release = {
    version,
    enabled: true,
    custom: true,
    patch: patchId,
    p2: true,
    hash: await digest(zip),
  };
  const verified = await verifyPackage(zip, release);
  if (
    (await digest(verified.image)) !== (await digest(image)) ||
    (await digest(verified.init)) !== (await digest(init))
  )
    throw Error('Final package mismatch.');
  return { release, bundle: { ...verified, zip } };
}
