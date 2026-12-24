import { journal, lastAttempt, compareArchive } from '../www/src/firmware/recovery.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { compareVersions, parseRelease, verifyPackage } from '../www/src/firmware/provider.js';
import { controlChannel, crc32, install, preflight } from '../www/src/firmware/dfu.js';
import { matchVersion, versionFilters } from '../www/src/firmware/version-filter.js';
import { SlideTag } from '../www/src/tag.js';

const url = 'https://updates.example/releases/latest';
const meta = {
  version: '1.0.30',
  downloadUrl: '../r30.zip',
  checksumSha256: 'f'.repeat(64),
  notesTexts: { en: 'Release notes' },
};

test('version ordering is numeric, manual versions must be valid', () => {
  assert.equal(compareVersions('1.0.10', '1.0.9'), 1);
  assert.equal(compareVersions('1.0.30', '1.0.30'), 0);
  assert.equal(compareVersions('1.0.30', '1.1.0'), -1);
  for (const v of ['', '1.0', '1.0.1-beta', '1.0.256']) assert.throws(() => compareVersions(v, '1.0.30'));
});

test('relative or signed URLs, localized notes and paused updates', () => {
  const parsed = parseRelease(meta, url);
  assert.equal(parsed.url, 'https://updates.example/r30.zip');
  assert.equal(parsed.notes, 'Release notes');
  const signed = 'https://cdn.example/tag.zip?signature=A%2BB';
  assert.equal(parseRelease({ ...meta, downloadUrl: signed }, url).url, signed);
  const paused = parseRelease({ version: '1.0.30', updatesEnabled: false }, url);
  assert.equal(paused.enabled, false);
  assert.equal(paused.url, undefined);
  for (const value of [
    { checksumSha256: 'bad' },
    { downloadUrl: 'http://example.com' },
    { downloadUrl: 'javascript:alert(1)' },
    { sizeBytes: 3e8 },
    { updatesEnabled: 'false' },
  ])
    assert.throws(() => parseRelease({ ...meta, ...value }, url));
});

// Synthetic, non-flashable archive with a stored init and two deflated entries.
function archive(size = 0x1038, versionWord = 0x6626a100) {
  const bin = Buffer.alloc(size);
  bin.write('EH_QD_XT_T015D004_6_V5.0.0_R30');
  bin.set(Buffer.from('5852fd21101e', 'hex'), 40);
  bin.writeUInt32LE(versionWord, 0x1034);
  const dat = Buffer.alloc(24);
  dat.writeUInt32LE(0x01bfdf55);
  dat.writeUInt32LE(0x6626a100, 16);
  dat.writeUInt32LE(bin.length, 20);
  const files = {
    'manifest.json': Buffer.from(
      JSON.stringify({
        manifest: {
          application: {
            dat_file: 'firmware.dat',
            bin_file: 'firmware.bin',
          },
        },
      }),
    ),
    'firmware.dat': dat,
    'firmware.bin': bin,
  };
  let offset = 0;
  const chunks = [],
    headers = [];
  for (const [name, bytes] of Object.entries(files)) {
    const stored = name.endsWith('.dat');
    const data = stored ? bytes : deflateRawSync(bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt32LE(crc32(bytes), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    local.copy(central, 6, 4);
    central.writeUInt32LE(offset, 42);
    chunks.push(local, Buffer.from(name), data);
    headers.push(central, Buffer.from(name));
    offset += local.length + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(3, 8);
  end.writeUInt16LE(3, 10);
  end.writeUInt32LE(Buffer.concat(headers).length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, ...headers, end]);
}

test('package is checked against provider hash, size and embedded version', async () => {
  const zip = archive();
  const hash = Buffer.from(await webcrypto.subtle.digest('SHA-256', zip)).toString('hex');
  const release = { ...parseRelease(meta, url), hash, size: zip.length };
  for (const change of [{ hash: '0'.repeat(64) }, { size: 1 }, { enabled: false }])
    await assert.rejects(verifyPackage(zip, { ...release, ...change }));
  if (Number(process.versions.node.split('.')[0]) >= 22) {
    assert.equal((await verifyPackage(zip, release)).init.length, 24);
    for (const bad of [archive(0x75801), archive(0x1038, 1)]) {
      const digest = Buffer.from(await webcrypto.subtle.digest('SHA-256', bad)).toString('hex');
      await assert.rejects(
        verifyPackage(bad, { ...release, hash: digest, size: bad.length }),
        /unsupported SlideTag ZIP|Unexpected model/,
      );
    }
    await assert.rejects(verifyPackage(zip, { ...release, version: '1.0.31' }), /Unexpected model/);
  }
});

test('control channel handles little endian SELECT and disconnects', async () => {
  const link = controlChannel(
    async (bytes) => {
      assert.deepEqual([...bytes], [6, 1]);
      const v = new DataView(new ArrayBuffer(15));
      v.setUint8(0, 96);
      v.setUint8(1, 6);
      v.setUint8(2, 1);
      v.setUint32(3, 268435456, true);
      link.receive(v);
    },
    null,
    () => {},
  );
  assert.deepEqual(await link.command(6, 1), [268435456, 0, 0]);
  const gone = controlChannel(
    async () => gone.disconnect(),
    null,
    () => {},
  );
  await assert.rejects(gone.command(6, 1), /Disconnected/);
});

test('SELECT diagnostics send no firmware and reject partial state', async () => {
  for (const partial of [true, false]) {
    const sent = [];
    const check = preflight(
      {
        async command(...bytes) {
          sent.push(bytes);
          return [268435456, partial ? 10 : 0, 0];
        },
      },
      24,
      () => {},
      448516,
    );
    if (partial) await assert.rejects(check, /existing transfer/);
    else await check;
    assert.deepEqual(
      sent,
      partial
        ? [[6, 1]]
        : [
            [6, 1],
            [6, 2],
          ],
    );
  }
});

test('full-sized data object, short final packet and no execute on CRC failure', async () => {
  const image = new Uint8Array(448516).fill(42);
  const init = new Uint8Array(24);
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  for (const corrupt of [false, true]) {
    let source,
      offset,
      executions = 0;
    const link = {
      async command(op, ...args) {
        if (op === 6) {
          source = args[0] === 1 ? init : image;
          offset = 0;
          return [268435456, 0, 0];
        }
        if (op === 1) assert.equal(Buffer.from(args.slice(1)).readUInt32LE(), source.length);
        if (op === 3) return [offset, crc32(source) + (corrupt && source === image ? 1 : 0)];
        if (op === 4) executions++;
      },
      async send(bytes) {
        assert.ok(bytes.length <= 20);
        assert.deepEqual(bytes, source.subarray(offset, offset + bytes.length));
        offset += bytes.length;
      },
    };
    const work = install(
      link,
      init,
      image,
      () => {},
      async () => {},
    );
    if (corrupt) await assert.rejects(work, /CRC mismatch/);
    else await work;
    assert.equal(executions, corrupt ? 1 : 2);
  }
});

test('only an unbound 0x1A reply permits a restart', async () => {
  if (!globalThis.CustomEvent) globalThis.CustomEvent = class extends Event {};
  for (const state of [0, 1, 2, 3]) {
    const writes = [];
    const tag = new SlideTag({
      async connect(id, { onData }) {
        return {
          async close() {},
          async write(frame, withoutResponse) {
            assert.equal(withoutResponse, true);
            writes.push(Buffer.from(frame).toString('hex'));
            const bytes = frame[6] === 26 ? [26, 255, 1, 2, 3, state] : [32, 255];
            onData(
              Uint8Array.of(
                88,
                84,
                69,
                4,
                6 + bytes.length,
                bytes.reduce((a, b) => a + b),
                ...bytes,
              ),
            );
          },
        };
      },
    });
    await tag.connect('mock');
    if (state) await assert.rejects(tag.restartForUpdate(), /unlinked/);
    else await tag.restartForUpdate();
    assert.deepEqual(writes, state ? ['58544501091c1a0101'] : ['58544501091c1a0101', '585445010920200000']);
    await tag.disconnect();
  }
});

test('a disconnect interrupts a pending packet and blocks later writes', async () => {
  let calls = 0;
  const channel = controlChannel(
    null,
    () => {
      calls++;
      return new Promise(() => {});
    },
    () => {},
  );
  const packet = channel.send(Uint8Array.of(1));
  channel.disconnect();
  await assert.rejects(packet, /Disconnected/);
  await assert.rejects(channel.send(Uint8Array.of(2)), /closed/);
  assert.equal(calls, 1);
});

test('version chooser masks hardware but requires the selected revision', async () => {
  const data = Buffer.from('fd21101e00a64d060101ffff', 'hex');
  function matches(version) {
    return versionFilters(version).some(
      ({ manufacturerData: [{ companyIdentifier, dataPrefix, mask }] }) =>
        companyIdentifier === 0x5258 && dataPrefix.every((v, i) => (data[i] & mask[i]) === v),
    );
  }
  assert.ok(matches('1.0.30'));
  assert.ok(!matches('1.0.29'));
  assert.ok(!matches('1.1.30'));
  assert.throws(() => versionFilters('1.0.256'));
  await assert.rejects(matchVersion({ requestDevice: async () => ({ name: 'other' }) }, '1.0.30'));
  await assert.rejects(
    matchVersion(
      {
        requestDevice: async () => {
          throw Error('cancelled');
        },
      },
      '1.0.30',
    ),
    /cancelled/,
  );
});

test('diagnostics require the original archive and validate partial counters locally', async (t) => {
  if (+process.versions.node.split('.')[0] < 22) return t.skip('raw deflate needs Node 22');
  const zip = archive();
  const hash = Buffer.from(await webcrypto.subtle.digest('SHA-256', zip)).toString('hex');
  const release = { ...parseRelease(meta, url), hash, size: zip.length };
  const files = await verifyPackage(zip, release);
  const storage = new Map();
  const local = { setItem: (k, v) => storage.set(k, v), getItem: (k) => storage.get(k) };
  const record = await journal('1.0.29', release, files, local);
  record('execute pending', 'image', { verified: 20 });
  const a = lastAttempt(local);
  assert.equal(a.image.executed, 0);
  assert.equal(a.image.verified, 20);
  assert.ok(!JSON.stringify(a).includes('https'));
  assert.match(await compareArchive(a, zip), /both components match/);
  const command = [4096, 24, crc32(files.init)];
  const partial = [4096, 20, crc32(files.image.slice(0, 20))];
  assert.match(await compareArchive(a, zip, [command, partial]), /EXECUTE acknowledgement is missing/);
  const sending = { ...a, phase: 'sending' };
  assert.match(
    await compareArchive(sending, zip, [command, partial]),
    /Partial image object.*Offline CRC continuation matches/,
  );
  assert.match(
    await compareArchive(sending, zip, [
      [4096, 20, crc32(files.init.slice(0, 20))],
      [4096, 0, 0],
    ]),
    /Partial init object.*4 bytes remain/,
  );
  await assert.rejects(compareArchive(sending, zip, [command, [0, 0, 0]]), /object maximum/);
  await assert.rejects(
    compareArchive(sending, zip, [
      [23, 0, 0],
      [4096, 0, 0],
    ]),
    /object maximum/,
  );
  assert.match(await compareArchive(a, zip, [[4096, 0, 0], partial]), /ambiguous/);
  await assert.rejects(compareArchive(a, zip, [command, [4096, 20, 0]]), /CRC mismatch/);
  await assert.rejects(compareArchive(a, zip, [command, [4096, files.image.length + 1, 0]]), /outside/);
  await assert.rejects(compareArchive(a, zip.slice(1), [command, partial]), /SHA-256/);
});
test('a failed history write blocks setup but will not interrupt a live transfer', async () => {
  let full = true,
    warned = false;
  const local = {
    setItem() {
      if (full) throw Error('quota');
    },
  };
  const files = { init: new Uint8Array(24), image: new Uint8Array(16) };
  await assert.rejects(journal('1.0.29', meta, files, local), /local storage/);
  full = false;
  const record = await journal('1.0.29', meta, files, local, () => {
    warned = true;
  });
  full = true;
  record('sending', 'image', { submitted: 8 });
  assert.ok(warned);
});

test('P2 checks the pinned stock digest before downloading and verifies the returned bytes', async (t) => {
  const { downloadBase } = await import('../www/src/firmware/packages.js');
  const { stockZip } = await import('../www/src/firmware/personalize.js');
  const requests = [];
  let feed;
  t.mock.method(globalThis, 'fetch', async (address, options) => {
    requests.push(address);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    return address === url ? Response.json(feed) : new Response(new Uint8Array(24));
  });
  for (feed of [
    meta,
    { ...meta, checksumSha256: stockZip, version: '1.0.31' },
    { ...meta, updatesEnabled: false },
  ])
    await assert.rejects(downloadBase(url), /exact stock|paused/);
  assert.deepEqual(requests, [url, url, url]);
  feed = { ...meta, checksumSha256: stockZip };
  await assert.rejects(downloadBase(url), /SHA-256 mismatch/);
  assert.equal(requests.at(-1), 'https://updates.example/r30.zip');
});
