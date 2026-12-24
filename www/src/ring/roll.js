import { scoreTiming, waveform } from './preview.js';
import { encodeScore } from './client.js';
import { eventNotes, serializeNotes } from './score.js';

export function piano(onUse, dirty) {
  const el = (id) => document.getElementById(id),
    canvas = el('roll'),
    ctx = canvas.getContext('2d'),
    slide = el('scroll');
  let notes = [],
    length = 0,
    tempo = 120,
    low = 60,
    drag = null,
    history = [];
  let selected = null;
  const player = new Audio();
  const sample = new Audio();
  function hear(hz) {
    const { pulses, seconds } = scoreTiming([[hz, 140]]);
    sample.src = waveform(pulses, seconds * 32768);
    sample.play().catch(() => {});
  }
  function stop() {
    sample.pause();
    player.pause();
    el('listen').textContent = '▶ Play edit';
  }
  player.onended = stop;
  addEventListener('pagehide', stop);
  el('audio').addEventListener('play', stop);
  const row = 20,
    rows = 17,
    left = 40,
    top = 26;
  const pitch = (f) => Math.round(69 + 12 * Math.log2(f / 440));
  const tone = (m) => Math.round(440 * 2 ** ((m - 69) / 12));
  const name = (m) => 'C C♯ D D♯ E F F♯ G G♯ A A♯ B'.split(' ')[m % 12] + (Math.floor(m / 12) - 1);
  const step = () => 60000 / tempo / Number(el('snap').value);
  function msg(s, error = false) {
    el('draft').textContent = s;
    el('draft').dataset.error = String(error);
  }
  function remember() {
    history.push(structuredClone({ notes, length, tempo }));
    if (history.length > 50) history.shift();
  }
  function draw() {
    const w = canvas.clientWidth;
    if (!w) return;
    const scale = Math.min(devicePixelRatio, 3);
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(366 * scale);
    ctx.scale(scale, scale);
    const unit = (w - left) / 16,
      from = Number(slide.value),
      snap = Number(el('snap').value);
    ctx.fillStyle = '#10292d';
    ctx.fillRect(0, 0, w, 366);
    ctx.font = '12px system-ui';
    for (let i = 0; i < rows; i++) {
      const m = low + rows - 1 - i,
        y = top + row * i;
      ctx.fillStyle = name(m).includes('♯') ? '#131a1d' : '#202a30';
      ctx.fillRect(0, y, w, row - 1);
      ctx.fillStyle = '#afc6cc';
      ctx.fillText(name(m), 5, y + 14);
    }
    for (let i = 0; i <= 16; i++) {
      const x = left + i * unit,
        n = from + i;
      ctx.fillStyle = n % snap ? '#2e373a' : '#52656d';
      ctx.fillRect(x, top, 1, 340);
      if (n % snap === 0) {
        ctx.fillStyle = 'white';
        ctx.fillText(String(1 + n / snap), x + 3, 18);
      }
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, w - left, 340);
    ctx.clip();
    for (const n of [...notes, ...(drag ? [candidate()] : [])]) {
      const x = left + (n.at / step() - from) * unit,
        y = top + (low + rows - 1 - pitch(n.hz)) * row;
      ctx.fillStyle = n.preview || n === selected ? '#ffb050' : '#45b5c4';
      ctx.beginPath();
      ctx.roundRect(x + 1, y + 1, Math.max(3, ((n.end - n.at) * unit) / step() - 2), 17, 4);
      ctx.fill();
    }
    ctx.restore();
    el('selection').hidden = !selected;
    if (selected)
      el('noteLabel').textContent = name(pitch(selected.hz)) + ' · ' + (selected.end - selected.at) + ' ms';
    el('undo').disabled = !history.length;
  }
  function stats() {
    slide.max = Math.max(0, Math.ceil(16000 / step()) - 16);
    msg(
      notes.length +
        ' / 29 notes · ' +
        (length / 1000).toFixed(2) +
        ' s · ' +
        name(low) +
        ' to ' +
        name(low + 16),
    );
    draw();
  }
  function candidate() {
    if (drag.note) {
      const at = drag.note.at + Math.round((drag.stop - drag.start) * step());
      return {
        at,
        end: at + drag.note.end - drag.note.at,
        hz: drag.pitch === drag.initial ? drag.note.hz : tone(drag.pitch),
        preview: true,
      };
    }
    return {
      hz: tone(drag.pitch),
      at: Math.round(Math.min(drag.start, drag.stop) * step()),
      end: Math.min(16000, Math.round((Math.max(drag.start, drag.stop) + 1) * step())),
      preview: true,
    };
  }
  function coord(e) {
    const r = canvas.getBoundingClientRect(),
      a = ((e.clientX - r.left - left) * 16) / (r.width - left);
    return {
      time: (Number(slide.value) + a) * step(),
      beat: Number(slide.value) + Math.min(15, Math.max(0, Math.floor(a))),
      pitch: low + 16 - Math.floor((e.clientY - r.top - top) / row),
      valid: a >= 0,
    };
  }
  canvas.onpointerdown = (e) => {
    const at = coord(e);
    if (drag || !at.valid || at.pitch < low || at.pitch > low + 16) return;
    const note = notes.find((n) => at.time >= n.at && at.time < n.end && pitch(n.hz) === at.pitch);
    drag = { note, initial: at.pitch, start: at.beat, stop: at.beat, pitch: at.pitch, id: e.pointerId };
    canvas.setPointerCapture(e.pointerId);
    draw();
  };
  canvas.onpointermove = (e) => {
    if (drag?.id === e.pointerId) {
      drag.stop = coord(e).beat;
      if (drag.note) drag.pitch = Math.max(low, Math.min(low + 16, coord(e).pitch));
      draw();
    }
  };
  canvas.onpointercancel = () => {
    drag = null;
    draw();
  };
  canvas.onpointerup = (e) => {
    if (drag?.id !== e.pointerId) return;
    drag.stop = coord(e).beat;
    const n = candidate(),
      old = drag.note;
    drag = null;
    delete n.preview;
    if (old && old.at === n.at && old.hz === n.hz) {
      selected = old;
      stop();
      hear(old.hz);
      stats();
      return;
    }
    change(old, n);
  };
  function change(old, n) {
    const next = notes.filter((k) => k !== old);
    if (n) {
      if (old && n.end !== old.end && n.at === old.at && n.end > old.end) {
        const following = notes[notes.indexOf(old) + 1];
        if (following && following.at > old.end) n.end = Math.min(n.end, following.at);
      }
      if (next.length >= 29 || n.at < 0 || n.end > 16000 || n.end - n.at < 10 || n.hz < 200 || n.hz > 4000) {
        draw();
        return msg('Keep within 29 notes, 16 seconds and the available pitch range.', true);
      }
      if (next.some((k) => k.end > n.at && k.at < n.end)) {
        draw();
        return msg('That time is occupied. Move or shorten the other note first.', true);
      }
      next.push(n);
    }
    const tail = length - (notes.at(-1)?.end || 0);
    const duration = next.length ? Math.max(...next.map((k) => k.end)) + tail : 0;
    if (duration > 16000) {
      draw();
      return msg('Shorten the song or reduce its loop pause.', true);
    }
    remember();
    stop();
    selected = n;
    if (n) hear(n.hz);
    notes = next.sort((a, b) => a.at - b.at);
    length = duration;
    dirty();
    stats();
  }
  for (const [id, delta] of [
    ['lower', -1],
    ['raise', 1],
  ])
    el(id).onclick = () => {
      if (selected) change(selected, { ...selected, hz: tone(pitch(selected.hz) + delta) });
    };
  for (const [id, delta] of [
    ['shorten', -1],
    ['lengthen', 1],
  ])
    el(id).onclick = () => {
      if (selected)
        change(selected, {
          ...selected,
          end: Math.max(selected.at + 50, selected.end + Math.round(step()) * delta),
        });
    };
  el('remove').onclick = () => {
    if (selected) change(selected, null);
  };
  el('copy').onclick = () => {
    if (selected) change(null, { ...selected, at: selected.end, end: 2 * selected.end - selected.at });
  };
  el('listen').onclick = async () => {
    if (!player.paused) return stop();
    try {
      if (!notes.length) throw Error('Add a note to hear your melody.');
      const { pulses, seconds } = scoreTiming(serializeNotes(notes, length));
      el('audio').pause();
      player.src = waveform(pulses, seconds * 32768);
      await player.play();
      el('listen').textContent = '■ Stop';
    } catch (e) {
      msg(e.message, true);
    }
  };
  slide.oninput = stats;
  el('snap').onchange = () => {
    slide.value = 0;
    stats();
  };
  el('up').onclick = () => {
    low = Math.min(91, low + 12);
    stats();
  };
  el('down').onclick = () => {
    low = Math.max(56, low - 12);
    stats();
  };
  el('clearRoll').onclick = () => {
    remember();
    stop();
    selected = null;
    notes = [];
    length = 0;
    slide.value = 0;
    dirty();
    stats();
  };
  el('undo').onclick = () => {
    if (history.length) {
      stop();
      selected = null;
      ({ notes, length, tempo } = history.pop());
      el('bpm').value = tempo;
      dirty();
      stats();
    }
  };
  el('bpm').onchange = (e) => {
    const value = Number(e.target.value);
    if (
      value < 50 ||
      value > 240 ||
      !Number.isInteger(value) ||
      Math.round((length * tempo) / value) > 16000
    ) {
      e.target.value = tempo;
      return msg('Use 50–240 BPM and keep the melody within 16 seconds.', true);
    }
    remember();
    stop();
    const scale = (x) => Math.round((x * tempo) / value);
    for (const n of notes) {
      n.at = scale(n.at);
      n.end = scale(n.end);
    }
    length = scale(length);
    tempo = value;
    dirty();
    stats();
  };
  for (const action of ['apply', 'export'])
    el(action).onclick = () => {
      try {
        if (!notes.length) throw Error('Draw some notes first.');
        const score = { format: 'tone-v1', events: serializeNotes(notes, length) };
        encodeScore(score);
        if (action === 'apply') {
          onUse(score);
          msg('Edit selected. Press play to listen.');
          return;
        }
        const a = document.createElement('a');
        a.download = 'SlideTag-melody.json';
        a.href = URL.createObjectURL(new Blob([JSON.stringify(score)], { type: 'application/json' }));
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      } catch (e) {
        msg(e.message, true);
      }
    };
  new ResizeObserver(draw).observe(canvas);
  el('editor').ontoggle = () => {
    if (!el('editor').open) stop();
    draw();
  };
  return (events, keep = false) => {
    stop();
    selected = null;
    if (!keep) {
      ({ notes, length } = eventNotes(events));
      tempo = 120;
      el('bpm').value = tempo;
      history = [];
      slide.value = 0;
      low = notes.length ? Math.min(91, Math.max(56, Math.min(...notes.map((n) => pitch(n.hz))) - 1)) : 60;
    }
    stats();
  };
}
