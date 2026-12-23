// Exercise only the compiled service and simulated transport context.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { crc32 } from '../../www/src/firmware/dfu.js';

const { instance: { exports: fw } } = await WebAssembly.instantiate(await readFile(process.argv[2]));
const ram = new Uint8Array(fw.memory.buffer);
const owner = [41, 1, 1];
const other = [42, 1, 1];
const greeting = [83, 84, 82, 49];
const slots = () => ram.slice(fw.slots_ptr(), fw.slots_ptr() + 1088);
const le = n => [n & 255, (n >>> 8) & 255];

function read(link = owner) {
  const n = fw.sound_read(...link);
  assert.ok(n >= 0 && n <= 20);
  return [...ram.slice(fw.sound_response_ptr(), fw.sound_response_ptr() + n)];
}

function write(packet, link = owner) {
  ram.set(packet.slice(0, 20), fw.sound_request_ptr());
  return fw.sound_write(...link, packet.length);
}

let seq;
function connect() {
  assert.deepEqual(read(), greeting);
  seq = 1;
}

function request(op, data = [], status = 0, payload = []) {
  assert.equal(write([seq, op, ...data]), 0);
  assert.deepEqual(read(), [seq, op, status, ...payload]);
  seq++;
}

function begin(data, crc = crc32(data)) {
  request(1, [...le(data.length), ...le(crc), ...le(crc >>> 16)]);
}

function stage(data, crc) {
  begin(data, crc);
  for (let i = 0; i < data.length; i += 16) request(2, [...le(i), ...data.slice(i, i + 16)]);
  for (let i = 0; i < data.length; i += 16) {
    const chunk = data.slice(i, i + 16);
    request(3, [...le(i), chunk.length], 0, chunk);
  }
}

fw.boot();
const blank = slots();
const note = [...le(880), ...le(125)];
for (const ctx of [[0, 1, 1], [41, 0, 1], [41, 1, 0], [41, 1, 2], [41, 2, 1]]) {
  assert.deepEqual(read(ctx), []);
  assert.notEqual(write([1, 5], ctx), 0);
}
assert.notEqual(write([1, 5]), 0);
connect();
for (const frame of [[], [1], Array(21).fill(0)]) assert.notEqual(write(frame), 0);
for (const op of [0, 6, 7, 8, 9, 255]) request(op, [1], 1);
assert.equal(fw.frequency(), 0);
request(1, [4], 1);
request(1, [1, 2, 0, 0, 0, 0], 3);
begin(note);
assert.deepEqual(read(other), []);
assert.notEqual(write([seq, 5], other), 0);
fw.sound_disconnect(other[0]);
assert.equal(write([seq - 1, 5]), 0);
assert.deepEqual(read(), [seq - 1, 5, 2]);
request(2, [1, 0, ...note], 2);
request(2, [0, 0, ...note, 0], 3);
request(2, [0, 0, ...note]);
request(4, [], 2);
request(3, [0, 0, 17], 3);
assert.equal(write([seq, 3, 0, 0, 4]), 0);
assert.notEqual(write([seq + 1, 4]), 0);
assert.deepEqual(read(), [seq, 3, 0, ...note]);
assert.deepEqual(read(), [seq++, 3, 0, ...note]);
assert.notEqual(write([seq, 4], [41, 1, 0]), 0); // revoked before commit
assert.deepEqual(slots(), blank);
connect();
request(4, [], 2);
stage(note);
assert.deepEqual(read([41, 0, 1]), []); // encryption lost
connect();
request(4, [], 2);
stage(note);
fw.sound_disconnect(owner[0]);
assert.deepEqual([...ram.slice(fw.sound_response_ptr(), fw.sound_response_ptr()+20)], Array(20).fill(0));
assert.deepEqual(slots(), blank);
connect();
request(4, [], 2);
request(5);
assert.notEqual(write([seq, 1]), 0);
fw.sound_disconnect(owner[0]);
connect();
const maximum = Array.from({length: 128}, (_, i) => i % 4 ? [0, 0, 125, 0] : note).flat();
stage(maximum);
request(4);
assert.equal(seq, 67);
assert.notDeepEqual(slots(), blank);
assert.notEqual(write([seq, 4]), 0);
const previous = slots();
for (const [bytes, crc, status] of [
  [note, 0, 4],
  [[0, 0, 125, 0, ...note], undefined, 5],
  [Array(33).fill(note).flat(), undefined, 5],
  [[...le(199), ...le(100)], undefined, 5],
  [Array(17).fill([...le(440), ...le(1000)]).flat(), undefined, 5],
]) {
  fw.sound_disconnect(owner[0]);
  connect();
  stage(bytes, crc);
  request(4, [], status);
  assert.deepEqual(slots(), previous);
}
console.log('STR1 WASM access control, sequence, interruption, readback, CRC and score checks passed.');
