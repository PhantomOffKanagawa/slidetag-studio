import { pair } from './pin.js';
export const serviceId = '00002760-08c2-11e1-9073-0e8ac72e1001';
export const writeId = '00002760-08c2-11e1-9073-0e8ac72e0001';
export const notifyId = '00002760-08c2-11e1-9073-0e8ac72e0002';
const domain = new TextEncoder().encode('SlideTag/R30/song/v2');
const empty = new Uint8Array(),
  zero = new Uint8Array(16);
const replies = {
  1: 'Session expired or disconnected',
  2: 'PIN pairing failed. Wait 30 seconds before trying again.',
  3: 'Bad score or sequence',
  4: 'Pairing paused. Wait 30 seconds before trying again.',
  5: 'Device not ready',
  6: 'Cannot save across restarts. Check the active song before retrying.',
};
const concat = (...pieces) => {
  const a = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of pieces) {
    a.set(p, i);
    i += p.length;
  }
  return a;
};
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
export function encodeScore(score) {
  const events = score?.events;
  if (score?.format !== 'tone-v1' || !Array.isArray(events) || events.length < 1 || events.length > 128)
    throw Error('Choose a tone-v1 score with 1–128 events.');
  const data = new Uint8Array(events.length * 4);
  const view = new DataView(data.buffer);
  let notes = 0,
    total = 0;
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    if (
      !Array.isArray(event) ||
      event.length !== 2 ||
      !Number.isInteger(event[0]) ||
      !Number.isInteger(event[1])
    )
      throw Error('Each event needs an integer frequency and duration.');
    const [f, t] = event;
    if ((f === 0 ? i === 0 : f < 200 || f > 4000) || t < 10 || t > 1000) throw Error('Invalid note or rest.');
    total += t;
    if (f) notes++;
    view.setUint16(4 * i, f, true);
    view.setUint16(4 * i + 2, t, true);
  }
  if (notes > 29 || total > 16000) throw Error('Use up to 29 notes and 16 seconds.');
  return data;
}
async function proof(key, op, nonce = zero, body = empty) {
  const msg = concat(domain, [op], nonce, [body.length & 255, body.length >>> 8], body);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, msg)).slice(0, 16);
}
async function identity(data) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data)).slice(0, 16);
}
async function activeMatcher(exchange, key) {
  const challenge = crypto.getRandomValues(new Uint8Array(16));
  const actual = await exchange(8, challenge);
  if (actual.length !== 16) throw Error('Active song response was incomplete.');
  return async (id) => same(await proof(key, 0x88, challenge, id), actual);
}
async function verifyActive(exchange, key, data) {
  const matches = await activeMatcher(exchange, key);
  return matches(await identity(data));
}
async function inspectStorage(exchange, pin, progress, inspectP2 = false, savedId, otherIds = []) {
  const key = await pair(exchange, pin);
  // Compare locally against one reading. Op 94 closes the session.
  let preset, savedMatch, otherMatch;
  if (inspectP2) {
    const matches = await activeMatcher(exchange, key);
    preset = await matches(await identity(empty));
    if (savedId?.length === 16) savedMatch = await matches(savedId);
    else
      for (const id of otherIds) {
        if (id?.length !== 16) continue;
        otherMatch = await matches(id);
        if (otherMatch) break;
      }
  }
  const occupied = [];
  let status = await exchange(92, await proof(key, 92));
  const version = status[0];
  const size = version === 1 ? 8 : version === 2 ? 16 : 0;
  if (!size) throw Error('Unknown storage report format.');
  for (let page = 0; page < 32 && status[1] === 255; page++) {
    if (status.length !== size || status[0] !== version || status[7] !== page)
      throw Error('Unexpected storage probe sequence.');
    const bank = page < 16 ? 5 : 6;
    const prior = status[bank];
    const other = status[11 - bank];
    status = await exchange(93, Uint8Array.of(page));
    if (inspectP2 && (status[1] === 255 || status[1] === 0)) {
      if (status[7] !== page + 1 || status[11 - bank] !== other || ![prior, prior + 1].includes(status[bank]))
        throw Error('Inconsistent storage counters.');
      if (status[bank] === prior) occupied.push(page);
    }
    progress(page + 1, 32);
  }
  if (status.length !== size || status[0] !== version || status[1] > 8)
    throw Error('Incomplete storage report.');
  const expected = await proof(key, 0x80 | 94, zero, status);
  if (!same(await exchange(94, empty), expected)) throw Error('Storage report was not authenticated.');
  const [, code, controller, capacity, slot, a, b, checked] = status;
  const view = new DataView(status.buffer, status.byteOffset, status.byteLength);
  const details =
    version === 2
      ? ' · Start 0x' +
        view.getUint32(8, true).toString(16).toUpperCase() +
        ' · Length ' +
        view.getUint32(12, true) +
        ' bytes · ' +
        checked +
        '/32 pages checked'
      : '';
  if (code)
    throw Error(
      'D' +
        version +
        ' stopped at check ' +
        code +
        ' · ' +
        [
          '',
          'Unexpected controller',
          'Unexpected capacity',
          'Partition unavailable',
          'Unexpected application slot',
          'Image length mismatch',
          'Image identity mismatch',
          'Repeated reads disagree',
          'Slot changed during inspection',
        ][code] +
        details +
        '. No storage changes.',
    );
  if (
    controller !== 1 ||
    ![1, 2].includes(slot) ||
    (capacity && (capacity < 20 || capacity > 26)) ||
    checked !== 32 ||
    a > 16 ||
    b > 16
  )
    throw Error('Invalid storage report.');
  return {
    ...(version === 2 ? { details, start: view.getUint32(8, true), length: view.getUint32(12, true) } : {}),
    slot: slot === 1 ? 'A' : 'B',
    capacityMiB: capacity ? 2 ** (capacity - 20) : null,
    blank: [a, b],
    // Only the final totals are authenticated. Intermediate counts suggest positions.
    ...(inspectP2 ? { preset, occupied, savedMatch, otherMatch } : {}),
  };
}

// Disconnect never retries an operation. A lost commit response is ambiguous.
// A separate, fresh status check can confirm the active input later.
export async function transfer(
  exchange,
  pin,
  score,
  { action = 'set', savedId, otherIds, progress = () => {} } = {},
) {
  if (action === 'inspect-p2') return inspectStorage(exchange, pin, progress, true, savedId, otherIds);
  if (action === 'inspect-storage') return inspectStorage(exchange, pin, progress);
  if (!['set', 'restore', 'check', 'check-preset', 'p2-save', 'p2-clear'].includes(action))
    throw Error('Unknown chime action.');
  let data =
    action === 'p2-clear' || action === 'restore' || action === 'check-preset' ? empty : encodeScore(score);
  if (data.length > 508) throw Error('Use up to 127 events.');
  if (data.length) data = concat([255, 255, 2, Number(Boolean(score.intro))], data);
  const key = await pair(exchange, pin);
  if (action === 'check' || action === 'check-preset')
    return { match: await verifyActive(exchange, key, data) };
  const nonce = await exchange(1, await proof(key, 1));
  if (nonce.length !== 16 || same(nonce, zero)) throw Error('Missing device challenge.');
  for (let pos = 0; pos < data.length; pos += 16) {
    const block = data.subarray(pos, pos + 16),
      seq = pos / 16;
    const reply = await exchange(5, concat([seq], block));
    if (reply.length !== 1 || reply[0] !== seq) throw Error('Chunk acknowledgement differs.');
    progress(pos + block.length, data.length);
  }
  const verification = await exchange(6, await proof(key, 6, nonce, data));
  if (!same(verification, await proof(key, 0x86, nonce, data)))
    throw Error('The tag did not confirm the staged notes.');
  // Explicit save is a different authenticated command. Never fall back to RAM
  // when a receiver cannot confirm persistence.
  const commit = action.startsWith('p2-') ? 96 : 7;
  const approval = await proof(key, commit, nonce, data);
  try {
    const committed = await exchange(commit, approval);
    if (!same(committed, await proof(key, commit | 128, nonce, data))) throw Error('Commit reply differs.');
    if (!(await verifyActive(exchange, key, data))) throw Error('The active score differs.');
  } catch (error) {
    if (commit === 96) throw Error('P2 write unconfirmed. Keep power on. Do not retry or clear.');

    throw new Error('Commit unconfirmed. Check the active song before changing it again.', { cause: error });
  }
  if (commit === 96) return { match: true, id: data.length ? await identity(data) : null };
  return { match: true, events: data.length ? data.length / 4 - 1 : 0, bytes: data.length };
}

const sessions = new WeakSet();
export async function connectSong(device, { timeout = 4500, onClose = () => {} } = {}) {
  if (!device?.gatt || device.gatt.connected || sessions.has(device))
    throw Error('Use a new, dedicated display connection with no photo transfer in progress.');
  sessions.add(device);
  let pending = null,
    tx,
    rx,
    closed = false;
  function close() {
    if (closed) return;
    closed = true;
    pending?.done(Error('Chime connection ended.'));
    rx?.removeEventListener('characteristicvaluechanged', receive);
    device.removeEventListener('gattserverdisconnected', close);
    if (device.gatt.connected) device.gatt.disconnect();
    sessions.delete(device);
    onClose();
  }
  function receive(e) {
    const value = e.target.value;
    if (!pending || !value || value.byteLength < 4 || value.byteLength > 20) return;
    const packet = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if (packet[0] !== 83 || packet[1] !== 82 || packet[2] !== pending.op + 128) return;
    if (packet[3]) pending.done(Error(replies[packet[3]] || 'Device refused this operation.'));
    else pending.done(null, packet.slice(4));
  }
  try {
    device.addEventListener('gattserverdisconnected', close);
    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(serviceId);
    tx = await service.getCharacteristic(writeId);
    rx = await service.getCharacteristic(notifyId);
    if (!tx.properties.writeWithoutResponse || !rx.properties.notify)
      throw Error('Unexpected display service.');
    rx.addEventListener('characteristicvaluechanged', receive);
    await rx.startNotifications();
    if (closed || !device.gatt.connected) {
      rx.removeEventListener('characteristicvaluechanged', receive);
      throw Error('Connection lost before notifications started.');
    }
  } catch (error) {
    close();
    throw error;
  }
  async function exchange(op, payload) {
    if (closed || !device.gatt.connected || pending) throw Error('Chime connection unavailable.');
    const request = concat([83, 82, op], payload);
    if (request.length > 20) throw Error('Oversized command.');
    let timer;
    try {
      const notification = new Promise((resolve, reject) => {
        pending = { op, done: (err, p) => (err ? reject(err) : resolve(p)) };
      });
      const expiry = new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Missing chime response.')), timeout);
      });
      const write = Promise.resolve().then(() => tx.writeValueWithoutResponse(request));
      const [value] = await Promise.race([Promise.all([notification, write]), expiry]);
      return value;
    } catch (error) {
      close();
      throw error;
    } finally {
      clearTimeout(timer);
      pending = null;
    }
  }
  let running = false;
  return {
    close,
    run: async (pin, score, options) => {
      if (running || closed) throw Error('Chime connection busy or closed.');
      running = true;
      try {
        return await transfer(exchange, pin, score, options);
      } catch (error) {
        close();
        throw error;
      } finally {
        running = false;
      }
    },
  };
}
