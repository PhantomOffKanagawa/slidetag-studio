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

export async function journal(
  from,
  release,
  bundle,
  storage = localStorage,
  onStorageError = () => {},
  power,
) {
  const entry = {
    model: 'T015D004',
    from,
    version: release.version,
    hash: release.hash,
    ...(release.patch ? { patch: release.patch } : {}),
    started: new Date().toISOString(),
  };
  if (power) {
    // Retain only the observation, never a Bluetooth identity or provider URL.
    entry.battery = {
      checkedAt: new Date(power.checkedAt).toISOString(),
      ...(power.filtered ? { minimum: power.minimum } : { percent: power.percent }),
    };
  }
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
  if (!attempt || (states !== undefined && states.length !== 2)) throw Error('Incomplete offline evidence.');
  const files = await verifyPackage(zip, { enabled: true, hash: attempt.hash, version: attempt.version });
  const lines = [];
  for (const [i, name] of ['init', 'image'].entries()) {
    const file = files[name];
    if (file.length !== attempt[name].length || (await digest(file)) !== attempt[name].sha256)
      throw Error('Component mismatch.');
    if (!states) continue;
    const [max, offset, crc] = states[i];
    if (!Number.isInteger(max) || max <= 0 || max > 0x7fffffff || (!i && max < file.length))
      throw Error('Invalid ' + name + ' object maximum.');
    if (!Number.isInteger(offset) || offset < 0 || offset > file.length)
      throw Error(name + ' offset outside package.');
    if (crc32(file.subarray(0, offset)) !== crc)
      throw Error(name + ' prefix CRC mismatch. Keep the original package.');
    lines.push(
      name +
        ' · ' +
        offset +
        '/' +
        file.length +
        ' bytes · ' +
        (offset ? 'prefix CRC matches' : 'empty counter'),
    );
  }
  if (!states)
    return 'ZIP and both components match the saved attempt. This does not verify the tag or establish a safe retry.';
  lines.push(explainTransfer(attempt, states, files));
  return (
    lines.join('\n') + '\nCounters cannot confirm identity, execution or a safe retry. No firmware sent.'
  );
}

// Only called after validating package identity, lengths and both prefix CRCs.
// This is a classification of evidence, with no transport or write capability.
export function classifyTransfer(attempt, states) {
  const [[, command], [max, data]] = states;
  const { init, image } = attempt;
  if (data && command !== init.length) return 'conflict';
  if (command < init.executed || data < image.executed) return 'regressed';
  if (attempt.phase === 'execute pending') return 'pending';
  if (!command) return 'empty';
  if (command < init.length) return 'partial-init';
  if (!data) return 'command-only';
  if (data === image.length) return 'complete';
  if (data % max === 0) return 'boundary';
  if (
    image.end &&
    (data <= image.start || data > image.end || image.end !== Math.min(image.start + max, image.length))
  )
    return 'range';
  return 'partial-image';
}

function explainTransfer(attempt, states, files) {
  const kind = classifyTransfer(attempt, states);
  const warnings = {
    conflict: 'Data present without a complete command. State is ambiguous.',
    regressed: 'Counters are behind an acknowledged execution. The tag may have restarted or changed.',
    pending: 'An EXECUTE acknowledgement is missing. Check normal startup before considering any recovery.',
    empty: 'No retained prefix. Empty counters cannot establish that the previous application survived.',
    'command-only': 'All initialization bytes are present. A counter alone cannot prove command execution.',
    complete:
      'All image bytes are present. Check the running version and normal operation. Do not replay EXECUTE.',
    boundary: 'Exactly at a data object boundary. Execution of the last object is unknown.',
    range: 'The counters conflict with the recorded object range. Verify the device and saved report.',
  };
  if (warnings[kind]) return warnings[kind];
  const isInit = kind === 'partial-init';
  const component = isInit ? 'init' : 'image';
  const bytes = files[component];
  const [max, offset, crc] = states[isInit ? 0 : 1];
  const end = Math.min(bytes.length, (Math.floor(offset / max) + 1) * max);
  const suffix = bytes.subarray(offset, end);
  if (crc32(suffix, crc) !== crc32(bytes.subarray(0, end))) throw Error('Offline continuation check failed.');
  return (
    'Partial ' +
    component +
    ' object · ' +
    suffix.length +
    ' bytes remain in this object. Offline CRC continuation matches through byte ' +
    end +
    '. Device resume support is unverified.'
  );
}
