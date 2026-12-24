import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openPackage, eligible, checkHistory } from '../www/src/firmware/packages.js';
import { p2Hash } from '../www/src/firmware/p2.js';
import { personalize } from '../www/src/firmware/personalize.js';

const bytes = () =>
  new Uint8Array(readFileSync(new URL('../www/SlideTag-PIN-1.0.30-p2.stpin', import.meta.url)));
test('Published P2 patch is pinned, unprovisioned and requires the original ZIP', async () => {
  const patch = bytes();
  const { release, bundle } = await openPackage(patch);
  assert.equal(release.hash, p2Hash);
  assert.equal(p2Hash, '7cf6e0eb9a2b928fe0bc594ebbadecc7c425a8a8b2d2a4d1300d1faaa7559c40');
  assert.ok(release.p2 && release.custom);
  assert.equal(bundle.delta, patch);
  assert.equal(eligible(release, '1.0.30'), false);
  const meta = JSON.parse(new TextDecoder().decode(patch));
  assert.equal(meta.target, '0395521a43ccf0d602e595cf8661af58fa49097206567a2e1cbb089cf3bda7d0');
  assert.equal(meta.model, 'T015D004');
  const ext = Buffer.from(meta.extension, 'base64');
  assert.equal(ext.length + 448516, 463324);
  assert.deepEqual(ext.subarray(meta.slot - 448516, meta.slot - 448516 + 178), Buffer.alloc(178));
  await assert.rejects(personalize(patch, new Uint8Array(24), '4139'), /original/);
  patch[22] ^= 1;
  await assert.rejects(openPackage(patch), /Unknown/);
});
test('First install needs no previous beta, accepts only 1.0.30 and stops after an attempt', () => {
  const release = { p2: true, patch: p2Hash, custom: true, enabled: true };
  assert.equal(eligible(release, '1.0.30'), true);
  for (const v of [undefined, '1.0.29', '1.0.31']) assert.equal(eligible(release, v), false);
  checkHistory(null, p2Hash);
  assert.throws(() => checkHistory({ patch: p2Hash }, p2Hash));
  assert.throws(() => checkHistory({ phase: 'execute pending' }, p2Hash));
  assert.throws(() => checkHistory(null, 'foreign'));
});

test('Personal import is explicit, bound to the build hash and retains first-install checks', async () => {
  const { openPersonal, checkCustomHistory } = await import('../www/src/firmware/packages.js');
  const { digest } = await import('../www/src/firmware/personalize.js');
  const patch = new TextEncoder().encode(
    JSON.stringify(JSON.parse(new TextDecoder().decode(bytes())), null, 2),
  );
  const hash = await digest(patch);
  await assert.rejects(openPackage(patch), /Unknown/);
  await assert.rejects(openPersonal(patch, 'personal.stpin', p2Hash), /mismatch/);
  await assert.rejects(openPersonal(patch, 'personal.zip', hash), /ZIP/);
  const { release } = await openPersonal(patch, 'personal.stpin', hash.toUpperCase());
  assert.equal(eligible(release, '1.0.30'), false);
  const built = { ...release, patch: hash };
  assert.equal(eligible(built, '1.0.30'), true);
  assert.equal(eligible(built, '1.0.29'), false);
  assert.equal(eligible({ ...built, patch: p2Hash }, '1.0.30'), false);
  assert.throws(() => checkCustomHistory({ patch: p2Hash }, built), /already attempted/);
  assert.throws(() => checkCustomHistory({ phase: 'execute pending' }, built), /previous/);
  await assert.rejects(personalize(patch, new Uint8Array(1), '1234'), /Unrecognized/);
});
test('A matching file digest cannot override model, bounds or patch format checks', async () => {
  const { openPersonal } = await import('../www/src/firmware/packages.js');
  const { digest } = await import('../www/src/firmware/personalize.js');
  const template = JSON.parse(new TextDecoder().decode(bytes()));
  for (const change of [
    { model: 'other' },
    { version: '1.0.31' },
    { slot: 999999 },
    { copies: [10, 11] },
    { changes: [[-2, 5]] },
    { revision: 2 },
  ]) {
    const patch = new TextEncoder().encode(JSON.stringify({ ...template, ...change }));
    await assert.rejects(openPersonal(patch, 'test.stpin', await digest(patch)), /PIN v1|outside/);
  }
});

test('Setup separates old stock, exact R30 and incompatible versions', async () => {
  const { setupRoute, stockStep } = await import('../www/src/firmware/packages.js');
  for (const version of ['1.0.27', '1.0.28', '1.0.29']) {
    assert.equal(setupRoute(version), 'stock');
    await assert.rejects(stockStep(bytes(), version, null), /does not match/);
    await assert.rejects(stockStep(bytes(), version, { phase: 'execute pending' }), /previous/);
  }
  assert.equal(setupRoute('1.0.30'), 'custom');
  assert.equal(setupRoute(''), 'check');
  for (const version of ['1.0.31', '0.9.26', '1.1.0']) {
    assert.equal(setupRoute(version), 'unsupported');
    await assert.rejects(stockStep(bytes(), version, null), /older stock/);
  }
});
