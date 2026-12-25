import { isValidPin } from './pin.js';
import { library, asTone } from './library.js';
import { serviceId, connectSong } from './client.js';
import {
  separateNotes,
  arrangeTimed,
  eventNotes,
  serializeNotes,
  pitch,
  frequency,
  label,
  timedPulses,
} from './score.js';
import { waveform, scoreTiming } from './preview.js';

import { piano } from './roll.js';
const field = (id) => document.getElementById(id);
const audio = field('audio'),
  result = field('result'),
  progress = field('progress');
const allowed = new Set();
function receiptKey(device) {
  return 'slidetag.p2.id.' + device.id;
}
// A rotating BLE address can result in a different Web Bluetooth ID.
// Other receipts may identify a song, never the tag or a write target.
function receipts(device) {
  const read = (key) => {
    try {
      const id = JSON.parse(localStorage.getItem(key));
      if (Array.isArray(id) && id.length === 16 && id.every((x) => Number.isInteger(x) && x >= 0 && x <= 255))
        return Uint8Array.from(id);
    } catch {}
  };
  const current = receiptKey(device);
  const savedId = read(current);
  const otherIds = [];
  if (!savedId) {
    try {
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith('slidetag.p2.id.') || key === current) continue;
        const id = read(key);
        if (id) otherIds.push(id);
      }
    } catch {}
  }
  return { savedId, otherIds };
}
let probedDevice, songDevice, releaseSession, idleTimer;
function sessionStatus() {
  field('songSession').hidden = !songDevice;
  field('switchTag').disabled = busy;
  field('switchTag').textContent = connection ? 'Disconnect' : 'Forget tag';
  field('linkState').textContent = songDevice
    ? 'MS01 · ' + songDevice.id.slice(-5) + (connection ? ' · Connected' : ' · Selected')
    : '';
}
function endSession() {
  clearTimeout(idleTimer);
  const active = connection;
  connection = null;
  active?.close();
  releaseSession?.();
  releaseSession = null;
  sessionStatus();
}
function forgetDevice() {
  songDevice = null;
  allowed.clear();
  probedDevice = null;
  field('probe').textContent = '';
  endSession();
}
field('switchTag').onclick = () => {
  forgetDevice();
  field('pin').value = '';
  update();
  report('Tag disconnected. Enter a PIN to choose another tag.');
};
const controls = Array.from(document.querySelectorAll('[data-action]'));
const supported =
  window.isSecureContext && Boolean(navigator.bluetooth?.requestDevice && crypto.subtle && navigator.locks);
let selected = null,
  busy = false,
  connection = null,
  pageGeneration = 0,
  fit = false,
  notes = [],
  dirty = false,
  tagPreview = false,
  clipLength = 0,
  first = 0,
  raf;
const needsSong = (action) => ['set', 'check', 'p2-save'].includes(action);
const validPin = () => isValidPin(field('pin').value);
function report(text, tone = '') {
  result.dataset.tone = tone;
  result.textContent = text;
}
function notice(text, error = false) {
  field('storage').textContent = text;
  if (error) field('storage').scrollIntoView({ block: 'nearest' });
  field('storage').dataset.error = String(error);
}
function update() {
  for (const button of controls) {
    const action = button.dataset.action;
    button.disabled =
      busy ||
      !validPin() ||
      !supported ||
      (needsSong(action) && (!selected || !fit)) ||
      (action.startsWith('p2-') && !allowed.has(action));
  }
  sessionStatus();
  field('pin').disabled = field('clear').disabled = field('workspace').inert = busy;
  for (const id of ['remember', 'midOut', 'export', 'share']) field(id).disabled = !selected;
  field('play').disabled = !selected;
  field('quickPlay').disabled = busy || !selected;
  field('ring').disabled = !fit;
}
field('pin').oninput = () => {
  if (songDevice) forgetDevice();
  update();
};
function stop() {
  audio.pause();
  cancelAnimationFrame(raf);
  field('play').textContent = '▶ Play';
  field('clock').textContent = '0.0s';
  roll.cursor(-1);
}
const roll = piano((list) => {
  notes = list;
  dirty = true;
  notice('');
  refresh();
});
function scale() {
  return Number(field('speed').value) / 100;
}
function cursor() {
  const ms = audio.currentTime * 1000,
    intro = tagPreview && field('intro').checked ? 2000 : 0;
  const cycle = clipLength + intro;
  const phase = tagPreview && cycle ? ms % cycle : ms;
  roll.cursor(phase < intro ? -1 : first + (phase - intro) * scale());
  field('clock').textContent = (ms / 1000).toFixed(1) + 's';
  if (!audio.paused) raf = requestAnimationFrame(cursor);
}
audio.onended = stop;
field('quickPlay').onclick = () => field('play').click();
audio.addEventListener('play', () => (field('quickPlay').textContent = 'Pause'));
audio.addEventListener('pause', () => (field('quickPlay').textContent = '▶ Preview'));
field('play').onclick = async () => {
  if (!audio.paused) {
    audio.pause();
    field('play').textContent = '▶ Play';
    cancelAnimationFrame(raf);
    return;
  }
  try {
    if (!audio.getAttribute('src')) {
      const timing = scoreTiming(selected.events);
      audio.src = tagPreview
        ? waveform(timedPulses(arrangeTimed(selected.events, selected.intro)), (12000 * 32768) / 1000)
        : waveform(timing.pulses, timing.seconds * 32768);
    }
    await audio.play();
    field('play').textContent = 'Pause';
    cursor();
  } catch {
    notice('Preview unavailable. Check the selected notes.', true);
  }
};
field('rewind').onclick = () => {
  audio.currentTime = 0;
  cancelAnimationFrame(raf);
  cursor();
};
field('loop').onclick = () => {
  audio.loop = !audio.loop;
  field('loop').setAttribute('aria-pressed', audio.loop);
};
function refresh() {
  stop();
  audio.removeAttribute('src');
  audio.load();
  selected = null;
  fit = false;
  const speed = scale(),
    noteGap = Number(field('noteGap').value),
    pause = Number(field('rest').value),
    intro = field('intro').checked;
  const introMs = intro ? 2000 : 0;
  first = notes[0]?.at || 0;
  const list = notes.map((n) => ({
    hz: n.hz,
    at: Math.round((n.at - first) / speed),
    end: Math.round((n.end - first) / speed),
  }));
  clipLength = list.length ? list.at(-1).end + pause : 0;
  const duration = clipLength + (list.length ? introMs : 0);
  const keys = notes.map((n) => pitch(n.hz));
  field('noteGapValue').textContent = noteGap ? noteGap + ' ms' : 'Off';
  field('noteGap').setAttribute('aria-valuetext', field('noteGapValue').textContent);
  field('gap').textContent = (pause / 1000).toFixed(2) + 's';
  field('rate').textContent = speed.toFixed(2) + '×';
  field('budget').value = Math.min(duration, 12000);
  field('budget').classList.toggle('over', duration > 12000);
  field('range').textContent = keys.length ? label(Math.min(...keys)) + ' – ' + label(Math.max(...keys)) : '';
  roll.limit(first + (12000 - introMs) * speed);
  let info = 'Draw a note or import MIDI, JSON or ZIP. Pinch to zoom.';
  let count = list.length;
  if (list.length)
    try {
      const events = serializeNotes(separateNotes(list, noteGap), clipLength);
      count = events.filter((e) => e[0]).length;
      const obj = asTone({ name: field('name').value, intro, format: 'tone-v1', events }, 'Untitled ring');
      selected = obj;
      arrangeTimed(events, intro);
      fit = true;
      info =
        duration > 12000
          ? 'Amber notes extend past the 12-second ring. Speed up or trim the end.'
          : duration < 12000
            ? 'Fits the tag. Short rings repeat for up to 12 seconds.'
            : 'Fits the 12-second ring.';
    } catch (e) {
      info = e.message;
    }
  field('stats').textContent = count + '/29 notes · ' + (duration / 1000).toFixed(2) + '/12s';
  field('fit').textContent = info;
  field('fit').dataset.error = String(notes.length > 0 && (!fit || duration > 12000));
  if (!fit) tagPreview = false;
  field('ring').setAttribute('aria-pressed', tagPreview);
  field('natural').setAttribute('aria-pressed', !tagPreview);
  update();
}
function load(item) {
  if (
    dirty &&
    notes.length &&
    !confirm('Replace the current edit? Save to your library first to keep a copy.')
  )
    return false;
  const data = eventNotes(item?.events || []);
  // Only IndexedDB drafts retain the unshortened notes. Portable files contain actual rests.
  const draft = item?.draft;
  notes = draft?.notes || data.notes;
  dirty = false;
  const pause = draft?.pause ?? data.length - (data.notes.at(-1)?.end || 0);
  field('rest').max = Math.max(1700, pause);
  field('rest').value = pause;
  field('speed').value = draft?.speed ?? 100;
  field('noteGap').value = draft?.gap ?? 0;
  field('intro').checked = !!item?.intro;
  field('name').value = item?.name || '';
  roll.load(notes);
  notice('');
  refresh();
  return true;
}
function current() {
  if (!selected) throw Error('Choose a valid selection first.');
  return {
    ...asTone({ ...selected, name: field('name').value }, 'Untitled ring'),
    draft: {
      notes: structuredClone(notes),
      speed: Number(field('speed').value),
      gap: Number(field('noteGap').value),
      pause: Number(field('rest').value),
    },
  };
}
const resetLibrary = library({
  open: load,
  current,
  stop,
  notify: (msg, error) => {
    if (!error && msg.startsWith('Saved ')) dirty = false;
    notice(msg, error);
  },
});
field('new').onclick = () => {
  if (load(null)) resetLibrary();
};
field('name').oninput = () => {
  dirty = true;
  if (selected) selected.name = field('name').value.trim() || 'Untitled ring';
};
for (const id of ['speed', 'rest', 'noteGap', 'intro'])
  field(id).oninput = () => {
    dirty = true;
    refresh();
  };
for (const id of ['natural', 'ring'])
  field(id).onclick = () => {
    tagPreview = id === 'ring';
    refresh();
  };
for (const id of ['lower', 'higher'])
  field(id).onclick = () => {
    const delta = id === 'higher' ? 1 : -1;
    if (notes.some((n) => pitch(n.hz) + delta < 56 || pitch(n.hz) + delta > 107))
      return notice('The next semitone is outside the tag range.', true);
    roll.transform((n) => ({ ...n, hz: frequency(pitch(n.hz) + delta) }));
  };
function rememberTag(device, action) {
  try {
    const key = 'slidetag.ring.last.' + device.id;
    const verb =
      action === 'set'
        ? 'Tried'
        : action === 'p2-save'
          ? 'Saved'
          : action === 'restore'
            ? 'Tried preset'
            : 'Cleared';
    localStorage.setItem(
      key,
      JSON.stringify({ name: needsSong(action) ? selected.name : 'Stock ring', verb, date: Date.now() }),
    );
    showHistory();
  } catch {}
}
function showHistory() {
  try {
    const recent = Object.keys(localStorage)
      .filter((k) => k.startsWith('slidetag.ring.last.'))
      .map((k) => ({ ...JSON.parse(localStorage.getItem(k)), tag: k.slice(-5) }))
      .sort((a, b) => b.date - a.date);
    field('history').textContent = recent
      .slice(0, 5)
      .map(
        (o) => o.verb + ' · ' + o.name + ' · MS01 ' + o.tag + ' · ' + new Date(o.date).toLocaleDateString(),
      )
      .join('\n');
  } catch {}
}
field('clear').onclick = () => {
  forgetDevice();
  field('pin').value = '';
  update();
  report('PIN cleared.');
};
async function run(action) {
  if (!validPin() || busy || (needsSong(action) && !selected) || !supported) return;
  const epoch = pageGeneration;
  const writing = action.startsWith('p2-');
  if (
    writing &&
    (!allowed.has(action) ||
      !confirm(
        (action.endsWith('-save') ? 'Save the selected song' : 'Clear the saved song') +
          ' on this tag? This can use one permanent slot. Keep the tag powered.',
      ))
  )
    return;
  clearTimeout(idleTimer);
  allowed.clear();
  const probing = action === 'inspect-storage';
  field('probe').textContent = '';
  const notify = (message, tone = '') => {
    report(message, tone);
    if (probing) field('probe').textContent = message;
  };
  busy = true;
  update();
  stop();
  progress.hidden = true;
  if (!songDevice) notify('Choose the MS01 display. Close any other Bluetooth session.');
  try {
    const device =
      songDevice ??
      (await navigator.bluetooth.requestDevice({
        filters: [{ namePrefix: 'MS01' }],
        optionalServices: [serviceId],
      }));
    if (epoch !== pageGeneration) return;
    if (writing && (!device.id || device.id !== probedDevice))
      throw Error('Select the same tag you inspected.');
    notify('Pairing with the tag…');
    if (!device.id || device.name !== 'MS01') throw Error('Choose the MS01 display.');
    songDevice = device;
    if (!connection) {
      const active = await connectSong(device, {
        onClose: () => {
          if (!busy && connection) endSession();
        },
      });
      if (epoch !== pageGeneration) {
        active.close();
        return;
      }
      connection = active;
    }
    sessionStatus();
    const answer = await connection.run(
      field('pin').value,
      {
        ...selected,

        intro: field('intro').checked,
      },
      {
        ...(probing ? receipts(device) : {}),
        action: probing ? 'inspect-p2' : action,
        progress: (done, total) => {
          if (probing) {
            notify('Checking storage · ' + done + ' of ' + total + ' pages');
            return;
          }
          progress.max = total;
          progress.value = done;
          progress.hidden = false;
          notify(done < total ? 'Sending ' + done + ' of ' + total + ' bytes…' : 'Confirming the new song…');
        },
      },
    );
    if (['set', 'p2-save', 'p2-clear', 'restore'].includes(action)) rememberTag(device, action);
    if (probing) {
      const [a, b] = answer.blank;
      const p2Layout =
        answer.slot === 'A' &&
        answer.capacityMiB === 1 &&
        answer.start === 0x4000 &&
        answer.length === 459228;
      let status = '';
      if (!p2Layout || !device.id)
        throw Error('Expected a P2 tag on the tested storage layout. Saving is disabled.');
      {
        const legacy = answer.occupied.filter((i) => i < 2);
        const used = answer.occupied.filter((i) => i >= 2);
        if (b === 16 && legacy.length !== 1 && used.every((i, j) => i === j + 2)) {
          probedDevice = device.id;
          const remaining = 14 - used.length;
          status =
            remaining > 1
              ? remaining + ' of 14 slots available, including one for clearing.'
              : remaining === 1
                ? 'One slot left for clearing only.'
                : 'No slots left. You can still try rings until restart.';
          if (remaining > 1) allowed.add('p2-save');
          if (remaining && used.length) allowed.add('p2-clear');
        } else status = ' Unexpected page layout. Writes disabled.';
        if (answer.savedMatch !== undefined)
          status += answer.savedMatch
            ? ' Last saved ring confirmed.'
            : ' Last saved ring differs from active ring.';
        else if (answer.otherMatch !== undefined)
          status += answer.otherMatch
            ? ' Active ring matches a P2 save under another Bluetooth ID in this browser.'
            : ' No save for this Bluetooth ID. Other P2 saves in this browser did not match.';
        else if (used.length)
          status += ' No saved ring identifier in this browser. Use Check song with the original selection.';
      }
      notify(
        status + (answer.preset ? ' Stock ring active.' : '') + ' No changes made.',
        allowed.size ? 'good' : 'warning',
      );
    } else if (writing) {
      let saved = true;
      try {
        if (answer.id) localStorage.setItem(receiptKey(device), JSON.stringify([...answer.id]));
        else localStorage.removeItem(receiptKey(device));
      } catch {
        saved = false;
      }
      notify(
        'Saved and verified. ' +
          (saved
            ? 'After restart use Check tag storage without sending again.'
            : 'Browser storage unavailable. Keep the same selection and use Check song after restart.'),
        'good',
      );
    } else if (action === 'set')
      notify('Trying ' + selected.name + '. This choice lasts until restart.', 'good');
    else if (action === 'restore') notify('Confirmed. The built-in preset is selected.', 'good');
    else {
      const name = action === 'check' ? 'these notes' : 'the built-in preset';
      notify(
        answer.match
          ? 'The receiver confirms ' + name + '.'
          : 'The receiver did not confirm ' + name + '. No melody was changed.',
        answer.match ? 'good' : 'warning',
      );
    }
  } catch (e) {
    forgetDevice();
    if (e.name === 'NotFoundError') notify('No receiver selected or the display service was unavailable.');
    else if (probing && e.message === 'Session expired or disconnected')
      notify('Check that P2 is installed and the PIN is correct.', 'warning');
    else notify(e.message || 'The chime session ended.', 'warning');
  } finally {
    busy = false;
    if (connection && songDevice?.gatt.connected && document.visibilityState === 'visible') {
      idleTimer = setTimeout(endSession, 30000);
    } else endSession();
    progress.hidden = true;
    update();
  }
}
for (const button of controls)
  button.onclick = async (event) => {
    if (!event.isTrusted || button.disabled || busy) return;
    try {
      // Keep the firmware lock until the idle link closes. Every operation
      // still starts a fresh PIN exchange, including a save after inspection.
      if (releaseSession && connection) {
        if (document.visibilityState === 'visible') await run(button.dataset.action);
        return;
      }
      await navigator.locks.request('slidetag-dfu', { ifAvailable: true }, async (lock) => {
        if (!lock)
          return report('A song or firmware session is open. Finish it before connecting.', 'warning');
        if (document.visibilityState !== 'visible') return;
        await run(button.dataset.action);
        if (connection)
          await new Promise((resolve) => {
            releaseSession = resolve;
          });
      });
    } catch {
      report('This browser could not reserve the Bluetooth session.', 'warning');
    }
  };
document.addEventListener('visibilitychange', () => {
  if (document.hidden && !busy) endSession();
});
addEventListener('pagehide', () => {
  pageGeneration++;
  forgetDevice();
  field('pin').value = '';
  audio.pause();
  update();
});
load(null);
showHistory();
report(
  supported
    ? 'Enter your PIN to check tag storage.'
    : 'Use Android Chrome for Bluetooth. You can edit and export here.',
);
