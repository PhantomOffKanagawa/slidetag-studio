const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const le = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24];
export function crc32(bytes, previous = 0) {
  let crc = ~previous;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

// Shared SELECT / CREATE / CRC / EXECUTE request lifecycle for Web Bluetooth
// and the Capacitor BLE plugin. Only one request may be in flight.
export function controlChannel(write, send, onDisconnect) {
  let pending;
  let closed = false;
  function disconnect() {
    if (closed) return;
    closed = true;
    pending?.finish(new Error('Disconnected before acknowledgement.'));
    onDisconnect();
  }
  function receive(view) {
    if (!pending?.op || view.byteLength < 3 || view.getUint8(0) !== 0x60 || view.getUint8(1) !== pending.op)
      return;
    const { op, finish } = pending;
    const code = view.getUint8(2);
    if (code !== 1) {
      const extra = code === 11 && view.byteLength > 3 ? ' (extended ' + view.getUint8(3) + ')' : '';
      return finish(new Error('DFU command ' + op + ' returned status ' + code + extra));
    }
    const count = op === 6 ? 3 : op === 3 ? 2 : 0;
    if (view.byteLength < 3 + count * 4) return finish(new Error('Incomplete DFU response.'));
    finish(
      null,
      Array.from({ length: count }, (_, i) => view.getUint32(3 + i * 4, true)),
    );
  }
  async function command(op, ...args) {
    if (pending || closed) throw new Error('DFU connection busy or closed.');
    let timer;
    const reply = new Promise((resolve, reject) => {
      pending = { op, finish: (err, result) => (err ? reject(err) : resolve(result)) };
    });
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('DFU command ' + op + ' timed out.')), 20000);
      });
      const [result] = await Promise.race([Promise.all([reply, write(Uint8Array.of(op, ...args))]), timeout]);
      return result;
    } finally {
      clearTimeout(timer);
      pending = null;
    }
  }
  async function packet(bytes) {
    if (pending || closed) throw new Error('DFU connection busy or closed.');
    let timer;
    const lost = new Promise((_, reject) => {
      pending = { finish: reject };
      timer = setTimeout(() => reject(new Error('Packet write timed out.')), 20000);
    });
    try {
      await Promise.race([lost, send(bytes)]);
    } finally {
      clearTimeout(timer);
      pending = null;
    }
  }
  return { command, send: packet, receive, disconnect };
}

// Fresh installs only. A data SELECT without valid initialization can clear
// volatile progress on R30. Never use this to investigate an interruption.
export async function preflight({ command }, initLength, report, imageLength) {
  const problems = [];
  for (const [type, label] of [
    [1, 'Command'],
    [2, 'Data'],
  ]) {
    let result;
    try {
      result = await command(6, type);
    } catch (e) {
      throw Error(label + ' SELECT (06 0' + type + '): ' + e.message);
    }
    const [max, offset, crc] = result;
    report(
      label + ' · max ' + max + ' bytes · offset ' + offset + ' · CRC 0x' + crc.toString(16).padStart(8, '0'),
    );
    if (type === 2 && imageLength && max >= imageLength)
      report(
        'Single data object · ' +
          imageLength.toLocaleString() +
          ' bytes. The tag will be asked to verify the data CRC after the full image is sent.',
      );
    if (!max || max > 0x7fffffff || (type === 1 && max < initLength))
      problems.push(label + ' object size incompatible.');
    if (offset || crc) problems.push(label + ' has existing transfer state. Do not overwrite it.');
    if (problems.length) break;
  }
  if (problems.length) throw Error(problems.join(' '));
}

export async function install({ command, send }, init, image, progress, delay = wait, record = () => {}) {
  await preflight({ command }, init.length, () => {}, image.length);
  await command(2, 0, 0); // Disable packet receipt notifications
  for (const [type, bytes] of [
    [1, init],
    [2, image],
  ]) {
    const component = type === 1 ? 'init' : 'image';
    const [max, offset, checksum] = await command(6, type);
    if (!max || max > 0x7fffffff || (type === 1 && max < bytes.length)) throw Error('Incompatible object size.');
    if (offset || checksum)
      throw Error('Existing DFU session detected. Stop and consult the manufacturer before retrying.');
    let crc = 0;
    for (let start = 0; start < bytes.length; start += max) {
      const end = Math.min(start + max, bytes.length);
      record('creating', component, { start, end });
      await command(1, type, ...le(end - start));
      record('sending', component, {});
      if (type === 2) await delay(400);
      for (let pos = start; pos < end; pos += 20) {
        const next = Math.min(pos + 20, end);
        await send(bytes.subarray(pos, next));
        if (next === end || (next - start) % 2000 === 0) record('sending', component, { submitted: next });
        if (type === 2 && (next === end || (next - start) % 2000 === 0)) progress(next, bytes.length, false);
      }
      crc = crc32(bytes.subarray(start, end), crc);
      const [received, actual] = await command(3);
      if (received !== end || actual !== crc) throw Error('Offset or CRC mismatch at byte ' + end + '.');
      record('execute pending', component, { verified: end });
      await command(4);
      record('execute acknowledged', component, { executed: end });
      if (type === 2) progress(end, bytes.length, true);
    }
  }
}
