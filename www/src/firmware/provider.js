// Only the provider metadata URL is user-configurable. Never persist download URLs.
import { crc32 } from './dfu.js';

const LIMIT = 2 * 1024 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true });

function requireValue(ok, message) {
  if (!ok) throw new Error(message);
}

export function versionParts(value) {
  requireValue(
    typeof value === 'string' && /^\d{1,2}\.\d{1,2}\.\d{1,3}$/.test(value),
    'Use a version like 1.0.29.',
  );
  const parts = value.split('.').map(Number);
  requireValue(parts[0] <= 15 && parts[1] <= 15 && parts[2] <= 255, 'Version outside the SlideTag range.');
  return parts;
}

export function compareVersions(left, right) {
  const a = versionParts(left);
  const b = versionParts(right);
  return Math.sign(a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
}

function https(value, base) {
  requireValue(typeof value === 'string' && value.trim(), 'Enter the full HTTPS address.');
  const url = new URL(value, base);
  requireValue(
    url.protocol === 'https:' && !url.username && !url.password && !url.hash,
    'Use an HTTPS address without credentials or a fragment.',
  );
  return url.href;
}

export function parseRelease(data, base, language = 'en') {
  versionParts(data?.version);
  requireValue(
    data.updatesEnabled == null || typeof data.updatesEnabled === 'boolean',
    'Invalid update policy.',
  );
  const notes = data.notesTexts?.[language] || data.notesTexts?.en || data.notes;
  const release = {
    version: data.version,
    notes: typeof notes === 'string' ? notes : '',
    enabled: data.updatesEnabled !== false,
  };
  if (!release.enabled) return release;
  requireValue(
    typeof data.checksumSha256 === 'string' && /^[a-f\d]{64}$/i.test(data.checksumSha256),
    'Provider must supply a SHA-256 checksum.',
  );
  requireValue(
    data.sizeBytes == null ||
      (Number.isInteger(data.sizeBytes) && data.sizeBytes > 0 && data.sizeBytes <= LIMIT),
    'Invalid package size.',
  );
  return {
    ...release,
    url: https(data.downloadUrl, base),
    size: data.sizeBytes,
    hash: data.checksumSha256.toLowerCase(),
  };
}

async function limited(stream, limit) {
  const reader = stream.getReader();
  const bytes = new Uint8Array(limit);
  let used = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return bytes.subarray(0, used);
    if (used + value.length > limit) {
      await reader.cancel();
      throw new Error('Response exceeds the size limit.');
    }
    bytes.set(value, used);
    used += value.length;
  }
}

async function get(url, limit, github = false) {
  const response = await fetch(https(url), {
    credentials: 'omit',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(30000),
    redirect: github ? 'follow' : 'error',
  });
  requireValue(response.ok && response.body, 'Download failed (HTTP ' + response.status + ').');
  return limited(response.body, limit);
}

// Accept public repository, Releases, latest and pinned tag URLs.
export function githubReleaseURL(value) {
  const url = new URL(https(value));
  if (url.hostname !== 'github.com') return null;
  const parts = url.pathname.replace(/\/$/, '').split('/').slice(1);
  const [owner, repo, page, kind, ...tag] = parts;
  const valid = (s) => s && /^[\w.-]+$/.test(s);
  requireValue(
    !url.port &&
      !url.search &&
      valid(owner) &&
      valid(repo) &&
      (!page || page === 'releases') &&
      ((!kind && !tag.length) ||
        (kind === 'latest' && !tag.length) ||
        (kind === 'tag' && tag.length && tag.every(valid))),
    'Use a GitHub repository or release URL.',
  );
  return (
    'https://api.github.com/repos/' +
    owner +
    '/' +
    repo.replace(/\.git$/, '') +
    '/releases/' +
    (kind === 'tag' ? 'tags/' + encodeURIComponent(tag.join('/')) : 'latest')
  );
}
export function githubRelease(data, endpoint) {
  const repo = new URL(endpoint).pathname.split('/').slice(2, 4).join('/');
  requireValue(!data?.draft && Array.isArray(data?.assets), 'No published GitHub release found.');
  const assets = data.assets.filter(
    (a) =>
      /^(?:SlideTag|T015D004|firmware)(?:[-_.].*)?\.(?:zip|stpin)$/i.test(a.name) && a.state === 'uploaded',
  );
  requireValue(assets.length === 1, 'Choose a release with one SlideTag firmware ZIP or .stpin asset.');
  const a = assets[0],
    url = new URL(https(a.browser_download_url));
  requireValue(
    url.origin === 'https://github.com' &&
      url.pathname.toLowerCase().startsWith('/' + repo.toLowerCase() + '/releases/download/') &&
      !url.search,
    'Unexpected GitHub asset address.',
  );
  const version =
    a.name.match(/(?:^|[-_])v?(\d+\.\d+\.\d+)(?=[-_.]|$)/)?.[1] || String(data.tag_name).replace(/^v/, '');
  requireValue(/^sha256:[0-9a-f]{64}$/i.test(a.digest), 'The GitHub asset needs a SHA-256 digest.');
  return {
    ...parseRelease(
      {
        version,
        notes: String(data.name || data.tag_name),
        checksumSha256: a.digest.slice(7),
        sizeBytes: a.size,
        downloadUrl: url.href,
      },
      endpoint,
    ),
    github: true,
  };
}
export async function checkProvider(url, language) {
  const endpoint = githubReleaseURL(url) || url;
  const data = JSON.parse(utf8.decode(await get(endpoint, 256 * 1024)));
  return new URL(endpoint).hostname === 'api.github.com'
    ? githubRelease(data, endpoint)
    : parseRelease(data, url, language);
}
export async function downloadBytes(release) {
  requireValue(release.enabled, 'The provider has paused updates.');
  return get(release.url, release.size || LIMIT, release.github === true);
}
// Read just the three expected entries. No paths are written to disk.
// Restrict the ZIP subset to single-disk, non-ZIP64, stored or raw deflate.
async function extract(zip) {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.length);
  const u16 = (pos) => view.getUint16(pos, true);
  const u32 = (pos) => view.getUint32(pos, true);
  const check = (ok) => requireValue(ok, 'Invalid or unsupported SlideTag ZIP.');
  const end = zip.length - 22;
  check(
    end >= 0 &&
      u32(end) === 0x06054b50 &&
      !u32(end + 4) &&
      !u16(end + 20) &&
      u16(end + 8) === 3 &&
      u16(end + 10) === 3,
  );
  const directory = u32(end + 16);
  check(directory + u32(end + 12) === end);
  let at = directory;
  const files = new Map();
  const limits = new Map([
    ['manifest.json', 8192],
    ['firmware.dat', 24],
    ['firmware.bin', 0x75800],
  ]);
  for (let i = 0; i < 3; i++) {
    check(at + 46 <= end && u32(at) === 0x02014b50);
    const method = u16(at + 10),
      size = u32(at + 24),
      compressed = u32(at + 20);
    const length = u16(at + 28),
      local = u32(at + 42);
    const name = utf8.decode(zip.subarray(at + 46, at + 46 + length));
    check(limits.has(name) && !files.has(name) && size > 0 && size <= limits.get(name));
    check(
      [0, 8].includes(method) &&
        !(u16(at + 8) & 1) &&
        local + 30 <= directory &&
        u32(local) === 0x04034b50 &&
        u16(local + 8) === method &&
        u16(local + 26) === length &&
        utf8.decode(zip.subarray(local + 30, local + 30 + length)) === name,
    );
    const start = local + 30 + length + u16(local + 28);
    check(start + compressed <= directory);
    const raw = zip.subarray(start, start + compressed);
    const bytes =
      method === 0
        ? raw
        : await limited(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')), size);
    check(bytes.length === size && crc32(bytes) === u32(at + 16));
    files.set(name, bytes);
    at += 46 + length + u16(at + 30) + u16(at + 32);
  }
  check(at === end);
  const manifest = JSON.parse(utf8.decode(files.get('manifest.json'))).manifest;
  check(
    manifest?.application?.bin_file === 'firmware.bin' &&
      manifest.application.dat_file === 'firmware.dat' &&
      Object.keys(manifest).length === 1,
  );
  return {
    init: files.get('firmware.dat'),
    image: files.get('firmware.bin'),
    manifest: files.get('manifest.json'),
  };
}

export async function verifyPackage(zip, release) {
  requireValue(
    release.enabled && zip.length <= LIMIT && (!release.size || zip.length === release.size),
    'Package size or provider policy mismatch.',
  );
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', zip));
  requireValue(
    [...digest].map((n) => n.toString(16).padStart(2, '0')).join('') === release.hash,
    'SHA-256 mismatch. Discard this download.',
  );
  const { init, image, manifest } = await extract(zip);
  const [major, minor, patch] = versionParts(release.version);
  const text = new TextDecoder('latin1').decode(image);
  requireValue(
    init.length === 24 &&
      new DataView(init.buffer, init.byteOffset).getUint32(20, true) === image.length &&
      new DataView(init.buffer, init.byteOffset).getUint32(16, true) === 0x6626a100 &&
      image.length >= 0x1038 &&
      new DataView(image.buffer, image.byteOffset).getUint32(0x1034, true) === 0x6626a100 &&
      init.slice(0, 4).every((v, i) => v === [0x55, 0xdf, 0xbf, 1][i]) &&
      text.includes('EH_QD_XT_T015D004_6_V5.0.0_R') &&
      image.some(
        (v, i) =>
          v === 0x58 &&
          image[i + 1] === 0x52 &&
          image[i + 2] === 0xfd &&
          image[i + 4] === ((major << 4) | minor) &&
          image[i + 5] === patch,
      ),
    'Unexpected model, version or initialization data. Only the T015D004_6_V5.0.0 package format is supported.',
  );
  return { init, image, manifest };
}

export async function downloadRelease(release) {
  requireValue(release.enabled, 'The provider has paused updates.');
  const zip = await downloadBytes(release);
  return { ...(await verifyPackage(zip, release)), zip };
}
