// Flat in-memory exchange. Never extract paths or recurse into nested archives.
import { crc32 } from '../firmware/dfu.js';
export const maxBytes = 32 * 1024 * 1024;
export function archive(entries) {
  const files = [],
    index = [],
    enc = new TextEncoder();
  let offset = 0,
    size = 0;
  if (!entries.length || entries.length > 500) throw Error('Export 1–500 files at a time.');
  for (const { name, bytes } of entries) {
    const title = enc.encode(name);
    const header = new Uint8Array(30 + title.length),
      h = new DataView(header.buffer);
    h.setUint32(0, 0x04034b50, true);
    h.setUint16(4, 20, true);
    h.setUint16(6, 2048, true);
    h.setUint16(12, 33, true);
    h.setUint32(14, crc32(bytes), true);
    for (const at of [18, 22]) h.setUint32(at, bytes.length, true);
    h.setUint16(26, title.length, true);
    header.set(title, 30);
    const item = new Uint8Array(46 + title.length),
      v = new DataView(item.buffer);
    v.setUint32(0, 0x02014b50, true);
    v.setUint16(4, 20, true);
    item.set(header.subarray(4, 30), 6);
    v.setUint32(42, offset, true);
    item.set(title, 46);
    files.push(header, bytes);
    index.push(item);
    size += item.length;
    offset += header.length + bytes.length;
    if (offset + size + 22 > maxBytes) throw Error('Choose fewer files for a ZIP under 32 MiB.');
  }
  const end = new Uint8Array(22),
    e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, index.length, true);
  e.setUint16(10, index.length, true);
  e.setUint32(12, size, true);
  e.setUint32(16, offset, true);
  return new Blob([...files, ...index, end], { type: 'application/zip' });
}
async function inflate(data, size) {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const dest = new Uint8Array(size);
  let at = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (at + value.length > size) throw Error('ZIP entry larger than declared.');
      dest.set(value, at);
      at += value.length;
    }
    if (at !== size) throw Error('Incomplete ZIP entry.');
    return dest;
  } finally {
    await reader.cancel().catch(() => {});
  }
}
export async function unzip(bytes) {
  if (bytes.length > maxBytes) throw Error('ZIP limit is 32 MiB.');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u = (p) => v.getUint16(p, true),
    w = (p) => v.getUint32(p, true);
  const fail = () => {
    throw Error('Invalid or unsupported ZIP. Use a standard unencrypted ZIP.');
  };
  let end = bytes.length - 22;
  while (end >= 0 && bytes.length - end <= 65557 && w(end) !== 0x06054b50) end--;
  if (end < 0 || w(end) !== 0x06054b50 || u(end + 4) || u(end + 6) || u(end + 10) > 1000) fail();
  const items = [];
  let total = 0,
    p = w(end + 16);
  for (let i = 0; i < u(end + 10); i++) {
    if (p + 46 > end || w(p) !== 0x02014b50) fail();
    const header = p,
      method = u(p + 10),
      packed = w(p + 20),
      size = w(p + 24),
      loc = w(p + 42);
    const path = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + u(p + 28)));
    p += 46 + u(p + 28) + u(p + 30) + u(p + 32);
    if (p > end) fail();
    const name = path.split(/[\\/]/).pop();
    if (!/\.(midi?|json)$/i.test(name) || name.startsWith('.') || path.includes('__MACOSX')) continue;
    total += size;
    if (total > maxBytes || size > 1048576 || items.length >= 500)
      throw Error('Use up to 500 songs, 1 MiB each and 32 MiB total.');
    if (u(header + 8) & 1 || ![0, 8].includes(method) || loc + 30 > end || w(loc) !== 0x04034b50) fail();
    const at = loc + 30 + u(loc + 26) + u(loc + 28);
    if (at + packed > w(end + 16) || (!method && packed !== size)) fail();
    const data = bytes.subarray(at, at + packed);
    const body = method ? await inflate(data, size) : data.slice();
    if (crc32(body) !== w(header + 16)) fail();
    items.push({ name, bytes: body });
  }
  if (!items.length) throw Error('No MIDI or ringtone JSON files found.');
  return items;
}
