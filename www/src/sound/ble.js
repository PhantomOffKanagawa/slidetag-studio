// STR1 is an experimental owner-authorized service. Do not fall back to
// another service, a device name, a generic writable characteristic or DFU.
import { crc32 } from '../firmware/dfu.js';

export const SOUND_SERVICE = '2c0b97f0-a163-47f7-9ede-50189dc37d63';
export const SOUND_CHARACTERISTIC = '2c0b97f1-a163-47f7-9ede-50189dc37d63';
const BEGIN = 1,
  WRITE = 2,
  READ = 3,
  COMMIT = 4;
const le16 = (x) => [x & 255, (x >>> 8) & 255];
let busy = false;

function encode(notes) {
  if (!Array.isArray(notes) || !notes.length || notes.length > 128)
    throw Error('A sound must contain 1–128 events.');
  const bytes = new Uint8Array(notes.length * 4);
  let offset = 0,
    duration = 0,
    audible = 0;
  for (const event of notes) {
    if (!Array.isArray(event) || event.length !== 2) throw Error('Expected a frequency and duration.');
    const [hz, ms] = event;
    if (!Number.isInteger(hz) || (hz !== 0 && (hz < 200 || hz > 4000)))
      throw Error('Use 200–4000 Hz or zero for silence.');
    if (!Number.isInteger(ms) || ms < 10 || ms > 1000) throw Error('Use 10–1000 ms per event.');
    duration += ms;
    if (duration > 16000) throw Error('Sound exceeds 16 seconds.');
    if (!offset && !hz) throw Error('A device sound must begin with an audible note.');
    if (hz && ++audible > 32) throw Error('A device sound can have at most 32 audible notes.');
    bytes.set([...le16(hz), ...le16(ms)], offset);
    offset += 4;
  }
  return bytes;
}

export function validateSound(notes) {
  encode(notes);
}

function responseBytes(value) {
  if (!(value instanceof DataView)) throw Error('Missing sound service response.');
  return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
}

// Call from a user gesture. The peripheral must enforce ownership on every
// operation. STR1 identifies the protocol only. One score uses at most 66 turns.
export async function uploadSound(notes, bluetooth = globalThis.navigator?.bluetooth) {
  if (busy) throw Error('A sound upload is already in progress.');
  const bytes = encode(notes); // Snapshot before the chooser opens.
  if (!bluetooth?.requestDevice) throw Error('Web Bluetooth is unavailable.');
  busy = true;
  let device,
    pending,
    closed = false,
    committing = false;
  function disconnected() {
    closed = true;
    pending?.(Error('Sound device disconnected.'));
  }
  async function step(operation) {
    if (closed) throw Error('Sound connection closed.');
    let timer;
    const failure = new Promise((_, reject) => {
      pending = reject;
      timer = setTimeout(() => reject(Error('Sound device timed out.')), 15000);
    });
    try {
      const result = await Promise.race([operation(), failure]);
      if (closed || !device.gatt.connected) throw Error('Sound device disconnected.');
      return result;
    } finally {
      clearTimeout(timer);
      pending = undefined;
    }
  }
  try {
    device = await bluetooth.requestDevice({ filters: [{ services: [SOUND_SERVICE] }] });
    if (!device?.gatt || device.gatt.connected) {
      device = undefined;
      throw Error('A fresh Bluetooth connection is required.');
    }
    device.addEventListener('gattserverdisconnected', disconnected);
    const server = await step(() => device.gatt.connect());
    const service = await step(() => server.getPrimaryService(SOUND_SERVICE));
    if (service.uuid !== SOUND_SERVICE) throw Error('Unexpected sound service.');
    const channel = await step(() => service.getCharacteristic(SOUND_CHARACTERISTIC));
    if (
      channel.uuid !== SOUND_CHARACTERISTIC ||
      !channel.properties.read ||
      !channel.properties.write ||
      !channel.readValue ||
      !channel.writeValueWithResponse
    )
      throw Error('The sound service needs reads and writes with response.');
    const greeting = responseBytes(await step(() => channel.readValue()));
    if (greeting.length !== 4 || String.fromCharCode(...greeting) !== 'STR1')
      throw Error('Missing STR1 greeting. Check ownership and firmware support.');

    let sequence = 0;
    async function request(op, ...args) {
      const packet = Uint8Array.of(++sequence, op, ...args);
      await step(() => channel.writeValueWithResponse(packet));
      const reply = responseBytes(await step(() => channel.readValue()));
      if (reply.length < 3 || reply[0] !== sequence || reply[1] !== op)
        throw Error('Unexpected sound response or sequence number.');
      if (reply[2] !== 0) throw Error('Sound request rejected with status ' + reply[2] + '.');
      const size = op === READ ? args[2] : 0;
      if (reply.length !== 3 + size) throw Error('Unexpected sound response length.');
      return reply.subarray(3);
    }

    const crc = crc32(bytes);
    await request(BEGIN, ...le16(bytes.length), ...le16(crc), ...le16(crc >>> 16));
    for (let offset = 0; offset < bytes.length; offset += 16)
      await request(WRITE, ...le16(offset), ...bytes.subarray(offset, offset + 16));
    for (let offset = 0; offset < bytes.length; offset += 16) {
      const readback = await request(READ, ...le16(offset), Math.min(16, bytes.length - offset));
      if (readback.some((b, i) => b !== bytes[offset + i])) throw Error('Sound readback mismatch.');
    }
    committing = true;
    await request(COMMIT);
  } catch (error) {
    if (committing)
      throw Error(
        'Save unconfirmed. The sound may already be saved. Check the device before retrying. ' +
          error.message,
      );
    throw error;
  } finally {
    try {
      device?.removeEventListener('gattserverdisconnected', disconnected);
      device?.gatt.disconnect();
    } finally {
      busy = false;
    }
  }
}
