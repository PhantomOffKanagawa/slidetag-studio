export function waveform(pulses, end) {
  const rate = 24000;
  // Match the Python reference at exact half-sample boundaries.
  const nearest = (x) => (x % 1 === 0.5 ? Math.round(x / 2) * 2 : Math.round(x));
  const frame = (t) => nearest((t * rate) / 32768),
    size = 2 * frame(Math.max(end, pulses.at(-1)[1]));
  const buffer = new Uint8Array(size + 44);
  const view = new DataView(buffer.buffer);
  const ascii = (at, s) => buffer.set(new TextEncoder().encode(s), at);
  const word = (at, v) => view.setUint32(at, v, true);
  const half = (at, v) => view.setUint16(at, v, true);
  ascii(0, 'RIFF');
  word(4, size + 36);
  ascii(8, 'WAVEfmt ');
  word(16, 16);
  half(20, 1);
  half(22, 1);
  word(24, rate);
  word(28, 2 * rate);
  half(32, 2);
  half(34, 16);
  ascii(36, 'data');
  word(40, size);
  let angle = 0;
  for (const [index, [a, b, period]] of pulses.entries()) {
    const before = index > 0 && pulses[index - 1][1] === a;
    const after = pulses[index + 1]?.[0] === b;
    if (!before) angle = 0;
    const start = frame(a),
      n = frame(b) - start,
      phase = (2 * Math.PI * 1e6) / (period * rate);
    for (let i = 0; i < n; i++) {
      const fade = Math.min(96, before ? 96 : i, after ? 96 : n - 1 - i) / 96;
      view.setInt16(44 + 2 * (start + i), nearest(2700 * fade * Math.sin(angle + i * phase)), true);
    }
    angle = (angle + n * phase) % (2 * Math.PI);
  }
  let raw = '';
  for (let i = 0; i < buffer.length; i += 8192) raw += String.fromCharCode(...buffer.subarray(i, i + 8192));
  return 'data:audio/wav;base64,' + btoa(raw);
}
export function scoreTiming(events) {
  let elapsed = 0;
  const pulses = [];
  for (const [hz, ms] of events) {
    if (hz) pulses.push([(elapsed * 32768) / 1000, ((elapsed + ms) * 32768) / 1000, 1e6 / hz, 3]);
    elapsed += ms;
  }
  return { pulses, seconds: elapsed / 1000 };
}
