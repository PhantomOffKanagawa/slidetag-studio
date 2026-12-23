export const SLOT = 544;

export async function createStore(binary, snapshot) {
  const {
    instance: { exports: core },
  } = await WebAssembly.instantiate(binary);
  const a = core.workspace(),
    b = a + SLOT,
    data = b + SLOT,
    out = data + SLOT;
  const slots = new Uint8Array(core.memory.buffer, a, SLOT * 2).fill(255);
  if (snapshot?.length === slots.length) slots.set(snapshot);
  const view = new DataView(core.memory.buffer, data, SLOT);
  function read() {
    const active = core.active_slot(a, b);
    if (active < 0) return [];
    const notes = [];
    for (let i = 0; i < 128; i++) {
      const word = core.event_at(active ? b : a, i);
      if (!word) break;
      notes.push([word & 65535, word >>> 16]);
    }
    return notes;
  }
  function save(notes, cut = SLOT) {
    if (notes.length > 128 || !Number.isInteger(cut) || cut < 0 || cut > SLOT) throw Error('Invalid size.');
    notes.forEach((pair, i) => {
      if (pair.length !== 2 || !pair.every((n) => Number.isInteger(n) && n >= 0 && n <= 65535))
        throw Error('Invalid event.');
      pair.forEach((n, j) => view.setUint16(4 * i + 2 * j, n, true));
    });
    const dest = core.stage_score(a, b, data, notes.length * 4, out);
    if (dest < 0) throw Error('Use up to four seconds of audible tones between 200 and 4000 Hz.');
    const target = slots.subarray(dest * SLOT, (dest + 1) * SLOT);
    target.fill(255);
    const record = new Uint8Array(core.memory.buffer, out, SLOT);
    const body = SLOT - 4;
    target.set(record.subarray(0, Math.min(cut, body)));
    if (cut > body && target.subarray(0, body).every((v, i) => v === record[i]))
      target.set(record.subarray(body, cut), body);
    return read();
  }
  return { save, read, snapshot: () => Array.from(slots) };
}
