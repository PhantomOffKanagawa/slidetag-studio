import { crc32 } from './dfu.js';
import { verifyPackage } from './provider.js';

const key = 'slidetag-install-v1';
export function lastAttempt(storage = localStorage) {
  return JSON.parse(storage.getItem(key));
}
async function digest(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('');
}

export async function journal(from, release, bundle, storage = localStorage, onStorageError = () => {}) {
  const entry = {
    model: 'T015D004',
    from,
    version: release.version,
    hash: release.hash,
    started: new Date().toISOString(),
  };
  for (const name of ['init', 'image']) {
    entry[name] = {
      length: bundle[name].length,
      sha256: await digest(bundle[name]),
      submitted: 0,
      verified: 0,
      executed: 0,
    };
  }
  function record(phase, component, fields) {
    entry.phase = phase;
    if (component) Object.assign(entry[component], fields);
    entry.component = component;
    try {
      storage.setItem(key, JSON.stringify(entry));
    } catch {
      if (phase === 'prepared')
        throw Error('Cannot save recovery information. Free local storage before installing.');
      // Storage becoming unavailable must not interrupt a transfer already underway.
      onStorageError();
    }
  }
  record('prepared');
  return record;
}

export async function compareArchive(attempt, zip, states) {
  if (!attempt || !states || states.length !== 2) throw Error('Check both DFU objects first.');
  const files = await verifyPackage(zip, { enabled: true, hash: attempt.hash, version: attempt.version });
  const lines = [];
  for (const [i, name] of ['init', 'image'].entries()) {
    const file = files[name];
    if (file.length !== attempt[name].length || (await digest(file)) !== attempt[name].sha256)
      throw Error('Component mismatch.');
    const [, offset, crc] = states[i];
    if (!Number.isInteger(offset) || offset < 0 || offset > file.length)
      throw Error(name + ' offset outside package.');
    if (crc32(file.subarray(0, offset)) !== crc)
      throw Error(name + ' prefix CRC mismatch. Keep the original package.');
    lines.push(
      name + ' · ' + offset + '/' + file.length + ' bytes · ' + (offset ? 'prefix CRC matches' : 'empty counter'),
    );
  }
  if (states[1][1] && states[0][1] !== files.init.length)
    lines.push('Data present without a complete command. State is ambiguous.');
  return lines.join('\n') + '\nCounters cannot confirm identity, execution or a safe retry. No firmware sent.';
}
