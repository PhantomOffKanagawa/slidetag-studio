import { uploadSound, validateSound } from './ble.js';
import { createPrototype } from './prototype.js';
import { convert, mixChannels } from './convert.js';

const $ = (id) => document.getElementById(id);
const key = 'sound-sim-v1';
let store, ctx, osc, url;
let uploading = false;
function deviceControls() {
  let error = '';
  try {
    validateSound(score);
  } catch (e) {
    error = e.message;
  }
  const available = !!navigator.bluetooth?.requestDevice;
  $('compatibility').textContent =
    error ||
    (available
      ? 'Fits the device limit of 32 audible notes.'
      : 'Web Bluetooth is unavailable. Use a compatible browser over HTTPS.');
  $('upload').disabled = uploading || !available || !!error;
}
$('upload').onclick = async () => {
  if (uploading || $('upload').disabled) return;
  uploading = true;
  $('file').disabled = $('preset').disabled = true;
  deviceControls();
  $('transfer').textContent = 'Choose your development device. Keep it nearby until the save is confirmed.';
  try {
    await uploadSound(score);
    $('transfer').textContent = 'Device confirmed the saved sound.';
  } catch (e) {
    $('transfer').textContent = e.name === 'NotFoundError' ? 'No compatible device selected.' : e.message;
  } finally {
    uploading = false;
    $('file').disabled = $('preset').disabled = false;
    deviceControls();
  }
};
let score = [
  [523, 160],
  [659, 160],
  [784, 320],
];
function show(message) {
  deviceControls();
  $('status').textContent = message;
  $('saved').disabled = !$('source').value || !store;
  $('export').disabled = $('play').disabled = !score.length;
  $('save').disabled = $('cut').disabled = !store || !score.length;
  $('plot').replaceChildren(
    ...score.map(([hz, ms]) => {
      const bar = document.createElement('i');
      bar.style.flex = String(ms);
      bar.style.height = hz ? Math.round(10 + (85 * Math.log(hz / 200)) / Math.log(20)) + '%' : '0';
      return bar;
    }),
  );
  $('info').textContent = score.length
    ? score.length + ' events · ' + score.reduce((n, [, ms]) => n + ms, 0) + ' ms'
    : '';
}
function play(notes) {
  $('original').pause();
  osc?.stop();
  ctx ??= new AudioContext();
  ctx.resume();
  osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.connect(gain).connect(ctx.destination);
  osc.type = 'square';
  let t = ctx.currentTime;
  osc.start(t);
  for (const [hz, ms] of notes) {
    osc.frequency.setValueAtTime(hz, t);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(hz ? 0.045 : 0, t + 0.003);
    t += ms / 1000;
    gain.gain.setValueAtTime(hz ? 0.045 : 0, t - 0.003);
    gain.gain.linearRampToValueAtTime(0, t);
  }
  osc.stop(t);
}
async function load(source, preset) {
  $('file').disabled = $('preset').disabled = true;
  osc?.stop();
  $('original').pause();
  $('original').hidden = true;
  if (url) URL.revokeObjectURL(url);
  $('transfer').textContent = '';
  score = [];
  show('Converting…');
  try {
    const blob = await source;
    if (blob.size > 4 * 1024 * 1024) throw Error('Choose a clip under 4 MB.');
    const buffer = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await blob.arrayBuffer());
    const events = preset ? JSON.parse(preset) : convert(mixChannels(buffer), buffer.sampleRate);
    score = events;
    $('original').src = url = URL.createObjectURL(blob);
    $('original').hidden = false;
    show(buffer.duration > 16 ? 'Buzzer preview uses the first 16 seconds.' : 'Ready to preview.');
  } catch (e) {
    show(e.message);
  } finally {
    $('file').disabled = $('preset').disabled = false;
  }
}
$('file').onchange = () => {
  if ($('file').files.length) {
    $('preset').value = '';
    load($('file').files[0]);
  }
};
$('preset').hidden = $('preset').options.length < 2;
$('preset').onchange = () => {
  const path = $('preset').value;
  if (path) {
    $('file').value = '';
    load(
      fetch(path, { cache: 'no-store' }).then((r) => r.blob()),
      $('preset').selectedOptions[0].dataset.events,
    );
  }
};
$('original').onplay = () => osc?.stop();
$('export').onclick = () => {
  const file = new Blob([JSON.stringify({ format: 'tone-v1', events: score }, null, 2)], {
    type: 'application/json',
  });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = 'buzzer-score.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
};
$('play').onclick = () => play(score);
$('saved').onclick = () => play(store.ring(Number($('source').value)));
$('stop').onclick = () => osc?.stop();
function save(interrupt) {
  try {
    store.save(score, interrupt);
    localStorage.setItem(key, JSON.stringify(store.snapshot()));
    show(
      interrupt
        ? store.read().length
          ? 'Interrupted. Previous sound retained.'
          : 'Interrupted. No saved sound.'
        : 'Saved in this browser. Readback and playback verified.',
    );
  } catch (e) {
    show(e.message);
  }
}
$('cut').onclick = () => save(true);
$('save').onclick = () => save(false);
show('Loading simulator…');
try {
  store = await createPrototype(
    await (await fetch('src/sound/prototype.wasm')).arrayBuffer(),
    JSON.parse(localStorage.getItem(key)),
  );
  show(store.read().length ? 'Saved sound loaded.' : 'No sound saved yet.');
} catch (e) {
  show('Simulator unavailable. ' + e.message);
}
