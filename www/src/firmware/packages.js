import { p2Hash } from './p2.js';
import { verifyPackage, compareVersions, checkProvider, downloadRelease } from './provider.js';
import { digest, stockZip, crc16, parsePersonalPatch } from './personalize.js';
const stock = {
  [stockZip]: '1.0.30',
  fb85dbe12ed9db515ae8985892cf5a58b54f72419e397d5a6a7eb377a6f87580: '1.0.29',
  '85354af201e660017dd78ff1fb257c66cfc662cd31adf3d5a90a746a22658555': '1.0.27',
};
const recognized = (hash) => hash === p2Hash;
export function classify(release) {
  if (!recognized(release.hash)) return release;
  if (!release.enabled || release.version !== '1.0.30') throw Error('P2 requires the 1.0.30 package.');
  return {
    ...release,
    custom: true,
    p2: true,
    notes:
      'P2 beta · Custom ringtones for MS01. Check the tag, verify the original 1.0.30 ZIP and set a PIN.',
  };
}
export function eligible(release, current) {
  if (!release?.enabled || !current) return false;
  if (release.personal)
    return (
      release.custom === true &&
      current === '1.0.30' &&
      release.version === current &&
      release.patch === release.personal &&
      /^[0-9a-f]{64}$/.test(release.personal)
    );
  return release.custom
    ? release.p2 === true && release.patch === p2Hash && current === '1.0.30'
    : compareVersions(release.version, current) > 0;
}
export async function openPackage(bytes, expected) {
  if (!bytes.length || bytes.length > 2097152) throw Error('Choose a SlideTag package up to 2 MiB.');
  const hash = await digest(bytes);
  if (
    expected &&
    (!expected.enabled || hash !== expected.hash || (expected.size && expected.size !== bytes.length))
  )
    throw Error('This file does not match the selected release.');
  const version = stock[hash] || (recognized(hash) ? '1.0.30' : expected?.version);
  if (!version)
    throw Error('Unknown package. Check its trusted provider first, or choose the verified .stpin release.');
  if (expected && version !== expected.version) throw Error('Release version mismatch.');
  const release = classify({ ...expected, version, enabled: true, hash });
  if (release.custom) return { release, bundle: { delta: bytes } };
  return { release, bundle: { ...(await verifyPackage(bytes, release)), zip: bytes } };
}
// Personal files are opt-in only. A provider response cannot select this route.
export async function openPersonal(bytes, filename, expected) {
  if (!bytes.length || bytes.length > 2097152) throw Error('Choose a file up to 2 MiB.');
  const hash = await digest(bytes);
  if (hash !== expected.trim().toLowerCase())
    throw Error('SHA-256 mismatch. Check the digest from your build.');
  if (stock[hash]) throw Error('This is stock firmware. Use the stock update controls.');
  const release = {
    custom: true,
    personal: hash,
    enabled: true,
    version: '1.0.30',
    hash,
    notes:
      'Personal firmware. Verify its source and test results. File checks cannot establish that it will boot or preserve locator alerts.',
  };
  if (/\.stpin$/i.test(filename)) {
    if (hash === p2Hash) return openPackage(bytes);
    parsePersonalPatch(bytes);
    return { release, bundle: { delta: bytes } };
  }
  if (!/\.zip$/i.test(filename)) throw Error('Choose a .stpin or .zip file.');
  const bundle = { ...(await verifyPackage(bytes, release)), zip: bytes };
  const { image, init } = bundle;
  const imageHash = await digest(image);
  if (
    image.length > 0x72000 ||
    imageHash === '0395521a43ccf0d602e595cf8661af58fa49097206567a2e1cbb089cf3bda7d0' ||
    imageHash === '947e679d4e7b4fd534a8217b14e86c7b5e34a9df01b04bcc5243822df02211bc' ||
    new DataView(init.buffer, init.byteOffset).getUint16(14, true) !== crc16(image)
  )
    throw Error('Choose a finished custom R30 application with a valid image CRC.');
  return { release: { ...release, finished: true, patch: hash }, bundle };
}
export function checkHistory(prior, target = p2Hash) {
  if (target !== p2Hash) throw Error('Unrecognized custom update.');
  checkPrior(prior);
}
export function checkCustomHistory(prior, release) {
  if (!release.personal) return checkHistory(prior, release.patch || release.hash);
  if ((release.patch || release.hash) !== release.personal) throw Error('Personal file changed.');
  checkPrior(prior);
}
function checkPrior(prior, version = '1.0.30') {
  if (!prior) return;
  if (prior.patch)
    throw Error(
      'A custom update was already attempted in this browser. Review the saved report. Do not reinstall.',
    );
  if (prior.phase === 'prepared') return;
  if (prior.phase !== 'execute acknowledged')
    throw Error('Review the previous transfer before installing custom firmware.');
  const complete = (part) =>
    part?.length > 0 &&
    part.submitted === part.length &&
    part.verified === part.length &&
    part.start === 0 &&
    part.end === part.length;
  if (
    prior.model !== 'T015D004' ||
    prior.version !== version ||
    prior.component !== 'image' ||
    !complete(prior.init) ||
    prior.init.executed !== 24 ||
    !complete(prior.image) ||
    prior.image.executed !== prior.image.length
  )
    throw Error('Previous update incomplete. Keep power on and review the report before any further update.');
}

// The feed can locate the base, but it cannot choose which bytes P2 patches.
export async function downloadBase(url) {
  const base = await checkProvider(url);
  if (!base.enabled) throw Error('This provider has paused updates.');
  if (base.version !== '1.0.30' || base.hash !== stockZip)
    throw Error('This provider does not offer the exact stock 1.0.30 ZIP required by P2.');
  return (await downloadRelease(base)).zip;
}

// The custom image remains an R30-only build. Older stock takes a separate OTA.
export function setupRoute(version) {
  if (!version) return 'check';
  try {
    const order = compareVersions(version, '1.0.30');
    if (!/^1\.0\.\d+$/.test(version)) return 'unsupported';
    if (order < 0) return 'stock';
    return version === '1.0.30' ? 'custom' : 'unsupported';
  } catch {
    return 'check';
  }
}

export async function stockStep(bytes, current, prior) {
  if (setupRoute(current) !== 'stock') throw Error('Check the older stock MS01 version first.');
  checkPrior(prior, current);
  const pkg = await openPackage(bytes, { enabled: true, version: '1.0.30', hash: stockZip });
  pkg.release.prerequisite = true;
  pkg.release.notes =
    'Original stock update only. Custom firmware requires a separate install after normal startup.';
  return pkg;
}
