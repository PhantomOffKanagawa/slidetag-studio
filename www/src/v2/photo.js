// V2 Photo screen: a photo with any number of draggable text layers, a colour
// & dithering sheet, composited down to the tag's six-colour palette on send.

import { PANEL_WIDTH as W, PANEL_HEIGHT as H } from '../protocol.js';
import { adjust } from '../image.js';
import { colour } from '../draw.js';
import { settings } from '../store.js';
import { paintCodes, toCodes, workCanvas, toast } from '../ui.js';
import { encode } from '../shared.js';
import { icon, navigate, rememberShown, wireSend } from './kit.js';

// Text colours offered, mapped to palette names so the quantiser keeps them crisp.
const TEXT_COLORS = [
  { id: 'w', name: 'white', label: 'White' },
  { id: 'k', name: 'black', label: 'Black' },
  { id: 'y', name: 'yellow', label: 'Yellow' },
  { id: 'r', name: 'red', label: 'Red' },
  { id: 'b', name: 'blue', label: 'Blue' },
  { id: 'g', name: 'green', label: 'Green' },
];
const colHex = (id) => colour((TEXT_COLORS.find((c) => c.id === id) || TEXT_COLORS[0]).name);
const PRESETS = {
  // Untouched: with the app's dither this gives the same result as the official app.
  original: { brightness: 0, contrast: 0, saturation: 0, warmth: 0 },
  auto: { brightness: 8, contrast: 14, saturation: 15, warmth: 0 },
  vivid: { brightness: 5, contrast: 25, saturation: 25, warmth: 5 },
  soft: { brightness: 10, contrast: -10, saturation: -8, warmth: 8 },
  bw: { brightness: 0, contrast: 10, saturation: -50, warmth: 0 },
};
const sign = (n) => (n > 0 ? `+${n}` : `${n}`);

const MARKUP = `
<div class="v2-bar">
  <button class="v2-ib" type="button" data-nav="home" data-r="back" aria-label="Back">${icon('back', { size: 24 })}</button>
  <div class="v2-title" data-r="title">Photo</div>
  <button class="v2-link" type="button" data-r="reset" hidden>Reset</button>
</div>

<div class="v2-stage">
  <div class="v2-editframe">
    <div class="v2-canvas" data-r="canvas">
      <canvas class="photo" data-r="preview" width="240" height="240"></canvas>
      <button class="empty" type="button" data-r="empty">Tap to choose a photo</button>
      <div data-r="layers"></div>
    </div>
  </div>
</div>
<div class="v2-hint" data-r="hint">Drag to move · pinch or scroll to zoom</div>

<div data-controls style="flex:0 0 auto;padding:6px 16px 14px;display:flex;flex-direction:column;gap:12px">
  <div data-r="textPanel" hidden style="display:flex;flex-direction:column;gap:8px"></div>
  <div data-r="zoomRow" class="v2-range">
    ${icon('fit', { size: 20 })}
    <input type="range" data-r="zoom" min="1" max="6" step="0.1" value="1" aria-label="Zoom" style="flex:1" />
  </div>
  <div class="v2-tools">
    <button class="v2-tool" type="button" data-r="replace"><span class="ti">${icon('photo', { size: 20 })}</span>Replace</button>
    <button class="v2-tool" type="button" data-r="fit"><span class="ti">${icon('fit', { size: 20 })}</span><span data-r="fitLabel">Fill</span></button>
    <button class="v2-tool" type="button" data-r="rotate"><span class="ti">${icon('rotate', { size: 20 })}</span>Rotate</button>
    <button class="v2-tool" type="button" data-r="textBtn"><span class="ti" data-r="textIcon">${icon('text', { size: 20 })}</span><span data-r="textLabel">Text</span></button>
    <button class="v2-tool" type="button" data-r="colorBtn"><span class="ti">${icon('color', { size: 20 })}</span>Color</button>
  </div>
  <input type="file" accept="image/*" data-r="file" hidden />
</div>

<div class="v2-footer" style="display:flex;gap:10px">
  <button class="v2-ghost" type="button" data-r="remove" hidden style="height:52px;color:var(--v2-danger)">Remove</button>
  <button class="v2-cta" type="button" data-r="send" style="flex:1">Send to tag</button>
</div>

<div class="v2-sheet-wrap inline" data-r="sheetWrap">
  <button class="v2-scrim" type="button" data-r="scrim" aria-label="Close"></button>
  <div class="v2-sheet" data-r="sheet"></div>
</div>`;

export class PhotoScreen {
  #r = {};
  #work = workCanvas();
  #image = null;
  #url = null;
  #pan = { x: 0, y: 0 };
  #angle = 0;
  #fit = 'fill';
  #zoom = 1;
  #texts = [];
  #sel = null;
  #next = 1;
  #textOpen = false;
  #color = { ...PRESETS.original, dither: 'app', preset: 'original', fine: false };
  #raf = false;
  #blob = null; // the original file, kept so a picture can be edited again later
  #pending = null; // resolver of the edit() in progress (pick mode only)

  /**
   * `pick: true` makes this an editor that hands a picture back to another
   * screen (album, calendar, countdown) instead of sending it to the tag.
   */
  constructor(root, { pick = false } = {}) {
    root.innerHTML = MARKUP;
    for (const node of root.querySelectorAll('[data-r]')) this.#r[node.dataset.r] = node;
    const r = this.#r;

    r.file.addEventListener('change', (e) => {
      if (e.target.files[0]) this.load(e.target.files[0]);
      e.target.value = '';
    });
    r.replace.onclick = () => r.file.click();
    r.empty.onclick = () => r.file.click();
    r.reset.onclick = () => this.reset();
    r.fit.onclick = () => {
      this.#fit = this.#fit === 'fill' ? 'fit' : 'fill';
      this.#zoom = 1;
      r.zoom.value = 1;
      this.#syncTools();
      this.schedule();
    };
    r.rotate.onclick = () => {
      this.#angle = (this.#angle + 90) % 360;
      this.schedule();
    };
    r.zoom.addEventListener('input', () => {
      this.#zoom = Number(r.zoom.value);
      this.schedule();
    });
    r.textBtn.onclick = () => this.#toggleText();
    r.colorBtn.onclick = () => this.#openColor();
    r.scrim.onclick = () => this.#closeColor();

    this.#wireGestures();
    if (pick) {
      r.back.removeAttribute('data-nav');
      r.back.onclick = () => history.back();
      r.send.textContent = 'Done';
      r.send.onclick = () => this.#finish('done');
      r.remove.onclick = () => this.#finish('remove');
    } else {
      this.#send = wireSend(r.send, {
        title: 'Showing on tag',
        label: 'Send to tag',
        done: 'Sent. The screen takes a few seconds to redraw.',
        task: (tag, onProgress) => tag.showNow(encode(this.compositeCodes()), { fast: settings.fast, onProgress }),
        onDone: () => rememberShown('photo', 'Photo', this.compositeCodes()),
      });
    }
    this.#syncTools();
    this.render();
  }

  get hasContent() {
    return Boolean(this.#image) || this.#texts.some((t) => t.text.trim());
  }

  show() {
    this.#send.reset?.();
    this.render();
  }

  reset() {
    this.#pan = { x: 0, y: 0 };
    this.#angle = 0;
    this.#fit = 'fill';
    this.#zoom = 1;
    this.#texts = [];
    this.#sel = null;
    this.#textOpen = false;
    this.#color = { ...PRESETS.original, dither: 'app', preset: 'original', fine: false };
    this.#syncColor();
    this.#r.zoom.value = 1;
    this.#syncTools();
    this.schedule();
  }

  async load(blob) {
    if (!blob || !blob.type.startsWith('image/')) {
      toast('That file is not an image.', { error: true });
      return;
    }
    let bmp;
    try {
      bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch {
      toast('Could not read that image.', { error: true });
      return;
    }
    if (this.#url) URL.revokeObjectURL(this.#url);
    this.#image = bmp;
    this.#blob = blob;
    this.#url = URL.createObjectURL(blob);
    this.#pan = { x: 0, y: 0 };
    this.#angle = 0;
    this.#zoom = 1;
    this.#r.zoom.value = 1;
    this.#syncTools();
    this.schedule();
  }

  // ---- handing a picture to another screen (pick mode) ----

  /** Everything needed to reopen this edit later, apart from the file itself. */
  getState() {
    return {
      pan: { ...this.#pan },
      angle: this.#angle,
      fit: this.#fit,
      zoom: this.#zoom,
      texts: this.#texts.map((t) => ({ ...t })),
      next: this.#next,
      color: { ...this.#color },
    };
  }
  #setState(state) {
    this.#pan = { x: state.pan?.x ?? 0, y: state.pan?.y ?? 0 };
    this.#angle = state.angle ?? 0;
    this.#fit = state.fit === 'fit' ? 'fit' : 'fill';
    this.#zoom = state.zoom ?? 1;
    this.#texts = (state.texts ?? []).map((t) => ({ ...t }));
    this.#next = state.next ?? this.#texts.length + 1;
    this.#color = { ...this.#color, ...(state.color ?? {}) };
    this.#r.zoom.value = this.#zoom;
    this.#syncColor();
  }
  #clear() {
    if (this.#url) URL.revokeObjectURL(this.#url);
    this.#url = null;
    this.#image = null;
    this.#blob = null;
    this.#closeColor();
    this.reset();
  }
  #result() {
    return { codes: this.compositeCodes(), blob: this.#blob, state: this.getState() };
  }

  /**
   * Open the editor and resolve with { action: 'done', codes, blob, state },
   * { action: 'remove' }, or null if the user backs out.
   * Call it straight from a click handler: with `pickFile` the system file
   * picker opens first, and browsers only allow that during the click itself.
   */
  edit({ title = 'Picture', cta = 'Done', blob = null, state = null, removable = false, pickFile = false } = {}) {
    this.cancel();
    this.#clear();
    this.#r.title.textContent = title;
    this.#r.send.textContent = cta;
    this.#r.remove.hidden = !removable;
    if (pickFile) this.#r.file.click();
    const result = new Promise((resolve) => (this.#pending = resolve));
    navigate('edit');
    if (blob) {
      this.load(blob).then(() => {
        if (state) this.#setState(state);
        this.#syncTools();
        this.schedule();
      });
    }
    return result;
  }
  get editing() {
    return Boolean(this.#pending);
  }
  /** Give up the edit in progress, if any (the user navigated away). */
  cancel() {
    const resolve = this.#pending;
    this.#pending = null;
    resolve?.(null);
  }
  #finish(action) {
    const resolve = this.#pending;
    if (!resolve) return;
    this.#pending = null;
    resolve(action === 'remove' ? { action } : { action, ...this.#result() });
    history.back();
  }
  /**
   * Render `blob` with a saved edit state, without showing the editor: used to
   * move a background photo from another screen's preview. Returns null while
   * the editor itself is open.
   */
  async recompose(blob, state) {
    if (this.#pending) return null;
    if (this.#blob !== blob) {
      this.#clear();
      await this.load(blob);
    }
    if (!this.#image) return null;
    this.#setState(state);
    this.#clampPan();
    return this.#result();
  }

  /** Prepare a file with the default crop and colours, without showing the editor. */
  async quick(blob) {
    this.#clear();
    await this.load(blob);
    return this.#image ? this.#result() : null;
  }

  // ---- photo geometry ----
  #metrics() {
    const img = this.#image;
    const base = this.#fit === 'fill' ? Math.max(W / img.width, H / img.height) : Math.min(W / img.width, H / img.height);
    const scale = base * this.#zoom;
    return { dw: img.width * scale, dh: img.height * scale };
  }
  #panelPer() {
    return W / (this.#r.preview.getBoundingClientRect().width || W);
  }
  #clampPan() {
    if (!this.#image) return;
    const { dw, dh } = this.#metrics();
    const lim = Math.max(dw, dh) / 2;
    this.#pan.x = Math.max(-lim, Math.min(lim, this.#pan.x));
    this.#pan.y = Math.max(-lim, Math.min(lim, this.#pan.y));
  }
  #drawPhoto(ctx) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H);
    if (!this.#image) return;
    const { dw, dh } = this.#metrics();
    ctx.save();
    ctx.translate(W / 2 + this.#pan.x, H / 2 + this.#pan.y);
    ctx.rotate((this.#angle * Math.PI) / 180);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.#image, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  }

  #wireGestures() {
    const canvas = this.#r.canvas;
    const pts = new Map();
    let base = null;
    const pair = () => {
      const [a, b] = [...pts.values()];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      return { dist: Math.hypot(dx, dy) || 1, ang: Math.atan2(dy, dx), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
    };
    canvas.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.v2-layer') || !this.#image) return;
      canvas.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      base = pts.size >= 2 ? pair() : null;
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      const prev = pts.get(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const k = this.#panelPer();
      if (pts.size === 1) {
        this.#pan.x += (e.clientX - prev.x) * k;
        this.#pan.y += (e.clientY - prev.y) * k;
        this.#clampPan();
        this.schedule();
      } else if (pts.size >= 2) {
        const now = pair();
        if (!base) { base = now; return; }
        this.#zoom = Math.max(1, Math.min(6, this.#zoom * (now.dist / base.dist)));
        this.#r.zoom.value = this.#zoom;
        this.#angle += ((now.ang - base.ang) * 180) / Math.PI;
        this.#pan.x += (now.mx - base.mx) * k;
        this.#pan.y += (now.my - base.my) * k;
        this.#clampPan();
        base = now;
        this.schedule();
      }
    });
    const up = (e) => {
      if (!pts.delete(e.pointerId)) return;
      base = pts.size >= 2 ? pair() : null;
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', (e) => {
      if (!this.#image) return;
      e.preventDefault();
      this.#zoom = Math.max(1, Math.min(6, this.#zoom * (e.deltaY < 0 ? 1.08 : 0.93)));
      this.#r.zoom.value = this.#zoom;
      this.schedule();
    }, { passive: false });
  }

  // ---- text layers ----
  #addText() {
    const n = this.#texts.length;
    const t = { id: this.#next, text: '', x: 50, y: Math.min(88, 22 + n * 18), size: 13, col: 'w', align: 'center', bold: true, back: 'shadow' };
    this.#texts.push(t);
    this.#sel = t.id;
    this.#next += 1;
    this.#textOpen = true;
    this.schedule();
  }
  #toggleText() {
    if (this.#textOpen) { this.#textOpen = false; this.schedule(); return; }
    if (!this.#texts.length) { this.#addText(); return; }
    this.#textOpen = true;
    if (this.#sel === null) this.#sel = this.#texts[0].id;
    this.schedule();
  }
  #patch(id, v) {
    const t = this.#texts.find((x) => x.id === id);
    if (t) Object.assign(t, v);
    this.schedule();
  }
  #layerStyle(t, forCanvas = false) {
    const dark = t.col === 'k';
    let back = '';
    if (t.back === 'shadow') back = dark ? 'text-shadow:0 0 .35em rgba(255,255,255,.75)' : 'text-shadow:0 .08em .3em rgba(0,0,0,.7)';
    if (t.back === 'box') back = (dark ? 'background:rgba(255,255,255,.85)' : 'background:rgba(0,0,0,.62)') + ';padding:.2em .45em;border-radius:.3em';
    const fontSize = forCanvas ? '' : `font-size:${t.size}cqw;`;
    return `left:${t.x.toFixed(1)}%;top:${t.y.toFixed(1)}%;${fontSize}font-weight:${t.bold ? 800 : 500};text-align:${t.align};color:${colHex(t.col)};${back}${t.text.trim() === '' ? ';opacity:.6' : ';color:transparent;text-shadow:none;background:none'}`;
  }
  #renderLayers() {
    const host = this.#r.layers;
    host.replaceChildren();
    this.#texts.forEach((t, i) => {
      const b = document.createElement('button');
      b.className = `v2-layer ${this.#textOpen && t.id === this.#sel ? 'sel' : ''}`;
      b.setAttribute('aria-label', `Text ${i + 1}. Drag to move`);
      b.style.cssText = this.#layerStyle(t);
      b.textContent = t.text.trim() === '' ? 'Your text' : t.text;
      b.addEventListener('pointerdown', (e) => this.#startLayerDrag(t.id, e));
      host.append(b);
    });
  }
  #startLayerDrag(id, e) {
    const scr = this.#r.canvas;
    const t = this.#texts.find((x) => x.id === id);
    this.#sel = id;
    this.#textOpen = true;
    this.schedule();
    if (!t) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = scr.getBoundingClientRect();
    const sx = e.clientX;
    const sy = e.clientY;
    const ox = t.x;
    const oy = t.y;
    const clamp = (n) => Math.max(3, Math.min(97, n));
    const move = (ev) => this.#patch(id, { x: clamp(ox + ((ev.clientX - sx) / rect.width) * 100), y: clamp(oy + ((ev.clientY - sy) / rect.height) * 100) });
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  }

  #renderTextPanel() {
    const panel = this.#r.textPanel;
    panel.hidden = !this.#textOpen;
    this.#r.zoomRow.hidden = this.#textOpen;
    if (!this.#textOpen) { panel.replaceChildren(); return; }
    const cur = this.#texts.find((t) => t.id === this.#sel) || null;
    const chips = this.#texts
      .map((t, i) => {
        const label = t.text.trim() === '' ? `Text ${i + 1}` : t.text.trim().split('\n')[0];
        return `<button class="v2-pchip ${t.id === this.#sel ? 'on' : ''}" type="button" data-pick="${t.id}">${chipEsc(label)}</button>`;
      })
      .join('');
    const add = this.#texts.length < 5 ? `<button class="v2-pchip add" type="button" data-addtext>${icon('plus', { size: 16, extra: 'stroke-width="2.2"' })}Add text</button>` : '';
    const swatches = TEXT_COLORS.map(
      (c) => `<button class="v2-swb ${cur && cur.col === c.id ? 'on' : ''}" type="button" data-col="${c.id}" aria-label="${c.label} text"><span class="v2-swd" style="background:${colHex(c.id)}"></span></button>`,
    ).join('');
    panel.innerHTML = `
      <div style="display:flex;align-items:center;gap:6px">
        <div class="v2-chips" style="flex:1;min-width:0">${chips}${add}</div>
        ${cur ? `<button class="v2-ib" type="button" data-deltext aria-label="Delete this text" style="width:44px;height:40px;color:var(--v2-danger)">${icon('trash', { size: 20 })}</button>` : ''}
      </div>
      ${cur ? `
      <textarea class="v2-ta" rows="2" data-r="text" placeholder="Type your text. Press Enter for a new line.">${chipEsc(cur.text)}</textarea>
      <div class="v2-range">
        <span class="lbl" style="font-size:12px">A</span>
        <input type="range" min="6" max="40" step="1" value="${cur.size}" data-r="size" style="flex:1" aria-label="Text size" />
        <span class="lbl" style="font-size:20px">A</span>
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between">
        <div class="v2-swatches">${swatches}</div>
        <button class="v2-tg ${cur.bold ? 'on' : ''}" type="button" data-bold aria-label="Bold" aria-pressed="${cur.bold}">B</button>
      </div>
      <div style="display:flex;gap:8px">
        <div class="v2-segs" style="flex:0 0 118px">
          ${['left', 'center', 'right'].map((a) => `<button class="v2-seg ${cur.align === a ? 'on' : ''}" type="button" data-align="${a}" aria-label="Align ${a}">${alignIcon(a)}</button>`).join('')}
        </div>
        <div class="v2-segs" style="flex:1">
          ${[['none', 'Plain'], ['shadow', 'Shadow'], ['box', 'Box']].map(([v, l]) => `<button class="v2-seg ${cur.back === v ? 'on' : ''}" type="button" data-back="${v}">${l}</button>`).join('')}
        </div>
      </div>` : ''}`;

    panel.querySelectorAll('[data-pick]').forEach((b) => (b.onclick = () => { this.#sel = Number(b.dataset.pick); this.schedule(); }));
    const addBtn = panel.querySelector('[data-addtext]');
    if (addBtn) addBtn.onclick = () => this.#addText();
    const del = panel.querySelector('[data-deltext]');
    if (del) del.onclick = () => {
      this.#texts = this.#texts.filter((t) => t.id !== this.#sel);
      this.#sel = this.#texts.length ? this.#texts[this.#texts.length - 1].id : null;
      this.schedule();
    };
    if (!cur) return;
    const ta = panel.querySelector('[data-r="text"]');
    ta.oninput = () => this.#patch(cur.id, { text: ta.value });
    panel.querySelector('[data-r="size"]').oninput = (e) => this.#patch(cur.id, { size: Number(e.target.value) });
    panel.querySelectorAll('[data-col]').forEach((b) => (b.onclick = () => this.#patch(cur.id, { col: b.dataset.col })));
    panel.querySelector('[data-bold]').onclick = () => this.#patch(cur.id, { bold: !cur.bold });
    panel.querySelectorAll('[data-align]').forEach((b) => (b.onclick = () => this.#patch(cur.id, { align: b.dataset.align })));
    panel.querySelectorAll('[data-back]').forEach((b) => (b.onclick = () => this.#patch(cur.id, { back: b.dataset.back })));
  }

  #syncTools() {
    const r = this.#r;
    r.fitLabel.textContent = this.#fit === 'fill' ? 'Fill' : 'Fit';
    const n = this.#texts.length;
    r.textLabel.textContent = n > 1 ? `Text · ${n}` : 'Text';
    r.textIcon.classList.toggle('on', this.#textOpen || n > 0);
    const changed = this.#zoom !== 1 || this.#angle % 360 !== 0 || this.#fit !== 'fill' || n > 0 || Boolean(this.#image);
    r.reset.hidden = !changed;
    r.empty.hidden = Boolean(this.#image);
    r.hint.textContent = this.#textOpen ? 'Drag text on the picture to move it' : 'Drag to move · pinch or scroll to zoom';
    r.send.disabled = !this.hasContent;
  }

  #openColor() {
    this.#r.sheetWrap.classList.add('open');
    this.#renderColorSheet();
  }
  #closeColor() {
    this.#r.sheetWrap.classList.remove('open');
  }
  // Built once, then only classes and values change: the panel keeps one
  // fixed height, so the preview above it never resizes while you compare.
  #colorBuilt = false;
  #renderColorSheet() {
    const sheet = this.#r.sheet;
    if (!this.#colorBuilt) {
      this.#colorBuilt = true;
      const smooth = 'conic-gradient(from 210deg,#c0392b,#f2c230,#2f9e54,#2d6cdf,#7a3ff2,#c0392b)';
      const pre = (id, label, filter) => `<button class="v2-pre" type="button" data-preset="${id}"><span class="sw"><span style="display:block;width:100%;height:100%;background:${smooth};${filter}"></span></span>${label}</button>`;
      sheet.innerHTML = `
        <div class="v2-cs-head">
          <div class="v2-cs-title">Color &amp; dithering</div>
          <button class="v2-link" type="button" data-creset>Reset</button>
          <button class="v2-cs-done" type="button" data-cdone>Done</button>
        </div>
        <div class="v2-segs" role="group" aria-label="Dithering">
          <button class="v2-seg" type="button" data-dither="app">Kodak app</button>
          <button class="v2-seg" type="button" data-dither="photo">Smooth</button>
          <button class="v2-seg" type="button" data-dither="flat">Solid</button>
        </div>
        <div class="v2-cs-presets">
          ${pre('original', 'Original', '')}
          ${pre('auto', 'Auto', 'filter:brightness(1.08) contrast(1.14) saturate(1.3)')}
          ${pre('vivid', 'Vivid', 'filter:brightness(1.05) contrast(1.25) saturate(1.5)')}
          ${pre('soft', 'Soft', 'filter:brightness(1.1) contrast(.9) saturate(.84) sepia(.08)')}
          ${pre('bw', 'B & W', 'filter:saturate(0) contrast(1.1)')}
        </div>
        <button class="v2-cs-fine" type="button" data-fine aria-expanded="false">
          <span>Fine-tune</span><span class="h" data-finehint></span>${icon('down', { size: 20 })}
        </button>
        <div data-finewrap hidden>
          ${['brightness', 'contrast', 'saturation', 'warmth'].map((k) => `
          <label class="v2-cs-row">
            <span class="k">${k[0].toUpperCase()}${k.slice(1)}</span>
            <input type="range" min="-50" max="50" step="1" data-tune="${k}" />
            <span class="v" data-val="${k}"></span>
          </label>`).join('')}
        </div>`;

      sheet.querySelector('[data-fine]').onclick = () => { this.#color.fine = !this.#color.fine; this.#syncColor(); };

      sheet.querySelectorAll('[data-dither]').forEach((b) => (b.onclick = () => { this.#color.dither = b.dataset.dither; this.#syncColor(); this.schedule(); }));
      sheet.querySelectorAll('[data-preset]').forEach((b) => (b.onclick = () => {
        this.#color = { ...this.#color, ...PRESETS[b.dataset.preset], preset: b.dataset.preset };
        this.#syncColor();
        this.schedule();
      }));
      sheet.querySelectorAll('[data-tune]').forEach((inp) => (inp.oninput = () => {
        this.#color[inp.dataset.tune] = Number(inp.value);
        this.#color.preset = null;
        this.#syncColor();
        this.schedule();
      }));
      sheet.querySelector('[data-creset]').onclick = () => { this.#color = { ...PRESETS.original, dither: 'app', preset: 'original', fine: this.#color.fine }; this.#syncColor(); this.schedule(); };
      sheet.querySelector('[data-cdone]').onclick = () => this.#closeColor();
    }
    this.#syncColor();
  }
  #syncColor() {
    if (!this.#colorBuilt) return;
    const c = this.#color;
    const sheet = this.#r.sheet;
    // Older state may still say "none"; it is the same output as "flat".
    const dither = c.dither === 'app' || c.dither === 'photo' ? c.dither : 'flat';
    sheet.querySelectorAll('[data-dither]').forEach((b) => {
      b.classList.toggle('on', b.dataset.dither === dither);
      b.setAttribute('aria-pressed', String(b.dataset.dither === dither));
    });
    sheet.querySelectorAll('[data-preset]').forEach((b) => b.classList.toggle('on', b.dataset.preset === c.preset));
    sheet.querySelectorAll('[data-tune]').forEach((inp) => {
      if (Number(inp.value) !== c[inp.dataset.tune]) inp.value = c[inp.dataset.tune];
    });
    sheet.querySelectorAll('[data-val]').forEach((out) => (out.textContent = sign(c[out.dataset.val])));
    sheet.querySelector('[data-finewrap]').hidden = !c.fine;
    sheet.querySelector('[data-fine]').setAttribute('aria-expanded', String(Boolean(c.fine)));
    // Fixed-width slot, so the label does not shift when this appears.
    sheet.querySelector('[data-finehint]').textContent = c.preset ? '' : 'Custom';
  }

  // ---- render + composite ----
  schedule() {
    if (this.#raf) return;
    this.#raf = true;
    requestAnimationFrame(() => { this.#raf = false; this.render(); });
  }

  render() {
    // Show exactly what will be sent: the same composite, dithered to the
    // six inks. Typed text is drawn here too, so its DOM layer is only a
    // transparent drag handle (see #layerStyle).
    if (this.hasContent) paintCodes(this.#r.preview, this.compositeCodes());
    else this.#drawPhoto(this.#r.preview.getContext('2d', { willReadFrequently: true }));
    this.#r.preview.style.cssText = '';
    this.#renderLayers();
    this.#renderTextPanel();
    this.#syncTools();
  }

  #applyColor(data) {
    const c = this.#color;
    adjust(data, { brightness: c.brightness * 2, contrast: c.contrast * 2, saturation: c.saturation * 2 });
    if (c.warmth) {
      const w = c.warmth * 0.6;
      for (let i = 0; i < data.length; i += 4) {
        data[i] = Math.max(0, Math.min(255, data[i] + w));
        data[i + 2] = Math.max(0, Math.min(255, data[i + 2] - w));
      }
    }
  }
  #drawLayer(ctx, t) {
    const text = t.text.trim();
    if (!text) return;
    const size = (t.size / 100) * W;
    ctx.font = `${t.bold ? 800 : 500} ${size}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.textAlign = t.align;
    ctx.textBaseline = 'middle';
    const cx = (t.x / 100) * W;
    const lines = text.split('\n');
    const lh = size * 1.15;
    const top = (t.y / 100) * H - ((lines.length - 1) * lh) / 2;
    const dark = t.col === 'k';
    if (t.back === 'box') {
      const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
      const padX = size * 0.45;
      const padY = size * 0.2;
      const bw = widest + padX * 2;
      const bh = lines.length * lh + padY * 2;
      const bx = t.align === 'left' ? cx - padX : t.align === 'right' ? cx - widest - padX : cx - bw / 2;
      ctx.fillStyle = dark ? 'rgba(255,255,255,0.85)' : 'rgba(0,0,0,0.62)';
      ctx.beginPath();
      ctx.roundRect(bx, top - lh / 2 - padY, bw, bh, size * 0.3);
      ctx.fill();
    } else if (t.back === 'shadow') {
      ctx.shadowColor = dark ? 'rgba(255,255,255,0.75)' : 'rgba(0,0,0,0.7)';
      ctx.shadowBlur = size * 0.35;
    }
    ctx.fillStyle = colHex(t.col);
    lines.forEach((line, i) => ctx.fillText(line, cx, top + i * lh, W));
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';
  }

  compositeCodes() {
    const { ctx } = this.#work;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.#drawPhoto(ctx);
    if (this.#image) {
      const px = ctx.getImageData(0, 0, W, H);
      this.#applyColor(px.data);
      ctx.putImageData(px, 0, 0);
    }
    for (const t of this.#texts) this.#drawLayer(ctx, t);
    const dither = { app: 'vendor', photo: 'floyd-steinberg' }[this.#color.dither] ?? 'none';
    return toCodes(ctx, { dither });
  }

  #send = { reset() {} };
}

const chipEsc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const alignIcon = (a) => {
  const d = a === 'left' ? 'M4 6h16M4 12h10M4 18h13' : a === 'right' ? 'M4 6h16M10 12h10M7 18h13' : 'M4 6h16M7 12h10M5.5 18h13';
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="${d}"/></svg>`;
};
