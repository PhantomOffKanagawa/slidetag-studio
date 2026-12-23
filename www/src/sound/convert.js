// Approximate one pitch per 32 ms frame using a Hann-windowed Goertzel bank.
export function convert(samples, rate) {
  const width = Math.round(rate * 0.032);
  const pitches = Array.from({ length: 52 }, (_, i) => Math.round(440 * 2 ** ((i - 13) / 12))).filter(
    (h) => h >= 200 && h <= 4000,
  );
  const frames = [];
  let peak = 0;
  for (let offset = 0; offset < Math.min(samples.length, width * 125); offset += width) {
    const frame = samples
      .slice(offset, offset + width)
      .map((x, i) => x * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / width)));
    let best = 0,
      hz = 0;
    for (const pitch of pitches) {
      const c = 2 * Math.cos((2 * Math.PI * pitch) / rate);
      let u = 0,
        v = 0;
      for (const x of frame) {
        const next = x + c * u - v;
        v = u;
        u = next;
      }
      const power = u * u + v * v - c * u * v;
      if (power > best) {
        best = power;
        hz = pitch;
      }
    }
    frames.push([hz, best]);
    peak = Math.max(peak, best);
  }
  if (!peak) throw Error('No audible signal found.');
  const notes = [];
  for (const [hz, power] of frames) {
    const f = power < peak * 0.004 ? 0 : hz;
    const last = notes.at(-1);
    if (last && last[0] === f && last[1] + 32 <= 1000) last[1] += 32;
    else notes.push([f, 32]);
  }
  return notes;
}
