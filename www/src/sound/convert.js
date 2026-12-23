// Approximate one pitch per 32 ms frame using a Hann-windowed Goertzel bank.
export function convert(samples, rate) {
  const width = Math.round(rate * 0.032);
  const pitches = Array.from({ length: 52 }, (_, i) => Math.round(440 * 2 ** ((i - 13) / 12))).filter(
    (h) => h >= 200 && h <= 4000,
  );
  const frames = [];
  let peak = 0;
  for (let offset = 0; offset < Math.min(samples.length, width * 500); offset += width) {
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
  // Coarsen timing only when needed to fit the 128-event record.
  for (const stride of [1, 2, 4]) {
    const notes = [];
    for (let i = 0; i < frames.length; i += stride) {
      const group = frames.slice(i, i + stride);
      const [hz, power] = group.reduce((a, b) => (a[1] >= b[1] ? a : b));
      const f = power < peak * 0.004 ? 0 : hz;
      const duration = group.length * 32;
      const last = notes.at(-1);
      if (last && last[0] === f && last[1] + duration <= 1000) last[1] += duration;
      else notes.push([f, duration]);
    }
    if (notes.length <= 128) return notes;
  }
}

export function mixChannels(buffer) {
  const samples = new Float32Array(Math.min(buffer.length, 16 * buffer.sampleRate));
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const channel = buffer.getChannelData(c);
    for (let i = 0; i < samples.length; i++) samples[i] += channel[i] / buffer.numberOfChannels;
  }
  return samples;
}
