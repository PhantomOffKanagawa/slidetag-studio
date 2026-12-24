import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { archive, unzip } from '../www/src/ring/archive.js';
import {
  excerpt,
  arrangeTimed,
  exportMidi,
  midiTracks,
  suggest,
  serializeNotes,
  separateNotes,
  eventNotes,
} from '../www/src/ring/score.js';
import { asTone } from '../www/src/ring/library.js';

// Reuse the receiver's interoperability fixture for the format round-trip.
const { events: fixture } = JSON.parse(
  readFileSync(new URL('./fixtures/ring-input.json', import.meta.url), 'utf8'),
);
test('The type 0 writer preserves note timing and the parser keeps late events', () => {
  const part = midiTracks(exportMidi(fixture))[0];
  assert.equal(part.notes.length, fixture.filter((e) => e[0]).length);
  assert.deepEqual(
    part.notes.map((n) => [n.at, n.end]),
    eventNotes(fixture).notes.map((n) => [n.at, n.end]),
  );
  const late = {
    ...part,
    notes: part.notes.map((n) => ({ ...n, at: n.at + 42000, end: n.end + 42000 })),
    end: part.end + 42000,
  };
  const section = suggest(late);
  assert.equal(section.start, 42000);
  const clip = excerpt(late, section.start, section.end);
  assert.doesNotThrow(() => arrangeTimed(clip.events));
  assert.throws(() => excerpt(late, 0, 10000), /No notes/);
  assert.throws(() => excerpt(late, 0, 42000), /16 seconds/);
});
test('MIDI clip handles polyphony, transposition, short-note filtering and folding', () => {
  const { notes, end } = midiTracks(exportMidi(fixture))[0];
  const part = { notes: [{ ...notes[0], k: 123, velocity: 1 }, ...notes] };
  assert.throws(() => excerpt(part, 0, end, { fold: false }), /range/);
  assert.equal(excerpt(part, 0, end).folded, 1);
  assert.equal(excerpt(part, 0, end, { voice: 'low' }).folded, 0);
  assert.equal(excerpt(part, 0, end, { voice: 'loud' }).folded, 0);
  assert.throws(() => excerpt(part, 0, end, { short: end + 1 }));
  assert.doesNotThrow(() => excerpt(part, 0, end, { shift: 12, quantize: true }));
});
test('Dense selections require opt-in simplification and leave the source intact', () => {
  const part = midiTracks(exportMidi(fixture))[0];
  const dense = {
    notes: Array.from({ length: 40 }, (_, i) => ({
      ...part.notes[i % part.notes.length],
      at: i * 200,
      end: i * 200 + 180,
    })),
  };
  assert.throws(() => excerpt(dense, 0, 8000), /40 notes/);
  const result = excerpt(dense, 0, 8000, { simplify: true });
  assert.equal(result.removed, 11);
  assert.equal(eventNotes(result.events).notes.length, 29);
  assert.equal(dense.notes.length, 40);
});
test('Unsupported MIDI, truncation and invalid JSON fail closed', () => {
  const bytes = exportMidi(fixture);
  assert.throws(() => midiTracks(bytes.slice(0, -1)));
  bytes[9] = 2;
  assert.throws(() => midiTracks(bytes));
  assert.throws(() => asTone({ format: 'tone-v1', events: [] }));
  assert.throws(() => serializeNotes([{ at: 0, hz: fixture[0][0], end: 20000 }], 20000));
});
test('ZIP exchange preserves binary data and rejects damage, empty collections and inflated lengths', async () => {
  const input = [
    { name: 'Tést.json', bytes: new TextEncoder().encode(JSON.stringify(fixture)) },
    { name: 'roundtrip.mid', bytes: exportMidi(fixture) },
  ];
  const zip = new Uint8Array(await archive(input).arrayBuffer());
  assert.deepEqual(await unzip(zip), input);
  assert.throws(() => archive([]));
  await assert.rejects(unzip(zip.slice(0, -1)));
  const bad = zip.slice();
  bad[45] ^= 1;
  await assert.rejects(unzip(bad));
  const view = new DataView(zip.buffer);
  view.setUint32(view.getUint32(zip.length - 6, true) + 24, 2000000, true);
  await assert.rejects(unzip(zip), /1 MiB/);
});

import { boundaries, stepTime } from '../www/src/ring/trim.js';
test('Trim steps follow the chosen voice and stop before crossing the other handle', () => {
  const notes = [
    { at: 0, end: 400, k: 60 },
    { at: 0, end: 110, k: 64 },
    { at: 200, end: 300, k: 63 },
    { at: 350, end: 450, k: 62 },
  ];
  const points = boundaries(notes);
  assert.deepEqual(points, { start: [0, 200, 350], end: [110, 300, 450] });
  assert.deepEqual(boundaries(notes, { voice: 'low' }).end, [200, 300, 450]);
  const range = { start: 200, end: 300 };
  assert.equal(stepTime(points, 'start', range, -1), 0);
  assert.equal(stepTime(points, 'end', range, 1), 450);
  assert.equal(stepTime(points, 'start', range, 1), undefined);
  assert.equal(stepTime(points, 'end', range, -1), undefined);
});
test('Solo preview may exceed the receiver limit while importing may not', () => {
  const part = { notes: Array.from({ length: 30 }, (_, i) => ({ at: i * 100, end: i * 100 + 90, k: 60 })) };
  assert.throws(() => excerpt(part, 0, 3000), /30 notes/);
  assert.equal(excerpt(part, 0, 3000, { previewOnly: true }).events.filter((e) => e[0]).length, 30);
});

test('Note gap keeps onsets, existing rests, final hold and loop length intact', () => {
  const { notes, length } = eventNotes(fixture);
  const adjusted = separateNotes(notes, 30);
  assert.deepEqual(
    adjusted.map((n) => n.at),
    notes.map((n) => n.at),
  );
  assert.deepEqual(
    adjusted.map((n, i) => notes[i].end - n.end),
    [0, 30, 30, 0],
  );
  const events = serializeNotes(adjusted, length);
  assert.equal(eventNotes(events).length, length);
  assert.deepEqual(
    arrangeTimed(events).map((n) => n[2]),
    [80, 30, 30, 70],
  );
  assert.deepEqual(serializeNotes(separateNotes(notes, 0), length), fixture);
  assert.equal(separateNotes(notes, 100)[1].end, notes[1].at + 50);
});
