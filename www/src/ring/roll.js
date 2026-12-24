import { pitch, frequency, label } from './score.js';
const el = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(v, b));
const clone = (notes) => notes.map((n) => ({ ...n }));
export function piano(change) {
  const canvas = el('roll'),
    ctx = canvas.getContext('2d'),
    left = 40,
    top = 26,
    slider = el('scroll');
  let notes = [],
    chosen = new Set(),
    clip = [],
    back = [],
    forward = [],
    mode = 'draw',
    low = 59,
    span = 4000,
    from = 0,
    until = 12000;
  let drag = null,
    hold,
    gesture = null,
    position = -1,
    rows = 13,
    rh = 22,
    width = 0,
    height = 0;
  const points = new Map();
  const beatMs = () => 60000 / clamp(Number(el('bpm').value) || 120, 30, 300);
  const step = () => beatMs() / Number(el('snap').value);
  const snap = (t) => Math.round(Math.round(t / step()) * step());
  const x = (t) => left + ((t - from) / span) * width;
  const y = (k) => top + rh * (rows - 1 - (k - low));
  const time = (px) => from + ((px - left) / width) * span;
  const key = (py) => clamp(low + rows - 1 - Math.floor((py - top) / rh), 56, 107);
  const message = (s) => (el('draft').textContent = s);
  function draw() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    const r = Math.min(2, devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * r) || canvas.height !== Math.round(h * r)) {
      canvas.width = Math.round(w * r);
      canvas.height = Math.round(h * r);
    }
    ctx.setTransform(r, 0, 0, r, 0, 0);
    width = w - left;
    height = h - top;
    rows = clamp(Math.floor(height / 22), 6, 23);
    rh = height / rows;
    low = clamp(low, 56, 108 - rows);
    const max = Math.max(16000, notes.at(-1)?.end || 0);
    from = clamp(from, 0, Math.max(0, max - span));
    slider.max = Math.max(0, max - span);
    slider.value = from;
    const rect = (color, a, b, c, d) => {
      ctx.fillStyle = color;
      ctx.fillRect(a, b, c, d);
    };
    const text = (color, t, a, b) => {
      ctx.fillStyle = color;
      ctx.fillText(t, a, b);
    };
    rect('#0b1115', 0, 0, w, h);
    ctx.font = '11px ui-monospace,monospace';
    for (let k = low; k < low + rows; k++) {
      const black = label(k).includes('♯');
      rect(black ? '#111a20' : '#172329', left, y(k), width, rh - 1);
      rect(black ? '#253038' : '#d5e2e5', 0, y(k), left - 3, rh - 1);
      text(black ? '#c4d7df' : '#172831', label(k), 6, y(k) + rh / 2 + 4);
    }
    if (x(until) < w) rect('#9f551f40', Math.max(left, x(until)), top, w, height);
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, 0, width, h);
    ctx.clip();
    const beat = beatMs();
    const grid = step();
    for (let i = Math.floor(from / grid); i * grid < from + span; i++) {
      const a = x(i * grid),
        strong = i % Number(el('snap').value) === 0;
      rect(strong ? '#49636a' : '#25373d', a, top, 1, height);
      if (strong && ((width * beat) / span > 33 || i % (4 * Number(el('snap').value)) === 0))
        text('#a5bec5', 1 + i / Number(el('snap').value), a + 3, 17);
    }
    if (!notes.length && !drag) {
      ctx.textAlign = 'center';
      text('#a5bec5', 'Tap or drag to draw a note', left + width / 2, top + height / 2);
      ctx.textAlign = 'left';
    }
    const list = drag?.preview || notes;
    list.forEach((n, i) => {
      const a = x(n.at),
        b = y(pitch(n.hz)),
        len = Math.max(3, x(n.end) - a - 1);
      if (b < top || b >= h) return;
      const selected = chosen.has(i),
        bad = n.end > until || i >= 29;
      ctx.fillStyle = bad ? '#ffb05c' : selected ? '#d2f8f4' : '#53c8d2';
      ctx.beginPath();
      ctx.roundRect(a, b + 1, len, rh - 3, 4);
      ctx.fill();
      if (len > 36) text('#10292d', label(pitch(n.hz)), a + 6, b + rh / 2 + 4);
      if (selected && len > 14) for (const px of [a + 3, a + len - 5]) rect('#247682', px, b + 5, 2, rh - 11);
    });
    if (position >= 0) rect('#ffdf90', x(position), 0, 2, h);
    ctx.restore();
    el('undo').disabled = !back.length;
    el('redo').disabled = !forward.length;
    for (const id of ['cutNotes', 'duplicate', 'copy']) el(id).disabled = !chosen.size;
    el('paste').disabled = !clip.length;
    el('selected').hidden = !chosen.size && !clip.length;
    el('zoomLabel').textContent = (span / 1000).toFixed(1) + 's';
  }
  function publish() {
    chosen.clear();
    message('');
    draw();
    change(clone(notes));
  }
  function commit(list) {
    list = clone(list).sort((a, b) => a.at - b.at);
    if (
      list.length > 128 ||
      list.some((n, i) => n.at < 0 || n.end > 32000 || n.end - n.at < 10 || n.at < (list[i - 1]?.end || 0))
    ) {
      message('Notes cannot overlap. Keep the draft within 32 seconds.');
      draw();
      return false;
    }
    if (JSON.stringify(list) === JSON.stringify(notes)) {
      draw();
      return false;
    }
    back.push(notes);
    if (back.length > 80) back.shift();
    forward = [];
    notes = list;
    publish();
    return true;
  }
  function pick(i) {
    chosen = new Set([i]);
    draw();
  }
  function erase() {
    commit(notes.filter((_, i) => !chosen.has(i)));
  }
  function copy() {
    clip = clone(notes.filter((_, i) => chosen.has(i)));
    draw();
  }
  function paste() {
    if (!clip.length) return;
    const t = Math.max(0, notes.at(-1)?.end || 0);
    if (
      commit([
        ...notes,
        ...clip.map((n) => ({ ...n, at: n.at - clip[0].at + t, end: n.end - clip[0].at + t })),
      ])
    ) {
      from = t - span * 0.25;
      draw();
    }
  }
  el('copy').onclick = copy;
  el('paste').onclick = paste;
  el('duplicate').onclick = () => {
    copy();
    paste();
  };
  el('cutNotes').onclick = erase;
  el('undo').onclick = () => {
    if (back.length) {
      forward.push(notes);
      notes = back.pop();
      publish();
    }
  };
  el('redo').onclick = () => {
    if (forward.length) {
      back.push(notes);
      notes = forward.pop();
      publish();
    }
  };
  el('allNotes').onclick = () => {
    chosen = new Set(notes.map((_, i) => i));
    draw();
  };
  for (const b of document.querySelectorAll('[data-tool]'))
    b.onclick = () => {
      mode = b.dataset.tool;
      chosen.clear();
      for (const other of document.querySelectorAll('[data-tool]'))
        other.setAttribute('aria-pressed', other === b);
      draw();
    };
  const coords = (e) => {
    const b = canvas.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  };
  function pair() {
    const [a, b] = points.values();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(15, Math.hypot(a.x - b.x, a.y - b.y)) };
  }
  canvas.oncontextmenu = (e) => e.preventDefault();
  canvas.onpointerdown = (e) => {
    if (e.button !== 0) return;
    const p = coords(e);
    points.set(e.pointerId, p);
    canvas.setPointerCapture(e.pointerId);
    clearTimeout(hold);
    if (points.size > 1) {
      drag = null;
      gesture = { ...pair(), low, span, from };
      draw();
      return;
    }
    if (p.x < left || p.y < top || mode === 'pan') {
      drag = { p, pan: true, from, low };
      return;
    }
    const k = key(p.y),
      t = time(p.x);
    let i = notes.findIndex((n) => pitch(n.hz) === k && n.at <= t && n.end >= t);
    if (i < 0)
      i = notes.findIndex(
        (n) => pitch(n.hz) === k && Math.min(Math.abs(x(n.end) - p.x), Math.abs(x(n.at) - p.x)) < 4,
      );
    if (i < 0) {
      chosen.clear();
      if (mode !== 'draw') {
        draw();
        return;
      }
      const at = Math.max(0, Math.floor(t / step()) * step());
      drag = {
        p,
        k,
        at,
        preview: [...notes, { hz: frequency(k), at: Math.round(at), end: Math.round(at + step()) }],
      };
    } else {
      if (mode === 'erase') {
        pick(i);
        erase();
        return;
      }
      const n = notes[i],
        grip = Math.min(12, (x(n.end) - x(n.at)) * 0.29);
      const was = chosen.has(i);
      if (!was) {
        if (mode === 'select') chosen.add(i);
        else pick(i);
      }
      const edge =
        chosen.size === 1 && mode === 'draw'
          ? p.x <= x(n.at) + grip
            ? 'at'
            : p.x >= x(n.end) - grip
              ? 'end'
              : null
          : null;
      drag = { p, k, i, was, edge };
      hold = setTimeout(() => {
        if (drag) {
          drag = null;
          draw();
          message('Choose Copy, Duplicate or Delete below.');
        }
      }, 500);
    }
    draw();
  };
  canvas.onpointermove = (e) => {
    if (!points.has(e.pointerId)) return;
    const p = coords(e);
    points.set(e.pointerId, p);
    if (gesture && points.size >= 2) {
      const g = pair();
      span = clamp((gesture.span * gesture.d) / g.d, 650, 16000);
      from = gesture.from + ((gesture.x - left) * gesture.span - (g.x - left) * span) / width;
      low = gesture.low + Math.round((g.y - gesture.y) / rh);
      draw();
      return;
    }
    if (!drag) return;
    const dx = p.x - drag.p.x,
      dy = p.y - drag.p.y;
    if (Math.hypot(dx, dy) < 5 && !drag.moved) return;
    clearTimeout(hold);
    drag.moved = true;
    if (drag.pan) {
      from = drag.from - (dx * span) / width;
      low = drag.low + Math.round(dy / rh);
      draw();
      return;
    }
    if (drag.i === undefined) {
      const t = Math.floor(time(p.x) / step()) * step();
      drag.preview = [
        ...notes,
        {
          at: Math.round(Math.max(0, Math.min(t, drag.at))),
          end: Math.round(Math.max(t, drag.at) + step()),
          hz: frequency(drag.k),
        },
      ];
    } else {
      drag.preview = clone(notes);
      for (const i of chosen) {
        const n = drag.preview[i];
        if (drag.edge) n[drag.edge] = snap(time(p.x));
        else {
          const shift = snap((dx * span) / width);
          n.at += shift;
          n.end += shift;
          if (key(p.y) !== drag.k) n.hz = frequency(clamp(pitch(n.hz) + key(p.y) - drag.k, 56, 107));
        }
      }
    }
    draw();
  };
  function finish(e) {
    if (!points.delete(e.pointerId)) return;
    clearTimeout(hold);
    const d = drag;
    drag = null;
    if (points.size < 2) gesture = null;
    if (e.type === 'pointerup' && d) {
      if (d.preview) commit(d.preview);
      else if (d.was && mode === 'select' && !d.moved) chosen.delete(d.i);
    }
    draw();
  }
  canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = finish;
  slider.oninput = () => {
    from = Number(slider.value);
    draw();
  };
  el('bpm').onchange = () => {
    el('bpm').value = clamp(Number(el('bpm').value) || 120, 30, 300);
    draw();
  };
  el('snap').onchange = draw;
  for (const sign of [-1, 1]) {
    el(sign < 0 ? 'down' : 'up').onclick = () => {
      low += sign * 12;
      draw();
    };
    el(sign < 0 ? 'out' : 'in').onclick = () => {
      span = clamp(span * (sign < 0 ? 1.5 : 2 / 3), 650, 16000);
      draw();
    };
  }
  el('expand').onclick = async () => {
    const box = el('editor');
    if (box.classList.contains('expanded')) {
      box.classList.remove('expanded');
      if (document.fullscreenElement) await document.exitFullscreen();
    } else {
      box.classList.add('expanded');
      try {
        await box.requestFullscreen();
        await screen.orientation.lock('landscape');
      } catch {}
    }
    draw();
  };
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement) el('editor').classList.remove('expanded');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && el('editor').classList.contains('expanded')) el('expand').click();
    if (
      e.target.matches('input,select,textarea') ||
      el('workspace').inert ||
      document.querySelector('dialog[open]')
    )
      return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      el(e.shiftKey ? 'redo' : 'undo').click();
    }
    if (e.key === 'Delete' && chosen.size) erase();
  });
  new ResizeObserver(draw).observe(canvas);
  return {
    load(list) {
      notes = clone(list);
      chosen.clear();
      back = [];
      forward = [];
      const ks = notes.map((n) => pitch(n.hz));
      const lo = Math.min(...ks),
        hi = Math.max(...ks);
      low = notes.length
        ? hi - lo < rows
          ? lo - Math.floor((rows - 1 - hi + lo) / 2)
          : pitch(notes[0].hz) - Math.floor(rows / 2)
        : 59;
      span = notes.length ? clamp((notes.at(-1).end + 100) * 1.08, 1600, 16000) : 4000;
      from = 0;
      position = -1;
      draw();
    },
    cursor(ms) {
      position = ms;
      if (ms >= 0 && (ms < from || ms >= from + span)) from = ms - span * 0.15;
      const playing = notes.find((n) => n.at <= ms && n.end > ms);
      if (playing && (pitch(playing.hz) < low || pitch(playing.hz) >= low + rows))
        low = pitch(playing.hz) - Math.floor(rows / 2);
      draw();
    },
    limit(ms) {
      until = ms;
      draw();
    },
    transform(fn) {
      return commit(notes.map((n) => fn({ ...n })));
    },
  };
}
