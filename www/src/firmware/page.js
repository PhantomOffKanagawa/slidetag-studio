import { devices, labelOf, load, save } from '../store.js';
import { checkProvider, compareVersions, downloadRelease } from './provider.js';
import { canReadAdvert, connectDfu, readVersion, restart } from './bluetooth.js';
import { journal, lastAttempt, compareArchive } from './recovery.js';
import { install, preflight } from './dfu.js';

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
let busy = false,
  attempted = false,
  rebooted = false,
  installing = false;

text('tagName', saved ? labelOf(saved) : 'SlideTag');
text(
  'saved',
  saved?.firmware ? 'Last seen on ' + saved.firmware + '. Verify before updating.' : 'T015D004 · display firmware',
);
$('current').value = saved?.firmware || '';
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
$('resolved').onchange = refresh;
window.addEventListener('storage', (e) => {
  if (e.key === 'slidetag-install-v1') {
    showAttempt();
    refresh();
  }
});
function refresh() {
  for (const id of [
    'current',
    'match',
    'candidate',
    'read',
    'provider',
    'remember',
    'forget',
    'check',
    'download',
    'ready',
    'archive',
    'probe',
  ]) {
    $(id).disabled = busy || (attempted && !['read', 'probe', 'match', 'candidate'].includes(id)) || !!link;
  }
  $('check').disabled ||= !provider();
  $('connect').disabled = busy || attempted || !!link || !$('ready').checked;
  $('restart').disabled = $('connect').disabled || rebooted;
  $('consent').disabled = busy || attempted || !link;
  $('start').disabled = $('consent').disabled || !$('consent').checked;
  $('restart').disabled ||= unresolved();
  $('connect').disabled ||= unresolved();
  $('start').disabled ||= unresolved();
  $('back').inert = installing;
}

function compare() {
  bundle = null;
  rebooted = false;
  $('ready').checked = $('consent').checked = false;
  show('prepare', false);
  show('install', false);
  show('release', !!release);
  show('download', false);
  if (!release) return;
  text('comparison', 'Enter the installed version to compare.');
  if (!current()) return;
  try {
    const order = compareVersions(release.version, current());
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
  release = null;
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
  scannedId = null;
  compare();
  message('');
};
$('ready').onchange = $('consent').onchange = refresh;

function action(id, task) {
  $(id).onclick = async () => {
    if (busy || $(id).disabled) return;
    busy = true;
    refresh();
    try {
      if (['start', 'probe', 'restart', 'connect'].includes(id) && navigator.locks) {
        await navigator.locks.request('slidetag-dfu', { ifAvailable: true }, async (lock) => {
          if (!lock) throw Error('Another tab is using the updater.');
          await task();
        });
      } else await task();
    } catch (e) {
      message(
        e.message === 'Failed to fetch'
          ? 'Fetch failed. Check the URL, network and provider CORS permissions.'
          : e.message,
        true,
      );
    } finally {
      busy = false;
      refresh();
    }
  };
}

const automaticRead = canReadAdvert();
show('read', automaticRead);
show('versionFilter', !automaticRead);
$('candidate').value = saved?.firmware || '1.0.30';
action('read', () => detect());
action('match', () => detect($('candidate').value.trim()));

async function detect(candidate) {
  if (candidate === '') throw new Error('Enter a version to check.');
  message(candidate ? 'Select MS01 advertising ' + candidate + '.' : 'Looking for the display firmware version…');
  scannedId = null;
  $('current').value = '';
  text('saved', 'Waiting for a verified version.');
  if (!attempted) compare();
  let scan;
  try {
    scan = await readVersion(candidate);
  } catch (e) {
    if (!globalThis.Capacitor?.isNativePlatform?.()) show('versionFilter', true);
    if (candidate && e.name === 'NotFoundError')
      throw new Error('No matching tag selected. The installed version has not been verified.');
    throw e;
  }
  scannedId = scan.id;
  $('current').value = scan.version;
  if (devices.list.some((d) => d.id === scan.id)) devices.upsert({ id: scan.id, firmware: scan.version });
  text('saved', 'Read from MS01 · verify this is your intended tag.');
  if (attempted) {
    message(
      compareVersions(scan.version, release.version) === 0
        ? 'The display advertises the expected version ' + scan.version + '.'
        : 'The display advertises ' +
            scan.version +
            '. Expected ' +
            release.version +
            '. Do not retry automatically.',
    );
    return;
  }
  compare();
  message('Tag advertised ' + current() + '.');
}

action('check', async () => {
  resetProvider();
  message('Checking the provider…');
  release = await checkProvider(provider(), navigator.language.split('-')[0]);
  if ($('remember').checked) {
    save('firmwareProvider', { url: provider() });
    show('forget', true);
  }
  text('latest', release.version);
  if (!scannedId) $('candidate').value = release.version;
  text('notes', release.notes);
  text('policy', release.enabled ? '' : 'This provider has paused installation.');
  show('package', release.enabled);
  if (release.enabled) {
    text('host', 'Download host · ' + new URL(release.url).host);
    text('hash', release.hash);
  }
  compare();
  message('');
  $('release').scrollIntoView({ block: 'nearest' });
});

let diagnosticState, diagnosticAttempt;
function showAttempt() {
  try {
    const a = lastAttempt();
    if (!a) return;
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
  const states = diagnosticState;
  text('evidence', 'Checking archive locally…');
  let result;
  try {
    if (file.size > 2097152) throw Error('Archive too large.');
    result = await compareArchive(diagnosticAttempt, new Uint8Array(await file.arrayBuffer()), states);
  } catch (e) {
    result = e.message;
  }
  if (states === diagnosticState && $('localZip').files[0] === file) text('evidence', result);
};
action('archive', async () => {
  if (!bundle) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bundle.zip], { type: 'application/zip' }));
  a.download = 'T015D004-' + release.version + '.zip';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
});
action('download', async () => {
  if (!release?.enabled || compareVersions(release.version, current()) <= 0) return;
  message('Verifying ZIP, checksum, device family and embedded version…');
  bundle = await downloadRelease(release);
  const automatic = compareVersions(current(), '1.0.28') > 0;
  show('restart', automatic);
  text(
    'mode',
    automatic
      ? 'The tag may beep when checking tracking status. Skip restart if already in update mode.'
      : 'Turn the tag off and back on to look for update mode. Do not power cycle during installation.',
  );
  show('download', false);
  show('prepare', true);
  message('Package verified against the provider’s checksum. This does not authenticate the publisher.');
});

action('restart', async () => {
  rebooted = true;
  message('Choose MS01 to check tracking status and request a restart.');
  try {
    await restart(scannedId);
    message('Restart acknowledged. Choose EH-TEST-FF now.');
  } catch (e) {
    if (e.code === 'cancelled') {
      rebooted = false;
      throw e;
    }
    if (e.code !== 'restart-uncertain') {
      bundle = null;
      show('download', true);
      show('prepare', false);
      throw e;
    }
    message('Restart unconfirmed. ' + e.message + ' Check for EH-TEST-FF before retrying.', true);
  }
});

function report(line) {
  $('report').textContent += line + '\n';
}

async function inspect(only) {
  text('report', '');
  show('localCheck', false);
  text('evidence', '');
  $('localZip').value = '';
  diagnosticState = [];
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
          message('Disconnected. Reconnect and check again.', true);
          refresh();
        }
      }
    });
    await preflight(
      selected,
      only ? 24 : bundle.init.length,
      report,
      only ? undefined : bundle.image.length,
      diagnosticState,
    );
    if (gone) throw new Error('Disconnected during preflight.');
    if (only) return message('No partial state reported. No firmware sent.');
    link = selected;
    text('target', 'Install ' + release.version);
    text('start', 'Install ' + release.version);
    show('install', true);
    message('Both DFU queries passed. No firmware sent yet.');
  } finally {
    if (selected && selected !== link) await selected.close();
    if (only && diagnosticState.length === 2) {
      try {
        diagnosticAttempt = lastAttempt();
      } catch {
        diagnosticAttempt = null;
      }
      show('localCheck', !!diagnosticAttempt);
      showAttempt();
    }
  }
}

action('connect', () => inspect(false));
action('probe', () => inspect(true));

function warn(event) {
  event.preventDefault();
  event.returnValue = true;
}
window.addEventListener('pagehide', () => {
  if (!installing) link?.close();
});
action('start', async () => {
  if (!bundle || !link || !release.enabled || compareVersions(release.version, current()) <= 0) return;
  let storageWarning = false;
  const record = await journal(current(), release, bundle, localStorage, () => {
    storageWarning = true;
  });
  const selected = link;
  if (!selected) throw Error('Disconnected before transfer.');
  installing = attempted = true;
  $('candidate').value = release.version;
  refresh();
  window.addEventListener('beforeunload', warn);
  show('progress', true);
  report('Attempt · ' + current() + ' → ' + release.version + '\nSHA-256 · ' + release.hash);
  message('Sending initialization data…');
  $('status').scrollIntoView({ block: 'nearest' });
  let lock;
  try {
    try {
      lock = await navigator.wakeLock?.request('screen');
    } catch {
      /* optional */
    }
    await install(
      selected,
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
      record,
    );
    message(
      'Transfer acknowledged. Wait for startup, then check the advertised version. Expected ' +
        release.version +
        '.',
    );
  } catch (e) {
    message(
      'Installation unconfirmed. ' + e.message + ' Keep power on. Verify the version before any retry.',
      true,
    );
  } finally {
    window.removeEventListener('beforeunload', warn);
    showAttempt();
    if (storageWarning) report('Local history may be incomplete. Keep this report and the exact ZIP.');
    installing = false;
    link = null;
    await selected.close();
    await lock?.release();
  }
});
refresh();
