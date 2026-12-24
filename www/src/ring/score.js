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
// Apply after speed scaling and before splitting long holds into receiver events.
export function separateNotes(notes, gap) {
  if (!gap) return notes;
  return notes.map((note, i) => {
    if (note.end !== notes[i + 1]?.at) return note;
    const pause = Math.min(gap, Math.floor((note.end - note.at) / 2));
    // Both a tone and a rest must last at least 10 ms.
    return pause < 10 ? note : { ...note, end: note.end - pause };
  });
}
export function serializeNotes(notes, length, previewOnly = false) {
  const events = [];
  function emit(f, t) {
    while (t > 1000) {
      const chunk = Math.min(1000, t - (f ? 50 : 10));
      events.push([f, chunk]);
      t -= chunk;
    }
    if (t >= 10) events.push([f, t]);
    else if (t > 0) {
      const prev = events.at(-1);
      if (prev[1] + t <= 1000) prev[1] += t;
      else {
        prev[1] -= 10;
        events.push([0, 10 + t]);
      }
    }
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
  if (
    !previewOnly &&
    (length - start > 16000 || events.filter(([f]) => f).length > 29 || events.length > 127)
  )
    throw Error('Use up to 29 notes in 16 seconds.');
  return events;
}
// Standard MIDI type 0/1. Tempo is global. Extract one monophonic voice.
export function midiTracks(bytes) {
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
        const note = { k, t, v };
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
  // Keep the complete time axis, including pickup rests and later tempo changes.
  const result = [];
  for (const part of parts) {
    const notes = part.notes
      .sort((a, b) => a.t - b.t || b.k - a.k)
      .map((n) => ({
        k: n.k,
        at: ms(n.t),
        end: ms(n.end ?? n.t + ppq),
        velocity: n.v,
      }))
      .filter((n) => n.end > n.at);
    if (!notes.length) continue;
    let overlaps = 0,
      last = -1,
      totalPitch = 0,
      end = 0;
    for (const n of notes) {
      if (n.at < last - 20) overlaps++;
      last = Math.max(last, n.end);
      end = last;
      totalPitch += n.k;
    }
    if (end > 86400000) throw Error('Choose a MIDI file shorter than a day.');
    const score =
      (/melody|lead|vocal|solo/i.test(part.name) ? 4 : 0) -
      (/bass|percussion|drum/i.test(part.name) ? 3 : 0) +
      Math.min(1, notes.length / 16) * 2 -
      (4 * overlaps) / notes.length -
      Math.abs(totalPitch / notes.length - 70) / 18;
    result.push({ name: part.name, notes, end, score });
  }
  if (!result.length) throw Error('No pitched MIDI tracks found.');
  return result.sort((a, b) => b.score - a.score);
}
export const pitch = (hz) => Math.round(69 + 12 * Math.log2(hz / 440));
export const frequency = (k) => Math.round(440 * 2 ** ((k - 69) / 12));
export const label = (k) =>
  ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'][k % 12] + (Math.floor(k / 12) - 1);
export function excerpt(
  part,
  start,
  end,
  {
    previewOnly = false,
    voice = 'high',
    fold = true,
    shift = 0,
    short = 0,
    simplify = false,
    quantize = false,
  } = {},
) {
  if (end <= start || end - start > 16000) throw Error('Select up to 16 seconds.');
  const line = [];
  let removed = 0,
    folded = 0;
  const round = (t) => (quantize ? Math.round(t / 50) * 50 : Math.round(t));
  for (const n of part.notes) {
    if (n.at >= end) break;
    if (n.end <= start) continue;
    if (n.end - n.at < short) {
      removed++;
      continue;
    }
    const at = round(Math.max(0, n.at - start)),
      stop = Math.min(end - start, round(n.end - start));
    if (stop - at < 10) {
      removed++;
      continue;
    }
    const prev = line.at(-1);
    if (prev && at - prev.at < (simplify ? 120 : 50)) {
      removed++;
      if (
        at !== prev.at ||
        (voice === 'high' ? prev.k >= n.k : voice === 'low' ? prev.k <= n.k : prev.velocity >= n.velocity)
      )
        continue;
      line.pop();
    }
    line.push({ ...n, at, end: stop });
  }
  if (!line.length) throw Error('No notes in this selection.');
  if (simplify) {
    // Thin the shortest ornaments first, leaving the phrase boundaries intact.
    const keep = line
      .slice(1, -1)
      .sort((a, b) => b.end - b.at - (a.end - a.at))
      .slice(0, 27);
    if (line.length > 29) {
      removed += line.length - 29;
      line.splice(1, line.length - 2, ...keep.sort((a, b) => a.at - b.at));
    }
  }
  if (!previewOnly && line.length > 29)
    throw Error(line.length + ' notes. Shorten the selection or simplify.');
  for (let i = 0; i < line.length; i++) {
    const n = line[i],
      next = line[i + 1];
    let k = n.k + shift;
    if (k < 56 || k > 107) {
      if (!fold) throw Error('Pitch outside tag range. Enable octave folding.');
      while (k < 56) k += 12;
      while (k > 107) k -= 12;
      folded++;
    }
    n.hz = frequency(k);
    n.end = Math.min(next?.at ?? end - start, Math.max(n.at + 50, n.end));
    if (next && next.at - n.end < 10) n.end = next.at;
  }
  const events = serializeNotes(line, line.at(-1).end, previewOnly);
  return { format: 'tone-v1', events, removed, folded };
}
export function suggest(part, options = {}, budget = 12000) {
  // Score a bounded number of candidate windows in the selected instrument.
  let best;
  const stride = Math.max(1, Math.ceil(part.notes.length / 48));
  for (let i = 0; i < part.notes.length; i += stride) {
    const start = part.notes[i].at;
    for (const span of [budget, Math.floor(budget * 0.66), Math.floor(budget * 0.33)]) {
      const end = Math.min(part.end, start + span);
      if (end - start < 1000) continue;
      try {
        const clip = excerpt(part, start, end, options);
        arrangeTimed(clip.events);
        const { notes, length } = eventNotes(clip.events);
        const rating =
          notes.length + new Set(notes.map((n) => n.hz)).size + length / 1200 - clip.removed * 0.12;
        if (!best || rating > best.rating) best = { start, end, rating };
      } catch {}
    }
  }
  return best || { start: part.notes[0].at, end: Math.min(part.end, part.notes[0].at + budget) };
}
// Type 0. At this division and tempo one tick is one millisecond.
export function exportMidi(events) {
  const bytes = [];
  function delta(value) {
    const group = [value & 127];
    for (value >>= 7; value; value >>= 7) group.unshift((value & 127) | 128);
    bytes.push(...group);
  }
  let rest = 0;
  bytes.push(0, 255, 81, 3, 7, 161, 32);
  for (const [hz, ms] of events) {
    if (!hz) {
      rest += ms;
      continue;
    }
    const k = pitch(hz);
    delta(rest);
    rest = 0;
    bytes.push(144, k, 96);
    delta(ms);
    bytes.push(128, k, 0);
  }
  delta(rest);
  bytes.push(255, 47, 0);
  return Uint8Array.of(
    77,
    84,
    104,
    100,
    0,
    0,
    0,
    6,
    0,
    0,
    0,
    1,
    1,
    244,
    77,
    84,
    114,
    107,
    0,
    0,
    bytes.length >> 8,
    bytes.length & 255,
    ...bytes,
  );
}
