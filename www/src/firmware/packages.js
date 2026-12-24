import { p2Hash } from './p2.js';
import { verifyPackage, compareVersions, checkProvider, downloadRelease } from './provider.js';
import { digest, stockZip } from './personalize.js';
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
export function checkHistory(prior, target = p2Hash) {
  if (target !== p2Hash) throw Error('Unrecognized custom update.');
  if (!prior) return;
  if (prior.patch)
    throw Error(
      'A custom update was already attempted in this browser. Review the saved report. Do not reinstall.',
    );
  if (prior.phase === 'prepared') return;
  if (prior.phase !== 'execute acknowledged')
    throw Error('Review the previous transfer before installing P2.');
  const complete = (part) =>
    part?.length > 0 &&
    part.submitted === part.length &&
    part.verified === part.length &&
    part.start === 0 &&
    part.end === part.length;
  if (
    prior.model !== 'T015D004' ||
    prior.version !== '1.0.30' ||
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
