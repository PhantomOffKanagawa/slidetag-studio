import { isValidPin } from './pin.js';
import { encodeScore, serviceId, connectSong } from './client.js';
import { arrangeTimed, eventNotes, serializeNotes, midiSongs, timedPulses } from './score.js';
import { waveform, scoreTiming } from './preview.js';

import { piano } from './roll.js';
const field = (id) => document.getElementById(id);
const choice = field('choice'),
  audio = field('audio'),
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
let probedDevice;
const controls = Array.from(document.querySelectorAll('[data-action]'));
const bookmark = 'slidetag.ring.selection.v1';
let selected = null,
  favorite = null,
  busy = false,
  connection = null,
  pageGeneration = 0;
let pendingEdit = false,
  fit = true,
  melody = true;
const loadRoll = piano(
  (obj) => show(normalized('My edit', obj), true),
  () => {
    pendingEdit = true;
    audio.pause();
    report('Choose Use edit to send this melody.');
    update();
  },
);
const supported =
  window.isSecureContext && Boolean(navigator.bluetooth?.requestDevice && crypto.subtle && navigator.locks);
function report(text, tone = '') {
  result.dataset.tone = tone;
  result.textContent = text;
}
const needsSong = (action) => ['set', 'check', 'p2-save'].includes(action);
function update() {
  for (const button of controls) {
    button.disabled =
      busy ||
      !validPin() ||
      !supported ||
      (needsSong(button.dataset.action) && (!selected || pendingEdit || !fit)) ||
      (button.dataset.action.startsWith('p2-') && !allowed.has(button.dataset.action));
  }
  for (const f of ['file', 'pin', 'choice', 'voice', 'intro', 'rest']) field(f).disabled = busy;
  field('rest').disabled = busy || pendingEdit || !selected;
  field('editor').inert = busy;
  field('advanced').inert = busy;
  field('remember').disabled = busy || !selected || pendingEdit;
  field('forget').disabled = busy || !favorite;
  field('clear').disabled = busy;
}
function validPin() {
  return isValidPin(field('pin').value);
}
field('pin').oninput = update;
function normalized(name, obj) {
  encodeScore(obj);
  const title = String(name || 'Imported tune')
    .trim()
    .slice(0, 80);
  return { name: title || 'Imported tune', events: obj.events, format: 'tone-v1' };
}
function describe() {
  field('storage').textContent = favorite
    ? 'Saved in this browser · ' + favorite.name
    : 'Remember stores the song and playback settings in this browser.';
}
function preview() {
  if (!selected) return;
  const intro = field('intro').checked;
  const timing = scoreTiming(selected.events);
  let pulses,
    reason = '';
  try {
    if (selected.events.length > 127) throw Error('Use up to 127 events.');
    pulses = timedPulses(arrangeTimed(selected.events, intro));
  } catch (e) {
    reason = e.message;
  }
  fit = !reason;
  if (!pulses) melody = true;
  field('ring').disabled = !pulses;
  field('natural').setAttribute('aria-pressed', String(melody));
  field('ring').setAttribute('aria-pressed', String(!melody));
  field('preview').textContent = melody ? 'Melody preview' : '12 s ring preview';
  field('fit').dataset.error = String(!fit);
  field('fit').textContent =
    reason ||
    (timing.seconds + (intro ? 2 : 0) > 12
      ? 'The 12 s ring will end before this song finishes.'
      : 'Short songs repeat until the ring ends.');
  audio.pause();
  audio.src = melody ? waveform(timing.pulses, timing.seconds * 32768) : waveform(pulses, 12 * 32768);
  update();
}
field('ring').onclick = () => {
  melody = false;
  preview();
};
field('natural').onclick = () => {
  melody = true;
  preview();
};
field('rest').onchange = () => {
  try {
    const ms = field('rest').valueAsNumber;
    if (!Number.isInteger(ms) || ms < 0 || ms > 1700 || (ms > 0 && ms < 10))
      throw Error('Use 0 or 10–1700 ms.');
    const { notes } = eventNotes(selected.events);
    const events = serializeNotes(notes, notes.at(-1).end + ms);
    melody = false;
    show(normalized(selected.name, { format: 'tone-v1', events }));
  } catch (e) {
    report(e.message, 'warning');
    field('rest').value = tail(selected.events);
  }
};
function tail(events) {
  const { notes, length } = eventNotes(events);
  return length - notes.at(-1).end;
}
field('intro').onchange = () => {
  melody = false;
  preview();
};
function show(track, keep = false) {
  audio.pause();
  if (track === undefined) throw Error('Choose a song first.');
  choice.hidden = false;
  choice.textContent = track.name;
  audio.hidden = false;
  selected = track;
  field('rest').value = tail(track.events);
  const notes = track.events.filter((e) => e[0]).length;
  const timing = scoreTiming(track.events);
  field('stats').textContent = notes + ' notes · ' + timing.seconds.toFixed(1) + ' s input';
  pendingEdit = false;
  loadRoll(track.events, keep);
  preview();
  report(supported ? '' : 'Web Bluetooth is unavailable here. You can still listen and save a song.');
  update();
}
let voices = [];
field('voice').onchange = () => show(voices[Number(field('voice').value)]);
field('file').onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f || busy) return;
  busy = true;
  update();
  try {
    field('voice').hidden = field('imported').hidden = true;
    if (/\.mid(i)?$/i.test(f.name)) {
      if (f.size > 1048576) throw Error('Choose a MIDI file up to 1 MB.');
      voices = midiSongs(new Uint8Array(await f.arrayBuffer()));
      field('voice').replaceChildren(...voices.map((t, i) => new Option(t.name, i)));
      field('voice').hidden = false;
      field('imported').hidden = false;
      field('imported').textContent =
        'MIDI · Choose a track. Uses its top voice, folding pitches into range and taking up to 29 notes or 16 s.';
      show(voices[0]);
      return;
    }
    if (f.size > 16384) throw Error('Choose a tone-v1 JSON file up to 16 KiB.');
    const input = JSON.parse(await f.text());
    show(normalized(f.name.replace(/\.json$/i, ''), input));
  } catch (error) {
    selected = null;
    loadRoll([]);
    choice.hidden = audio.hidden = true;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    field('stats').textContent = 'No song selected';
    field('preview').textContent = '';
    report(
      /\.mid(i)?$/i.test(f.name)
        ? error.message
        : 'Choose a valid tone-v1 JSON file up to 16 KiB with 1–29 notes and up to 16 seconds.',
      'warning',
    );
  } finally {
    busy = false;
    update();
  }
};
field('remember').onclick = () => {
  if (!selected) return;
  try {
    localStorage.setItem(
      bookmark,
      JSON.stringify({
        name: selected.name,
        format: 'tone-v1',
        events: selected.events,
        intro: field('intro').checked,
      }),
    );
    favorite = selected;
    describe();
  } catch {
    field('storage').textContent = 'This browser cannot save the song. Keep the original notes file.';
  }
  update();
};
field('forget').onclick = () => {
  try {
    localStorage.removeItem(bookmark);
    favorite = null;
    describe();
  } catch {
    field('storage').textContent = 'This browser did not allow removal.';
  }
  update();
};
field('clear').onclick = () => {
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
  allowed.clear();
  const probing = action === 'inspect-storage';
  field('probe').textContent = '';
  const notify = (message, tone = '') => {
    report(message, tone);
    if (probing) field('probe').textContent = message;
  };
  busy = true;
  update();
  audio.pause();
  progress.hidden = true;
  notify('Choose the MS01 display. Close any other Bluetooth session.');
  try {
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: 'MS01' }],
      optionalServices: [serviceId],
    });
    if (epoch !== pageGeneration) return;
    if (writing && (!device.id || device.id !== probedDevice))
      throw Error('Select the same tag you inspected.');
    notify('Pairing with the tag…');
    connection = await connectSong(device);
    if (epoch !== pageGeneration) return;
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
    if (e.name === 'NotFoundError') notify('No receiver selected or the display service was unavailable.');
    else if (probing && e.message === 'Session expired or disconnected')
      notify('Check that P2 is installed and the PIN is correct.', 'warning');
    else notify(e.message || 'The chime session ended.', 'warning');
  } finally {
    connection?.close();
    connection = null;
    busy = false;
    progress.hidden = true;
    update();
  }
}
for (const button of controls)
  button.onclick = async (event) => {
    if (!event.isTrusted || button.disabled || busy) return;
    try {
      await navigator.locks.request('slidetag-dfu', { ifAvailable: true }, async (lock) => {
        if (!lock)
          return report('A song or firmware session is open. Finish it before connecting.', 'warning');
        if (document.visibilityState !== 'visible') return;
        await run(button.dataset.action);
      });
    } catch {
      report('This browser could not reserve the Bluetooth session.', 'warning');
    }
  };
addEventListener('pagehide', () => {
  allowed.clear();
  probedDevice = null;
  pageGeneration++;
  connection?.close();
  field('pin').value = '';
  audio.pause();
  update();
});
try {
  const saved = JSON.parse(localStorage.getItem(bookmark));
  if (saved) {
    favorite = normalized(saved.name, saved);
    field('intro').checked = saved.intro === true;
  }
} catch {}
describe();
if (favorite) show(favorite);
else {
  loadRoll([]);
  field('stats').textContent = 'No ring selected';
  field('preview').textContent = '';
  report(
    supported
      ? 'Choose a ring to try, or check storage with your PIN.'
      : 'Use Android Chrome for Bluetooth. You can edit and export here.',
  );
  update();
}
