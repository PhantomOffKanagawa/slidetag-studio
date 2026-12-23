// Emulation only. These private messages have no retail Bluetooth service.
import { crc32 } from '../firmware/dfu.js';
const le16 = (x) => [x & 255, x >>> 8];
export function transfer(notes, request, interrupt = false) {
  if (!notes.length || notes.length > 128) throw Error('Invalid event count.');
  const bytes = Uint8Array.from(
    notes.flatMap((pair) => {
      if (pair.length !== 2 || !pair.every((n) => Number.isInteger(n) && n >= 0 && n <= 65535))
        throw Error('Invalid event.');
      return pair.flatMap(le16);
    }),
  );
  const crc = crc32(bytes);
  request(1, ...le16(bytes.length), ...le16(crc & 65535), ...le16(crc >>> 16));
  for (let i = 0; i < bytes.length; i += 16) request(2, ...le16(i), ...bytes.subarray(i, i + 16));
  for (let i = 0; i < bytes.length; i += 16) {
    const n = Math.min(16, bytes.length - i);
    const actual = request(3, ...le16(i), n);
    if (actual.length !== n || actual.some((x, j) => x !== bytes[i + j])) throw Error('Sound readback failed.');
  }
  if (!interrupt) request(4);
}

export async function createPrototype(binary, snapshot) {
  const {
    instance: { exports: fw },
  } = await WebAssembly.instantiate(binary);
  const memory = new Uint8Array(fw.memory.buffer);
  const slots = memory.subarray(fw.slots_ptr(), fw.slots_ptr() + 1088);
  if (snapshot?.length === slots.length) slots.set(snapshot);
  fw.boot();
  function request(op, ...args) {
    if (args.length > 19) throw Error('Frame too large.');
    memory.set([op, ...args], fw.request_ptr());
    const n = fw.exchange(args.length + 1);
    const response = memory.slice(fw.response_ptr(), fw.response_ptr() + n);
    if (n < 2 || n > 20 || response[0] !== op || response[1] !== 0)
      throw Error('Sound command ' + op + ' failed (' + response[1] + ').');
    return response.slice(2);
  }
  function read() {
    if (request(8)[0] === 255) return [];
    return playback(6);
  }
  function playback(...command) {
    request(...command);
    const notes = [];
    while (fw.remaining()) {
      const ms = fw.remaining();
      if (notes.length >= 128) throw Error('Playback overrun.');
      notes.push([fw.frequency(), ms]);
      fw.advance(ms);
    }
    return notes;
  }
  function save(notes, interrupt = false) {
    try {
      transfer(notes, request, interrupt);
    } finally {
      fw.boot();
    }
    const result = read();
    if (!interrupt && JSON.stringify(result) !== JSON.stringify(notes))
      throw Error('Playback verification failed.');
    return result;
  }
  return { save, read, ring: (source) => playback(9, source), snapshot: () => Array.from(slots) };
}
