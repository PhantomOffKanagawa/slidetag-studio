import { p2Hash } from './p2.js';
import { devices, labelOf, load, save } from '../store.js';
import { checkProvider, compareVersions, downloadBytes } from './provider.js';
import { canReadAdvert, connectDfu, readBattery, readVersion, restart } from './bluetooth.js';
import { matchSupported } from './version-filter.js';
import {
  matchBoardBattery,
  matchBattery,
  matchPinBattery,
  batteryCheck,
  CHECK_LIFETIME,
  MIN_BATTERY,
  recentBattery,
} from './battery.js';
import { journal, lastAttempt, compareArchive } from './recovery.js';
import { install, preflight } from './dfu.js';

import {
  setupRoute,
  stockStep,
  openPersonal,
  checkCustomHistory,
  downloadBase,
  classify,
  openPackage,
  eligible,
  checkHistory,
} from './packages.js';
import { isValidPin } from '../ring/pin.js';
import { personalize } from './personalize.js';
let providerBase,
  localBundle,
  restarted = false,
  customStopped = false;
const $ = (id) => document.getElementById(id);
const show = (id, visible) => {
  $(id).hidden = !visible;
};
const text = (id, value) => {
  $(id).textContent = value;
};
const current = () => $('current').value.trim();
const provider = () => $('provider').value.trim();
const saved = devices.active;
const stored = load('firmwareProvider', {}).url || '';
let release, bundle, link, scannedId;
let power, powerTimer, rangeId;
const automaticRead = canReadAdvert();
let filterOnly = !automaticRead;
let busy = false,
  attempted = false,
  rebooted = false,
  installing = false;

text('tagName', saved ? labelOf(saved) : 'MS01');
text(
  'saved',
  saved?.firmware
    ? 'Last seen on ' + saved.firmware + '. Verify before updating.'
    : 'T015D004 · display firmware',
);
$('current').value = '';
$('provider').value = stored;
$('remember').checked = !!stored;
show('forget', !!stored);

function message(value, error = false) {
  text('status', value);
  $('status').classList.toggle('error', error);
  show('status', !!value);
  if (value && !installing) $('status').scrollIntoView({ block: 'nearest' });
}

function unresolved() {
  return !$('prior').hidden && !$('resolved').checked;
}

// Only a new MS01 observation is eligible. A saved device and a version-only
// chooser match can never provide evidence of battery level.
function setPower(scan, checkedAt = Date.now()) {
  clearTimeout(powerTimer);
  power = null;
  if (!scan) return;
  power = batteryCheck(scan, current(), scannedId, checkedAt);
  power.pinBoard = scan.pinBoard === true;
  scannedId = scan.id;
  powerTimer = setTimeout(refresh, Math.max(0, checkedAt + CHECK_LIFETIME - Date.now()));
}

function requirePower() {
  if ((release?.custom && !power?.pinBoard) || !power?.passed || !recentBattery(power, scannedId, current()))
    throw Error('Check the battery on the same MS01 before a new update.');
}

function renderPower() {
  show('power', !!current() && !attempted);
  const fresh = recentBattery(power, scannedId, current());
  const allowed = fresh && power.passed && (!release?.custom || power.pinBoard);
  const minimum = MIN_BATTERY + '%';
  const result = !fresh
    ? power
      ? 'Battery check expired'
      : 'Battery unknown'
    : power.filtered
      ? 'Battery estimate · ' + MIN_BATTERY + '–100%'
      : power.percent === null
        ? 'Battery unknown'
        : 'Battery estimate · ' + power.percent + '%';
  text('batteryStatus', result);
  $('batteryStatus').classList.toggle('warn', !allowed && !!power);
  text(
    'batteryHelp',
    (allowed
      ? 'Start within two minutes. An estimate can lag. Use a fresh battery.'
      : link
        ? 'Disconnect without installing. Wait for normal startup before checking again.'
        : fresh && power.percent !== null
          ? 'Below the ' + minimum + ' update minimum. Postpone this update.'
          : 'Check for at least ' + minimum + ' on the same MS01 before update mode.') +
      (filterOnly && !link ? ' Chrome can match the range. An empty list is inconclusive.' : ''),
  );
  $('checkBattery').disabled = busy || !!releaseLock || attempted || !!link || !current();
  text(
    'checkBattery',
    allowed ? 'Recheck battery' : filterOnly ? 'Check for ' + MIN_BATTERY + '–100%' : 'Check battery',
  );
  return allowed;
}

document.addEventListener('visibilitychange', refresh);
window.addEventListener('pageshow', refresh);
$('working').onchange = $('resolved').onchange = refresh;
window.addEventListener('storage', (e) => {
  if (e.key === 'slidetag-install-v1') {
    showAttempt();
    refresh();
  }
});
function guide() {
  const route = setupRoute(current());
  const mode = $('customSource').value;
  const stock = mode === 'stock';
  const own = mode === 'personal';
  const old = route === 'stock';
  const choosing = !release && !attempted && !link;
  show('nextStep', choosing && !stock && (old || route === 'custom'));
  show('stockFirst', old);
  const stockSource = Boolean(provider());
  show('stageStock', stockSource);
  show('pickStock', !stockSource || $('pickStock').dataset.fallback === 'true');
  show('personalSource', !old && own);
  show('builtInSource', !old && !own);
  show('routeHint', !stock && route === 'unsupported');
  text('routeHint', 'This build needs stock 1.0.30. Downgrades and other firmware families are unsupported.');
  show('providerOptions', !attempted && !bundle);
  show('purpose', !stock);
  show('identify', !attempted || (!installing && !release?.prerequisite));
  show('rings', !attempted);
  show('releaseCaption', !release?.custom);
  show('notes', !release?.p2);
  show('package', !!release?.enabled && !release.p2);
  if (release?.prerequisite) text('comparison', 'Stock 1.0.30 · first update');
  if (!release) text('buildLabel', 'MS01');
}
function refresh() {
  guide();
  const powerOK = renderPower();
  for (const id of [
    'current',
    'match',
    'versionOnly',
    'candidate',
    'read',
    'provider',
    'remember',
    'forget',
    'check',
    'download',
    'loadDiagnostic',
    'stageStock',
    'pickStock',
    'stageZip',
    'customSource',
    'customHash',
    'customFile',
    'pickCustom',
    'verifyCustom',
    'ready',
    'archive',
  ]) {
    $(id).disabled =
      busy ||
      !!releaseLock ||
      (attempted && !['read', 'match', 'versionOnly', 'candidate'].includes(id)) ||
      !!link;
  }
  $('check').disabled ||= !provider();
  $('verifyCustom').disabled ||=
    !$('customFile').files.length || !/^[a-f0-9]{64}$/i.test($('customHash').value.trim());
  $('continueSetup').disabled = busy || installing || !!link;
  $('checkBase').disabled = $('match').disabled;
  $('chooseBase').disabled = $('download').disabled;
  updateBuild();
  $('openFile').disabled = busy || !!releaseLock || attempted || !!link;
  $('working').disabled = busy || !!link || rebooted;
  for (const id of ['pin', 'repeat', 'baseZip']) $(id).disabled = busy || !!link || attempted;
  const blocked = release?.custom && (!$('working').checked || customStopped || !navigator.locks);

  $('connect').disabled =
    busy || attempted || !!link || !$('ready').checked || !powerOK || blocked || !bundle;
  $('restart').disabled = $('connect').disabled || rebooted;
  $('connect').disabled ||= release?.custom && !restarted;
  $('consent').disabled = busy || attempted || !link;
  $('start').disabled = $('consent').disabled || !$('consent').checked || !powerOK || blocked;
  $('leave').disabled = busy || attempted || !link;
  show('leave', !attempted);
  $('restart').disabled ||= unresolved();
  $('connect').disabled ||= unresolved();
  $('start').disabled ||= unresolved();
  $('back').inert = installing;
}

function updateBuild() {
  const building = release?.custom && !$('download').hidden;
  const needsVersion = current() !== '1.0.30';
  show('checkBase', building && needsVersion);
  show('buildHint', building);
  if (!building) return;
  if (release.finished) {
    $('download').disabled ||= needsVersion;
    text(
      'buildHint',
      needsVersion
        ? 'Check the installed version. This file requires stock 1.0.30.'
        : 'Finished ZIP checked. No patch or PIN will be added.',
    );
    return;
  }
  const file = $('baseZip').files[0] || providerBase;
  show('baseName', !!file);
  text('baseName', file?.name || '');
  const hint = needsVersion
    ? 'Wake MS01 and check its installed version. This patch requires 1.0.30.'
    : !file
      ? 'Choose the original 1.0.30 ZIP above.'
      : !isValidPin($('pin').value)
        ? 'Enter a PIN with 4–12 digits.'
        : !$('repeat').value
          ? 'Repeat the PIN to confirm.'
          : $('pin').value !== $('repeat').value
            ? 'The PINs don’t match.'
            : '';
  $('download').disabled ||= !!hint;
  text('buildHint', hint || 'Builds locally. Nothing is installed yet.');
}
$('chooseBase').onclick = () => $('baseZip').click();
$('chooseLocal').onclick = () => $('localZip').click();
$('baseZip').onchange = () => {
  if ($('baseZip').files.length) clearBase();
  refresh();
};
$('pin').oninput = $('repeat').oninput = refresh;
function clearBase() {
  providerBase = null;
  show('baseStatus', false);
  text('baseStatus', '');
}
async function findBase() {
  const url = provider();
  if (!release?.custom || !url || !localBundle?.delta) return;
  const patch = localBundle.delta;
  show('baseStatus', true);
  text('baseStatus', 'Checking the provider for the exact stock 1.0.30 ZIP…');
  try {
    const zip = await downloadBase(url);
    if (provider() !== url || localBundle?.delta !== patch || $('baseZip').files.length) return;
    providerBase = new File([zip], 'T015D004-1.0.30.zip');
    text('baseStatus', 'Verified stock 1.0.30 from ' + new URL(url).host + ' · SHA-256 matched.');
    if ($('remember').checked) {
      save('firmwareProvider', { url });
      show('forget', true);
    }
  } catch (e) {
    text(
      'baseStatus',
      (e.name === 'TypeError' || e.name === 'TimeoutError'
        ? 'The browser could not download the stock ZIP.'
        : e.message) + ' Choose the original ZIP manually.',
    );
  }
}

function compare() {
  restarted = false;
  show('pairing', !!release?.custom && !release.finished);
  $('working').checked = false;
  show('asset', !!release?.github && !localBundle);
  if (release?.github) $('asset').href = release.url;
  text(
    'download',
    release?.finished
      ? 'Review my ZIP'
      : release?.custom
        ? 'Build and verify update'
        : localBundle
          ? 'Review file'
          : 'Download and verify',
  );
  bundle = null;
  rebooted = false;
  $('powerHome').append($('power'));
  $('ready').checked = $('consent').checked = false;
  show('prepare', false);
  show('install', false);
  show('release', !!release);
  show('download', !!release?.custom);
  if (!release) return;
  text('comparison', 'Enter the installed version to compare.');
  if (!current()) return;
  try {
    const order = compareVersions(release.version, current());
    if (release.custom) {
      text(
        'comparison',
        current() === '1.0.30'
          ? 'Custom firmware · keeps version 1.0.30'
          : 'Requires display firmware 1.0.30.',
      );
      return;
    }
    text(
      'comparison',
      order === 0
        ? 'You’re on the latest version.'
        : order < 0
          ? 'Installed version is newer. Downgrades are blocked.'
          : 'Newer version available',
    );
    show('download', order > 0 && release.enabled);
  } catch (e) {
    text('comparison', e.message);
  }
}

function resetProvider() {
  release = localBundle = null;
  text('buildLabel', 'MS01');
  clearPin();
  compare();
  message('');
  refresh();
}
function forget() {
  save('firmwareProvider', { url: '' });
  show('forget', false);
}
$('forget').onclick = () => {
  forget();
  $('remember').checked = false;
  $('provider').value = '';
  resetProvider();
};
$('provider').oninput = resetProvider;
$('remember').onchange = () => {
  if (!$('remember').checked) forget();
};
$('current').oninput = () => {
  clearRange();
  scannedId = null;
  setPower(null);
  if (release?.custom || release?.prerequisite) resetProvider();
  else compare();
  text('saved', current() ? 'Entered version · ' + current() : '');
  message('');
  refresh();
};
$('ready').onchange = $('consent').onchange = refresh;

// Keep other tabs out between the normal display restart and the DFU chooser.
let releaseLock;
function unlock() {
  releaseLock?.();
  releaseLock = null;
}
function reserve() {
  return new Promise((resolve, reject) => {
    navigator.locks
      .request('slidetag-dfu', { ifAvailable: true }, (lock) => {
        if (!lock) throw Error('Another tab is using the updater.');
        return new Promise((done) => {
          releaseLock = done;
          resolve();
        });
      })
      .catch(reject);
  });
}
function action(id, task) {
  $(id).onclick = async () => {
    if (busy || $(id).disabled) return;
    busy = true;
    refresh();
    try {
      if (release?.custom && ['restart', 'connect', 'start'].includes(id)) {
        if (id === 'restart') await reserve();
        if (!releaseLock) throw Error('Update session ended. Wait for normal startup.');
        await task();
      } else if (['start', 'restart', 'connect'].includes(id) && navigator.locks) {
        await navigator.locks.request('slidetag-dfu', { ifAvailable: true }, async (lock) => {
          if (!lock) throw Error('Another tab is using the updater.');
          await task();
        });
      } else await task();
    } catch (e) {
      if (release?.custom && releaseLock) {
        unlock();
        if (rebooted) customStopped = true;
        await link?.close().catch(() => {});
        link = null;
      }
      message(
        e.message === 'Failed to fetch'
          ? release?.github
            ? 'Browser download blocked. Save the GitHub asset and use Choose firmware file.'
            : 'Fetch failed. Check the URL, network and provider CORS permissions.'
          : e.message,
        true,
      );
    } finally {
      if (id === 'start' || id === 'leave') unlock();
      busy = false;
      refresh();
    }
  };
}

function clearRange() {
  rangeId = null;
  show('rangeStatus', false);
  text('exactSummary', 'I know the version');
  text('read', 'Check my tag');
}
async function checkTag() {
  clearRange();
  if (!filterOnly || globalThis.Capacitor?.isNativePlatform?.()) return detect();
  scannedId = null;
  setPower(null);
  $('current').value = '';
  text('saved', '');
  if (!attempted) {
    if (release?.custom || release?.prerequisite) resetProvider();
    else compare();
  }
  message('Choose MS01 advertising 1.0.27 through 1.0.30.');
  let device;
  try {
    device = await matchSupported(navigator.bluetooth);
  } catch (e) {
    if (e.name === 'NotFoundError')
      throw Error('No selection. Wake MS01 and try again. Its version is still unknown.');
    throw e;
  }
  rangeId = device.id;
  message('');
  text(
    'rangeStatus',
    'MS01 matches 1.0.27–1.0.30. Chrome needs one more selection to confirm the exact version.',
  );
  show('rangeStatus', true);
  text('read', 'Choose another tag');
  text('exactSummary', 'Confirm version for installation');
  $('exactOptions').open = true;
}

function candidate(version) {
  if (!Array.from($('candidate').options).some((o) => o.value === version))
    $('candidate').add(new Option(version, version));
  $('candidate').value = version;
}
candidate(saved?.firmware || '1.0.30');
action('read', checkTag);
action('checkBase', () => detect('1.0.30', true));
action('match', () => detect($('candidate').value.trim(), true));
action('versionOnly', () => detect($('candidate').value.trim()));
action('checkBattery', async () => {
  setPower(null);
  refresh();
  // A chooser can stay open long after the display was first seen.
  const opened = Date.now();
  let scan;
  try {
    scan = release?.custom
      ? await matchPinBattery(navigator.bluetooth)
      : await readBattery(current(), filterOnly);
  } catch (e) {
    if (e.name === 'NotFoundError')
      throw Error(
        'Battery unknown. No matching MS01 selected. Check the version and wake the display when idle.',
      );
    if (!filterOnly && !globalThis.Capacitor?.isNativePlatform?.()) {
      filterOnly = true;
      throw Error('Cannot read advertisements directly. Use the battery range check instead.');
    }
    throw e;
  }
  setPower(scan, scan.batteryMinimum ? opened : Date.now());
  text('saved', 'Read from MS01 · verify this is your intended tag.');
  message('');
});

async function detect(candidate, withPower = false) {
  const opened = Date.now();
  if (candidate === '') throw new Error('Enter a version to check.');
  message(
    candidate ? 'Select MS01 advertising ' + candidate + '.' : 'Looking for the display firmware version…',
  );
  scannedId = null;
  setPower(null);
  $('current').value = '';
  text('saved', 'Select MS01 to check its version.');
  if (!attempted) {
    if (release?.prerequisite) resetProvider();
    else compare();
  }
  let scan;
  try {
    const combined = withPower && !globalThis.Capacitor?.isNativePlatform?.();
    if (combined) {
      const board = $('customSource').value !== 'stock' && ['1.0.29', '1.0.30'].includes(candidate);
      scan = await (board ? matchBoardBattery : matchBattery)(navigator.bluetooth, candidate);
    } else scan = await readVersion(candidate);
    if (rangeId && scan.id !== rangeId) throw Error('Select the same MS01 or choose another tag first.');
  } catch (e) {
    if (!globalThis.Capacitor?.isNativePlatform?.()) {
      if (candidate) $('exactOptions').open = true;
      else if (e.name !== 'NotFoundError' && navigator.bluetooth) {
        text('read', 'Check 1.0.27–1.0.30');
        filterOnly = true;
        throw Error('Could not read the broadcast. Check the version range or choose a specific version.');
      }
    }
    if (candidate && e.name === 'NotFoundError')
      throw new Error(
        withPower
          ? 'No match confirmed. Check version only or try another version.'
          : 'No matching tag selected. The installed version has not been verified.',
      );
    throw e;
  }
  clearRange();
  $('exactOptions').open = false;
  scannedId = scan.id;
  $('current').value = scan.version;
  if (scan.batteryMinimum) setPower(scan, opened);
  else if (scan.battery !== undefined) {
    filterOnly = false;
    setPower(scan);
  }
  if (devices.list.some((d) => d.id === scan.id)) devices.upsert({ id: scan.id, firmware: scan.version });
  text('saved', 'Read from MS01 · verify this is your intended tag.');
  if (attempted) {
    message(
      release.personal
        ? 'Version alone cannot confirm this custom build. Verify normal startup and functionality.'
        : release.custom
          ? 'Version alone cannot confirm PIN firmware. After normal startup, use Check preset in Ring Studio.'
          : compareVersions(scan.version, release.version) === 0
            ? 'The display advertises the expected version ' + scan.version + '.'
            : 'The display advertises ' +
              scan.version +
              '. Expected ' +
              release.version +
              '. Do not retry automatically.',
    );
    return;
  }
  if (release?.custom && current() !== '1.0.30') resetProvider();
  else compare();
  text('saved', 'Verified MS01 · ' + current());
  message('');
  guide();
  if (!$('nextStep').hidden) $('nextStep').scrollIntoView({ block: 'nearest' });
}

action('check', async () => {
  resetProvider();
  message('Checking the provider…');
  release = classify(await checkProvider(provider(), navigator.language.split('-')[0]));
  if ($('remember').checked) {
    save('firmwareProvider', { url: provider() });
    show('forget', true);
  }
  displayRelease();
});
function displayRelease() {
  text('buildLabel', release.p2 ? 'P2 beta' : release.personal ? 'My firmware' : 'Firmware');
  text('latest', release.version);
  if (!scannedId) candidate(release.version);
  text('notes', release.notes || '');
  text('policy', release.enabled ? '' : 'This provider has paused installation.');
  show('package', release.enabled);
  if (release.enabled) {
    text(
      'host',
      release.personal
        ? $('customName').textContent
        : localBundle
          ? 'Local file'
          : 'Download host · ' + new URL(release.url).host,
    );
    text('hash', release.hash);
  }
  compare();
  message('');
  $('release').scrollIntoView({ block: 'nearest' });
}
function chooseSource() {
  $('providerOptions').open = $('customSource').value === 'stock';
  delete $('pickStock').dataset.fallback;
  $('customFile').value = $('customHash').value = '';
  text('customName', '');
  resetProvider();
}
$('customSource').onchange = chooseSource;
$('pickCustom').onclick = () => $('customFile').click();
$('customFile').onchange = () => {
  text('customName', $('customFile').files[0]?.name || '');
  $('customHash').value = '';
  resetProvider();
};
$('customHash').oninput = resetProvider;
action('verifyCustom', async () => {
  resetProvider();
  const file = $('customFile').files[0];
  if (!file || file.size > 2097152) throw Error('Choose a file up to 2 MiB.');
  const pkg = await openPersonal(new Uint8Array(await file.arrayBuffer()), file.name, $('customHash').value);
  checkCustomHistory(lastAttempt(), pkg.release);
  release = pkg.release;
  localBundle = pkg.bundle;
  displayRelease();
  await findBase();
});
async function getOriginal() {
  return downloadBase(provider());
}
async function prepareStock(file) {
  if (file?.size > 2097152) throw Error('Choose a ZIP up to 2 MiB.');
  message('Checking the original 1.0.30 update…');
  const bytes = file ? new Uint8Array(await file.arrayBuffer()) : await getOriginal();
  const pkg = await stockStep(bytes, current(), lastAttempt());
  release = pkg.release;
  localBundle = pkg.bundle;
  displayRelease();
  await prepare();
}
action('stageStock', async () => {
  try {
    await prepareStock();
  } catch (e) {
    $('pickStock').dataset.fallback = 'true';
    throw e;
  }
});
$('pickStock').onclick = () => $('stageZip').click();
$('stageZip').onchange = async () => {
  const file = $('stageZip').files[0];
  $('stageZip').value = '';
  if (!file || busy || attempted || link || releaseLock || release) return;
  busy = true;
  refresh();
  try {
    await prepareStock(file);
  } catch (e) {
    message(e.message, true);
  } finally {
    busy = false;
    refresh();
  }
};
action('continueSetup', async () => {
  if (!attempted || !release?.prerequisite || $('stockDone').hidden) return;
  const prior = lastAttempt();
  if (!prior || prior.hash !== release.hash || prior.phase !== 'execute acknowledged')
    throw Error('Check your transfer report before continuing.');
  checkHistory(prior);
  const opened = Date.now();
  const scan = globalThis.Capacitor?.isNativePlatform?.()
    ? await readVersion('1.0.30')
    : await matchBoardBattery(navigator.bluetooth, '1.0.30');
  if (scan.version !== '1.0.30') throw Error('Stock 1.0.30 was not confirmed. Do not repeat the update.');
  attempted = false;
  show('stockDone', false);
  $('current').value = scan.version;
  scannedId = scan.id;
  setPower(scan, opened);
  resetProvider();
  show('progress', false);
  text('report', '');
  text('saved', 'Verified MS01 · 1.0.30');
  $('nextStep').scrollIntoView({ block: 'center' });
});
action('loadDiagnostic', async () => {
  checkHistory(lastAttempt(), p2Hash);
  resetProvider();
  const response = await fetch('./SlideTag-PIN-1.0.30-p2.stpin', {
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
  });
  if (!response.ok) throw Error('Could not load the P2 patch. Check your internet connection.');
  await loadBytes(new Uint8Array(await response.arrayBuffer()), {
    enabled: true,
    version: '1.0.30',
    hash: p2Hash,
  });
  displayRelease();
  await findBase();
});
$('openFile').onclick = () => $('firmwareFile').click();
$('firmwareFile').onchange = async () => {
  const file = $('firmwareFile').files[0];
  $('firmwareFile').value = '';
  if (!file || busy || attempted || link) return;
  const expected = release?.enabled && !localBundle ? release : null;
  busy = true;
  resetProvider();
  refresh();
  try {
    if (file.size > 2097152) throw Error('Choose a file up to 2 MiB.');
    await loadBytes(new Uint8Array(await file.arrayBuffer()), expected);
    displayRelease();
    await findBase();
  } catch (e) {
    message(e.message, true);
  } finally {
    busy = false;
    refresh();
  }
};
async function loadBytes(bytes, expected) {
  try {
    const pkg = await openPackage(bytes, expected);

    release = pkg.release;
    localBundle = pkg.bundle;
  } finally {
    if (bytes !== localBundle?.zip && bytes !== localBundle?.delta) bytes.fill(0);
  }
}
function guardCustom() {
  if (!release?.custom) return;
  if (
    !navigator.locks ||
    !window.isSecureContext ||
    window.top !== window ||
    globalThis.Capacitor?.isNativePlatform?.() ||
    document.visibilityState !== 'visible' ||
    !$('working').checked ||
    !$('ready').checked ||
    unresolved() ||
    customStopped ||
    !eligible(release, current())
  )
    throw Error('Use a visible Chrome tab and confirm the working tag before proceeding.');
  checkCustomHistory(lastAttempt(), release);
}
function channel(device) {
  if (!release.custom) return device;
  return {
    send: (data) => device.send(data),
    async command(op, ...args) {
      if (op === 1 && args[0] === 1) {
        requirePower();
        if (
          !releaseLock ||
          document.visibilityState !== 'visible' ||
          link !== device ||
          !$('consent').checked ||
          lastAttempt()?.hash !== release.hash
        )
          throw Error('Transfer checks changed. No first write.');
      }
      const result = await device.command(op, ...args);
      if (op === 6 && (result[0] !== 268435456 || result[1] || result[2]))
        throw Error('Unexpected R30 state. Do not retry.');
      return result;
    },
  };
}

let diagnosticAttempt;
function showAttempt() {
  try {
    diagnosticAttempt = null;
    show('localCheck', false);
    text('evidence', '');
    $('localZip').value = '';
    const a = lastAttempt();
    if (!a) return text('attempt', 'No local attempt recorded.');
    diagnosticAttempt = a;
    show('localCheck', true);
    $('resolved').checked = false;
    show(
      'prior',
      a.phase !== 'prepared' && (a.image.executed !== a.image.length || a.init.executed !== a.init.length),
    );
    text(
      'attempt',
      [
        a.started + ' · ' + a.from + ' → ' + a.version,
        a.phase + ' ' + (a.component || ''),
        'ZIP SHA-256 ' + a.hash,
        ...['init', 'image'].map(
          (k) =>
            k +
            ' (' +
            a[k].length +
            ' bytes) · submitted ' +
            a[k].submitted +
            ' · CRC verified ' +
            a[k].verified +
            ' · execute acknowledged ' +
            a[k].executed,
        ),
        'Last local attempt. Check the device identity independently.',
      ].join('\n'),
    );
  } catch {
    text('attempt', 'Local history unavailable.');
  }
}
showAttempt();
$('localZip').onchange = async () => {
  const file = $('localZip').files[0];
  if (!file) return;
  const attempt = diagnosticAttempt;
  text('evidence', 'Checking archive locally…');
  let result;
  try {
    if (file.size > 2097152) throw Error('Archive too large.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const zip = bytes;
    result = await compareArchive(attempt, zip);
  } catch (e) {
    result = e.message;
  }
  if (attempt === diagnosticAttempt && $('localZip').files[0] === file) text('evidence', result);
};
function saveFile(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
$('saveReport').onclick = () => {
  if (!diagnosticAttempt || installing) return;
  const data = JSON.stringify(diagnosticAttempt, null, 2);
  saveFile(new Blob([data], { type: 'application/json' }), 'SlideTag-install-report.json');
};
action('archive', async () => {
  if (!bundle || release?.custom) return;
  saveFile(new Blob([bundle.zip], { type: 'application/zip' }), 'T015D004-' + release.version + '.zip');
});
action('download', prepare);
async function prepare() {
  if (!release?.enabled || !current()) return;
  message('Verifying ZIP, checksum, device family and embedded version…');
  if (!localBundle) await loadBytes(await downloadBytes(release), release);

  if (release.custom) {
    checkCustomHistory(lastAttempt(), release);
    if (release.finished) {
      bundle = localBundle;
    } else {
      const base = $('baseZip').files[0] || providerBase;
      if (!base || base.size > 2097152) throw Error('Choose the original 1.0.30 ZIP.');
      if ($('pin').value !== $('repeat').value) throw Error('PINs do not match.');
      const built = await personalize(
        localBundle.delta,
        new Uint8Array(await base.arrayBuffer()),
        $('pin').value,
        release.personal,
      );
      release = { ...release, ...built.release };
      bundle = built.bundle;
    }
    clearPin();
    show('pairing', false);
    if (!power?.pinBoard || !recentBattery(power, scannedId, current())) setPower(null);
    filterOnly = true;
    if (!navigator.locks || globalThis.Capacitor?.isNativePlatform?.())
      throw Error('Use Android Chrome for the P2 beta.');
  }
  if (!eligible(release, current())) throw Error('Incompatible installed version.');
  if (!release.custom) bundle = localBundle;
  text(
    'reviewTitle',
    release.prerequisite
      ? 'Install stock 1.0.30 first'
      : release.p2
        ? 'Install custom ringtones'
        : 'Prepare your tag',
  );
  show('personal', !!release.custom);
  show('archive', !release.custom);

  show('asset', false);
  const automatic = compareVersions(current(), '1.0.28') > 0;
  show('restart', automatic);
  text(
    'mode',
    release.custom
      ? 'Use Restart MS01 and select only the newly appearing EH-TEST-FF.'
      : automatic
        ? 'The tag may beep when checking tracking status. Skip restart if already in update mode.'
        : 'Turn the tag off and back on to look for update mode. Do not power cycle during installation.',
  );
  show('download', false);
  $('confirmReady').before($('power'));
  show('prepare', true);
  message('File integrity, model and version checked. Only use a trusted source.');
  $('prepare').scrollIntoView({ block: 'start' });
}

action('restart', async () => {
  requirePower();
  guardCustom();
  rebooted = true;
  message('Checking tracking status on the selected MS01 before restart…');
  try {
    await restart(scannedId, () => {
      requirePower();
      guardCustom();
    });
    restarted = true;
    message('Restart acknowledged. Choose EH-TEST-FF now.');
  } catch (e) {
    if (e.code === 'cancelled') {
      rebooted = false;
      throw e;
    }
    if (release.custom) {
      customStopped = true;
      throw Error(e.message + ' Stop here and wait for normal startup.');
    }
    if (e.code !== 'restart-uncertain') {
      compare();
      throw e;
    }
    message('Restart unconfirmed. ' + e.message + ' Do not repeat the restart.', true);
  }
});

function report(line) {
  $('report').textContent += line + '\n';
}

async function inspect() {
  guardCustom();
  requirePower();
  text('report', '');
  message('Select EH-TEST-FF. Checking transfer state…');
  let selected,
    gone = false;
  try {
    selected = await connectDfu(() => {
      gone = true;
      if (link && link === selected) {
        link = null;
        $('consent').checked = false;
        if (!attempted) {
          show('install', false);
          if (release.custom) {
            customStopped = true;
            unlock();
          }
          message(
            release.custom
              ? 'Disconnected. Stop and wait for normal startup.'
              : 'Disconnected. Reconnect and check again.',
            true,
          );
          refresh();
        }
      }
    });
    requirePower();
    guardCustom();
    await preflight(channel(selected), bundle.init.length, report, bundle.image.length);
    if (gone) throw new Error('Disconnected during preflight.');
    link = selected;
    const target = release.p2
      ? 'Install P2 beta'
      : release.personal
        ? 'Install my firmware'
        : 'Install ' + release.version;
    text('target', target);
    text('start', target);
    show('install', true);
    message('Both DFU queries passed. No firmware sent yet.');
  } finally {
    if (selected && selected !== link) await selected.close();
  }
}

action('connect', inspect);
action('leave', async () => {
  const selected = link;
  if (release?.custom) customStopped = true;
  link = null;
  $('consent').checked = $('ready').checked = false;
  setPower(null);
  show('install', false);
  await selected?.close();
  message('No firmware sent. Wait for normal MS01 startup before starting a new check.');
});

function warn(event) {
  event.preventDefault();
  event.returnValue = true;
}
function clearPin() {
  clearBase();
  $('pin').value = $('repeat').value = $('baseZip').value = '';
}
window.addEventListener('pagehide', () => {
  clearPin();
  if (!installing) {
    if (releaseLock) customStopped = true;
    unlock();
    link?.close();
  }
});
action('start', async () => {
  if (!bundle || !link || !eligible(release, current())) return;
  guardCustom();
  if (release.custom) {
    if (!restarted) throw Error('Restart not confirmed.');
    const prior = lastAttempt();
    if (prior) {
      const id = 'slidetag-personal-history-' + prior.hash;
      localStorage.setItem(id, JSON.stringify(prior));
      if (localStorage.getItem(id) !== JSON.stringify(prior))
        throw Error('Could not save the previous report.');
    }
  }
  requirePower();
  let storageWarning = false,
    finalExecutionPending = false;
  const record = await journal(
    current(),
    release,
    bundle,
    localStorage,
    () => {
      storageWarning = true;
    },
    power,
  );
  const selected = link;
  if (!selected) throw Error('Disconnected before transfer.');
  requirePower();
  installing = attempted = true;
  candidate(release.version);
  refresh();
  window.addEventListener('beforeunload', warn);
  show('progress', true);
  report('Attempt · ' + current() + ' → ' + release.version + '\nSHA-256 · ' + release.hash);
  report('MS01 battery estimate · ' + (power.filtered ? MIN_BATTERY + '–100%' : power.percent + '%'));
  message('Sending initialization data…');
  $('status').scrollIntoView({ block: 'nearest' });

  let acknowledged = false;
  let lock;
  try {
    try {
      lock = await navigator.wakeLock?.request('screen');
    } catch {
      /* optional */
    }
    await install(
      channel(selected),
      bundle.init,
      bundle.image,
      (done, total, ack) => {
        $('progress').value = Math.min(ack ? 100 : 99, Math.floor((done * 100) / total));
        message(
          done.toLocaleString() +
            ' / ' +
            total.toLocaleString() +
            (ack ? ' bytes acknowledged.' : ' bytes submitted. Keep the screen awake.'),
        );
      },
      undefined,
      (phase, component, fields) => {
        finalExecutionPending =
          component === 'image' && phase === 'execute pending' && fields.verified === bundle.image.length;
        record(phase, component, fields);
      },
    );
    acknowledged = true;

    message(
      release.personal
        ? 'Transfer acknowledged. Check normal startup and locator alerts before use.'
        : release.p2
          ? 'Transfer acknowledged. Wait for normal startup, then open Ring Studio and check your tag.'
          : 'Transfer acknowledged. Wait for startup, then check the advertised version. Expected ' +
            release.version +
            '.',
    );
  } catch (e) {
    message(
      'Installation unconfirmed. ' +
        (finalExecutionPending
          ? 'The complete image passed the transfer CRC check. Final execution was not confirmed. The tag may have restarted. '
          : '') +
        e.message +
        ' Keep power on and save the report. Do not retry, reset or reconnect to the updater.',
      true,
    );
    $('diagnostics').open = true;
  } finally {
    window.removeEventListener('beforeunload', warn);
    showAttempt();
    if (storageWarning) report('Local history may be incomplete. Keep this report and the exact ZIP.');
    installing = false;
    link = null;
    await selected.close();
    await lock?.release().catch(() => {});
    show('openRing', release.p2 && acknowledged);
    if (acknowledged && release.prerequisite && !storageWarning) {
      show('stockDone', true);
      $('stockDone').scrollIntoView({ block: 'center' });
    }
  }
});
refresh();
