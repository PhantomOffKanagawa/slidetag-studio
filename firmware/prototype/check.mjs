import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const { instance: { exports: fw } } = await WebAssembly.instantiate(await readFile(process.argv[2]));
const ram = new Uint8Array(fw.memory.buffer);
function frame(op, payload = [], status = 0) {
  ram.set([op, ...payload], fw.request_ptr());
  const size = fw.exchange(payload.length + 1);
  const out = ram.slice(fw.response_ptr(), fw.response_ptr() + size);
  assert.deepEqual([...out.slice(0,2)], [op, status]);
  return [...out.slice(2)];
}
fw.boot();
assert.equal(frame(8)[0], 255);
frame(6);
assert.equal(fw.frequency(), 660);
fw.advance(100);
assert.equal(fw.frequency(), 0);
const score = [0xb8,1,125,0];
frame(1, [4,0, 0xe5,0xd4,0xd1,0x62]);
frame(2, [0,0,...score]);
frame(4, [], 2);
assert.deepEqual(frame(3,[0,0,4]), score);
frame(4);
fw.boot();
assert.equal(frame(8)[0], 0);
frame(6);
assert.equal(fw.frequency(), 440);
fw.advance(124);
assert.equal(fw.remaining(), 1);
fw.advance(1);
assert.equal(fw.frequency(), 0);
ram[fw.slots_ptr()+540] ^= 1;
fw.boot();
assert.equal(frame(8)[0], 255);
console.log('WASM mailbox, persistence and fallback checks passed.');
