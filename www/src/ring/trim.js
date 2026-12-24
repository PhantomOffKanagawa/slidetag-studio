const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const time = (t) => Math.floor(t / 60000) + ':' + ((t % 60000) / 1000).toFixed(3).padStart(6, '0');
const edges = ['start', 'end'];
export function boundaries(notes, { voice, short = 0, simplify = false } = {}) {
  const line = [];
  for (const n of notes) {
    if (n.end - n.at < Math.max(10, short)) continue;
    const last = line.at(-1);
    if (last && n.at - last.at < (simplify ? 120 : 50)) {
      if (
        n.at !== last.at ||
        (voice === 'loud' ? last.velocity >= n.velocity : voice === 'low' ? last.k <= n.k : last.k >= n.k)
      )
        continue;
      line.pop();
    }
    line.push(n);
  }
  return {
    start: line.map((n) => n.at),
    end: line.map((n, i) => Math.min(n.end, line[i + 1]?.at ?? Infinity)),
  };
}
export function stepTime(points, edge, range, dir) {
  const valid = (t) =>
    dir * (t - range[edge]) > 0 && (edge === 'start' ? t <= range.end - 50 : t >= range.start + 50);
  return dir > 0 ? points[edge].find(valid) : points[edge].findLast(valid);
}
export function trimEditor(inspect) {
  const $ = (id) => document.getElementById(id);
  const map = $('map'),
    view = $('trimView');
  let part, range, points, left, span, focus, drag, low, high;
  const fingers = new Map();
  function paint(canvas, origin, duration, overview) {
    const w = canvas.clientWidth,
      h = canvas.clientHeight,
      dpr = Math.min(devicePixelRatio, 3);
    if (!w || !h) return;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const g = canvas.getContext('2d');
    g.scale(dpr, dpr);
    const x = (t) => ((t - origin) * w) / duration;
    g.fillStyle = '#101a21';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#194944';
    g.fillRect(x(range.start), 0, Math.max(2, x(range.end) - x(range.start)), h);
    const margin = overview ? 3 : 23;
    for (const n of part.notes) {
      if (n.at > origin + duration) break;
      if (n.end < origin) continue;
      g.fillStyle = n.end > range.start && n.at < range.end ? '#88efe1' : '#637688';
      g.fillRect(
        x(n.at),
        margin + ((high - n.k) * (h - margin * 2)) / Math.max(1, high - low),
        Math.max(1, ((n.end - n.at) * w) / duration - 1),
        overview ? 2 : 5,
      );
    }
    if (!overview) {
      const tick =
        [50, 100, 250, 500, 1000, 2000, 5000, 10000, 30000, 60000, 300000].find(
          (t) => (t * w) / duration >= 67,
        ) || 600000;
      g.font = '11px monospace';
      for (let t = Math.ceil(origin / tick) * tick; t < origin + duration; t += tick) {
        g.fillStyle = '#ffffff22';
        g.fillRect(x(t), 0, 1, h);
        g.fillStyle = '#bed0db';
        g.fillText(time(t), x(t) + 3, h - 5);
      }
    }
    for (const edge of edges) {
      const pos = x(range[edge]),
        start = edge === 'start';
      if (pos < -0.01 || pos > w + 0.01) continue;
      g.fillStyle = start ? '#65efc8' : '#ffcd87';
      g.fillRect(clamp(pos - 1.5, 0, w - 3), 0, 3, h);
      if (!overview) {
        const y = start ? 0 : h - 28,
          l = clamp(pos - (start ? 0 : 34), 0, w - 34);
        g.beginPath();
        g.roundRect(l, y, 34, 28, 6);
        g.fill();
        g.fillStyle = '#102028';
        g.font = 'bold 16px sans-serif';
        g.fillText(start ? '[ ›' : '‹ ]', l + 8, y + 19);
      }
    }
  }
  function render() {
    paint(map, 0, part.end, true);
    paint(view, left, span, false);
    $('region').textContent = (span / 1000).toFixed(2) + 's view / ' + (part.end / 1000).toFixed(1) + 's';
    $('less').disabled = span >= part.end;
    $('more').disabled = span <= 300;
    for (const edge of edges) $(edge + 'Focus').setAttribute('aria-pressed', edge === focus);
  }
  function windowAt(center, size, ratio = 0.5) {
    span = clamp(size, Math.min(part.end, 300), part.end);
    left = clamp(center - span * ratio, 0, part.end - span);
    render();
  }
  function fit() {
    focus = null;
    windowAt((range.start + range.end) / 2, (range.end - range.start) * 1.32);
  }
  function changed() {
    for (const edge of edges) {
      $(edge + 'Time').textContent = time(range[edge]);
      $(edge + 'Seconds').value = (range[edge] / 1000).toFixed(3);
      for (const dir of [-1, 1]) {
        const btn = $(edge + (dir < 0 ? 'Prev' : 'Next'));
        const t = stepTime(points, edge, range, dir);
        btn.disabled = t === undefined;
        btn.onclick = () => adjust(edge, t, true);
      }
    }
    inspect(range.start, range.end);
  }
  function adjust(edge, t, follow) {
    focus = edge;
    const gap = Math.min(50, range.end, part.end - range.start);
    range[edge] =
      edge === 'start'
        ? clamp(Math.round(t), 0, range.end - gap)
        : clamp(Math.round(t), range.start + gap, part.end);
    changed();
    if (follow && (range[edge] < left + span * 0.09 || range[edge] > left + span * 0.91))
      windowAt(range[edge], span, edge === 'start' ? 0.2 : 0.8);
    else render();
  }
  for (const edge of edges) {
    $(edge + 'Focus').onclick = () => {
      focus = edge;
      windowAt(range[edge], span, edge === 'start' ? 0.2 : 0.8);
    };
    $(edge + 'Seconds').onchange = (e) => {
      const t = e.target.valueAsNumber;
      if (Number.isFinite(t)) adjust(edge, t * 1000, true);
      else changed();
    };
  }
  $('fitTrim').onclick = fit;
  for (const id of ['less', 'more'])
    $(id).onclick = () => {
      const ratio = focus ? (focus === 'start' ? 0.2 : 0.8) : 0.5;
      windowAt(focus ? range[focus] : left + span / 2, span * (id === 'more' ? 0.5 : 2), ratio);
    };
  function relocate(e) {
    const b = map.getBoundingClientRect(),
      length = range.end - range.start;
    const start = clamp(
      Math.round(((e.clientX - b.left) * part.end) / b.width - length / 2),
      0,
      part.end - length,
    );
    range = { start, end: start + length };
    changed();
    fit();
  }
  map.onpointerdown = (e) => {
    map.setPointerCapture(e.pointerId);
    relocate(e);
  };
  map.onpointermove = (e) => {
    if (map.hasPointerCapture(e.pointerId)) relocate(e);
  };
  function pair() {
    const [a, b] = fingers.values();
    return { middle: (a + b) / 2, distance: Math.max(0.04, Math.abs(b - a)) };
  }
  const fraction = (e) => (e.clientX - view.getBoundingClientRect().left) / view.clientWidth;
  view.onpointerdown = (e) => {
    view.setPointerCapture(e.pointerId);
    const x = fraction(e);
    fingers.set(e.pointerId, x);
    if (fingers.size >= 2) {
      drag = { left, span, ...pair() };
      return;
    }
    const first = e.offsetY < view.clientHeight / 2 ? 'start' : 'end';
    const hits = edges.filter((k) => {
      const pos = (range[k] - left) / span;
      return pos >= 0 && pos <= 1 && Math.abs(pos - x) * view.clientWidth <= (k === first ? 36 : 21);
    });
    const edge = hits.includes(first) ? first : hits[0];
    drag = { edge, x, left, initial: range[edge] };
  };
  view.onpointermove = (e) => {
    if (!drag || !fingers.has(e.pointerId)) return;
    const x = fraction(e);
    fingers.set(e.pointerId, x);
    if (fingers.size >= 2) {
      const now = pair();
      focus = null;
      windowAt(drag.left + drag.middle * drag.span, (drag.span * drag.distance) / now.distance, now.middle);
    } else if (drag.edge) adjust(drag.edge, drag.initial + (x - drag.x) * span, false);
    else {
      focus = null;
      windowAt(drag.left + (drag.x - x) * span, span, 0);
    }
  };
  view.onlostpointercapture = (e) => {
    fingers.delete(e.pointerId);
    drag = null;
  };
  new ResizeObserver(() => {
    if (part && view.clientWidth) render();
  }).observe(view);
  function update(opts) {
    points = boundaries(part.notes, opts);
    changed();
    render();
  }
  return {
    update,
    load(track, { start, end }, opts) {
      part = track;
      range = { start, end };
      low = 128;
      high = 0;
      for (const n of part.notes) {
        low = Math.min(low, n.k);
        high = Math.max(high, n.k);
      }
      fit();
      update(opts);
    },
  };
}
