// Same integer rules as timed.h. The firmware makes the final decision.
export function arrangeTimed(events, intro = false) {
  const notes = intro
    ? [
        [3800, 300, 30],
        [3800, 300, 30],
        [3800, 300, 1040],
      ]
    : [];

  for (const [hz, ms] of events) {
    if (hz) notes.push([hz, ms, 0]);
    else notes.at(-1)[2] += ms;
  }
  if (notes.length < 4 || notes.reduce((s, n) => s + n[1] + n[2], 0) < 1000)
    throw Error('Use at least four notes and one second including the intro.');
  for (const [, gate, gap] of notes) {
    if (gate + gap < 50) throw Error('Use at least 50 ms between notes.');
  }
  for (const unit of [(x) => x, (x) => Math.floor((x * 32768) / 1000)]) {
    const window = unit(2000);
    for (let i = 0; i < notes.length; i++) {
      for (const fall of [false, true]) {
        let elapsed = fall ? -unit(notes[i][1]) : 0,
          sum = 0;
        for (let j = i; elapsed < window; j++) {
          const [, g, r] = notes[j % notes.length];
          if (elapsed >= 0) sum += Math.min(window - elapsed, unit(g));
          elapsed += unit(g + r);
        }
        if (sum < unit(300))
          throw Error('Too much silence for a locator ring. Shorten rests or lengthen notes.');
      }
    }
  }
  return notes;
}
export function timedPulses(notes) {
  const ticks = (ms) => Math.floor((ms * 32768) / 1000),
    end = ticks(12000);
  const pulses = [],
    repeat = notes.reduce((s, [, on, off]) => s + on + off, 0) < 12000;
  for (let t = 0, i = 0; t < end && (repeat || i < notes.length); i++) {
    const [hz, g, r] = notes[i % notes.length];
    pulses.push([t, Math.min(t + ticks(g), end), Math.floor(1000000 / hz)]);
    t += ticks(g + r);
  }
  return pulses;
}
export function eventNotes(events) {
  let at = 0,
    notes = [];
  for (const [hz, ms] of events) {
    if (hz) notes.push({ at, hz, end: at + ms });
    at += ms;
  }
  return { notes, length: at };
}
export function serializeNotes(notes, length) {
  const events = [];
  function emit(f, t) {
    while (t > 1000) {
      const chunk = Math.min(1000, t - (f ? 50 : 10));
      events.push([f, chunk]);
      t -= chunk;
    }
    if (t >= 10) events.push([f, t]);
    else if (t > 0) events.at(-1)[1] += t;
  }
  const start = notes[0]?.at || 0;
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i],
      next = notes[i + 1]?.at ?? length;
    const duration = Math.min(next, n.end) - n.at;
    if (duration < 10) throw Error('These notes overlap. Move them apart.');
    emit(n.hz, duration);
    emit(0, next - n.at - duration);
  }
  if (length - start > 16000 || events.filter(([f]) => f).length > 29 || events.length > 127)
    throw Error('Use up to 29 notes in 16 seconds.');
  return events;
}
// Standard MIDI type 0/1. Tempo is global. Extract one monophonic voice.
export function midiSongs(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 0,
    limit = bytes.length;
  const fail = () => {
    throw Error('Choose a valid type 0 or 1 MIDI file with beat-based timing.');
  };
  function num(n) {
    if (p + n > limit) fail();
    let x = 0;
    while (n--) x = x * 256 + bytes[p++];
    return x;
  }
  function variable() {
    let x = 0;
    for (let i = 0; i < 4; i++) {
      const b = num(1);
      x = x * 128 + (b & 127);
      if (b < 128) return x;
    }
    fail();
  }
  if (view.byteLength < 14 || num(4) !== 0x4d546864 || num(4) !== 6 || num(2) > 1) fail();
  const count = num(2),
    ppq = num(2);
  if (count > 128 || !count || !ppq || ppq >= 32768) fail();
  const tempos = [{ t: 0, rate: 500000 }],
    parts = [];
  for (let track = 1; track <= count; track++) {
    if (num(4) !== 0x4d54726b) fail();
    const size = num(4);
    limit = p + size;
    if (limit > bytes.length) fail();
    let t = 0,
      running = 0,
      title = '';
    const voices = new Map(),
      active = new Map();
    while (p < limit) {
      t += variable();
      let status = bytes[p] >= 128 ? num(1) : running;
      if (status < 128) fail();
      if (status >= 240) {
        running = 0;
        if (![255, 240, 247].includes(status)) fail();
        const type = status === 255 ? num(1) : -1,
          n = variable();
        if (p + n > limit) fail();
        if (type === 81 && n === 3) {
          const rate = num(3);
          if (!rate) fail();
          tempos.push({ t, rate });
          continue;
        }
        if (type === 3) title = new TextDecoder().decode(bytes.slice(p, p + Math.min(40, n)));
        p += n;
        continue;
      }
      running = status;
      const cmd = status >> 4,
        ch = status & 15,
        k = num(1),
        v = [12, 13].includes(cmd) ? 0 : num(1);
      if (k > 127 || v > 127) fail();
      if (ch === 9 || ![8, 9].includes(cmd)) continue;
      const id = ch * 128 + k,
        old = active.get(id);
      if (old) old.end = t;
      active.delete(id);
      if (cmd === 9 && v) {
        if (!voices.has(ch)) voices.set(ch, []);
        const note = { k, t };
        voices.get(ch).push(note);
        active.set(id, note);
      }
    }
    for (const [ch, notes] of voices)
      parts.push({ name: (title || 'Track ' + track) + ' · Ch ' + (ch + 1), notes });
    limit = bytes.length;
  }
  tempos.sort((a, b) => a.t - b.t);
  let previous = tempos[0];
  previous.ms = 0;
  for (const cur of tempos) {
    cur.ms = previous.ms + ((cur.t - previous.t) * previous.rate) / 1000 / ppq;
    previous = cur;
  }
  function ms(t) {
    let i = 0,
      j = tempos.length;
    while (j - i > 1) {
      const mid = (i + j) >> 1;
      if (tempos[mid].t <= t) i = mid;
      else j = mid;
    }
    return Math.round(tempos[i].ms + ((t - tempos[i].t) * tempos[i].rate) / 1000 / ppq);
  }
  const output = [];
  for (const part of parts) {
    const line = [];
    let clipped = false;
    for (const n of part.notes.sort((a, b) => a.t - b.t || b.k - a.k)) {
      const at = ms(n.t) - ms(part.notes[0].t);
      if (at >= 15950 || line.length === 29) {
        clipped = true;
        break;
      }
      if (line.length && at - line.at(-1).at < 50) continue;
      let k = n.k;
      while (k < 56) k += 12;
      while (k > 107) k -= 12;
      const hz = Math.round(440 * 2 ** ((k - 69) / 12));
      const end = Math.min(16000, Math.max(at + 50, ms(n.end ?? n.t + ppq) - ms(part.notes[0].t)));
      if (line.length) line.at(-1).end = Math.min(line.at(-1).end, at);
      line.push({ at, hz, end });
    }
    if (line.length)
      output.push({
        name: part.name + (clipped ? ' · excerpt' : ''),
        events: serializeNotes(line, line.at(-1).end),
        format: 'tone-v1',
      });
  }
  if (!output.length) throw Error('No pitched MIDI tracks found.');
  return output;
}
