// V2 Calendar and Countdown. Both are modes of the tag itself: we send a
// background and the tag draws the date / the number of days on top of it. So
// the preview shows background + a sample of what the tag draws, while the file
// we send is the background alone. For a countdown the background also carries
// the title and the "DAYS LEFT" label, which the tag does not draw; both can be
// dragged and resized in the preview. A custom background photo can be dragged
// in the preview too.

import {
  CALENDAR_LAYOUTS,
  COUNTDOWN_TEMPLATES,
  COUNTDOWN_TEXT,
  COUNTDOWN_TEXT_SIZE,
  countdownTextLayout,
  daysUntil,
  drawCalendarDate,
  drawCountdownNumber,
  drawCountdownText,
} from '../draw.js';
import { codesToRgba } from '../image.js';
import { images, load, save, settings } from '../store.js';
import { paintCodes, toCodes, toast, workCanvas } from '../ui.js';
import { encode } from '../shared.js';
import { escapeHtml, icon, rememberShown, wireSend } from './kit.js';
import { EXACT_STATE, blobFromCodes, editPicture, picker } from './picker.js';

const state = load('widgets', {
  calendar: { layout: 1 },
  countdown: { template: 1, title: '', date: '', text: {} },
});
const persist = () => save('widgets', state);
const custom = { calendar: undefined, countdown: undefined }; // undefined = not loaded yet
const work = workCanvas();

async function customOf(kind) {
  if (custom[kind] === undefined) custom[kind] = await images.get(`background:${kind}`);
  return custom[kind];
}

function paintCustom(ctx, background) {
  // Pure palette colours, so quantising again gives back exactly the same codes.
  ctx.putImageData(new ImageData(codesToRgba(background, { panelColours: false }), 240, 240), 0, 0);
}

function fresh() {
  const { ctx } = work;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, 240, 240);
  return ctx;
}

/**
 * Choose or re-edit the background photo in the shared editor. Must be called
 * straight from a click: for a new photo the file picker opens first.
 */
async function pickBackground(kind) {
  const current = custom[kind];
  const saved = current ? (await images.getRaw(`background:${kind}:src`)) ?? (await blobFromCodes(current)) : null;
  return applyBackground(kind, await editPicture({
    title: 'Background photo',
    cta: 'Use this photo',
    blob: saved,
    state: saved ? state[kind].edit ?? EXACT_STATE : null,
    removable: Boolean(current),
  }));
}

/** First photo: open the file picker during the click, then the editor. */
function pickNewBackground(kind) {
  return editPicture({ title: 'Background photo', cta: 'Use this photo', pickFile: true }).then((result) => applyBackground(kind, result));
}

async function applyBackground(kind, result) {
  if (!result) return false;
  if (result.action === 'remove') {
    await clearBackground(kind);
    return true;
  }
  custom[kind] = result.codes;
  delete source[kind];
  state[kind].edit = result.state;
  persist();
  await images.set(`background:${kind}`, result.codes);
  if (result.blob) await images.set(`background:${kind}:src`, result.blob);
  return true;
}

async function clearBackground(kind) {
  custom[kind] = null;
  delete source[kind];
  delete state[kind].edit;
  persist();
  await images.delete(`background:${kind}`);
  await images.delete(`background:${kind}:src`);
}

// ---- moving the background photo from the preview ----

const source = {}; // kind -> the original photo file

async function sourceOf(kind) {
  if (source[kind]) return source[kind];
  let blob = await images.getRaw(`background:${kind}:src`);
  if (!blob) {
    // A photo from before originals were kept: its saved pixels become the original.
    blob = await blobFromCodes(custom[kind]);
    await images.set(`background:${kind}:src`, blob);
    state[kind].edit = structuredClone(EXACT_STATE);
    persist();
  }
  return (source[kind] = blob);
}

/** Shift the background photo by (dx, dy) panel pixels and re-render it. */
async function moveBackground(kind, dx, dy) {
  const blob = await sourceOf(kind);
  const edit = (state[kind].edit ??= structuredClone(EXACT_STATE));
  edit.pan = { x: (edit.pan?.x ?? 0) + dx, y: (edit.pan?.y ?? 0) + dy };
  const result = await picker().recompose(blob, edit);
  if (!result) return;
  custom[kind] = result.codes;
  state[kind].edit = result.state;
}

async function commitBackground(kind) {
  persist();
  await images.set(`background:${kind}`, custom[kind]);
}

/**
 * Drag handling for a 240 px preview canvas. `pick(x, y)` says what is under
 * the pointer (null = nothing draggable); `move(target, dx, dy)` and
 * `end(target)` do the work. Distances are in panel pixels.
 */
function wireDrag(canvas, { pick, move, end }) {
  let drag = null;
  const scale = () => 240 / (canvas.getBoundingClientRect().width || 240);
  canvas.style.touchAction = 'none';
  canvas.style.cursor = 'grab';
  canvas.addEventListener('pointerdown', (event) => {
    const box = canvas.getBoundingClientRect();
    const target = pick((event.clientX - box.left) * scale(), (event.clientY - box.top) * scale());
    if (target === null || target === undefined) return;
    drag = { target, id: event.pointerId, x: event.clientX, y: event.clientY };
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // The pointer is already gone; the drag then ends with the next event.
    }
    event.preventDefault();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const k = scale();
    move(drag.target, (event.clientX - drag.x) * k, (event.clientY - drag.y) * k);
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  const up = (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const { target } = drag;
    drag = null;
    end(target);
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
}

/**
 * Background moves re-render the photo, which can take longer than a frame:
 * collect the distance and run one render at a time.
 */
function backgroundMover(kind, repaint) {
  let pending = { x: 0, y: 0 };
  let running = null;
  const run = async () => {
    while (pending.x || pending.y) {
      const { x, y } = pending;
      pending = { x: 0, y: 0 };
      await moveBackground(kind, x, y);
      repaint();
    }
    running = null;
  };
  return {
    move(dx, dy) {
      pending.x += dx;
      pending.y += dy;
      running ??= run();
    },
    async finish() {
      await running;
      await commitBackground(kind);
    },
  };
}

const backgroundRow = (has) => `
  <div class="v2-card">
    <div class="v2-row first" style="cursor:default">
      <span style="width:36px;height:36px;border-radius:8px;overflow:hidden;flex:0 0 auto;background:var(--v2-surface2)"><canvas width="240" height="240" data-r="bgThumb" style="width:100%;height:100%;display:block"></canvas></span>
      <span style="flex:1;font-size:15px;font-weight:600">${has ? 'Your photo' : 'Background'}</span>
      ${has ? '<button class="v2-link v2-danger-link" type="button" data-r="bgClear" style="height:44px;padding:0 8px">Remove</button>' : ''}
      <button class="v2-link" type="button" data-r="bgPick" style="height:44px;padding:0 4px">${has ? 'Edit' : 'Use a photo'}</button>
    </div>
  </div>`;

// ---------- calendar ----------

const CAL_NAMES = ['Flip', 'Poster', 'Film', 'Stripes', 'Frame', 'Block'];

function calendarCodes(layout, background, withDate) {
  const ctx = fresh();
  if (background) paintCustom(ctx, background);
  else CALENDAR_LAYOUTS[layout - 1].draw(ctx);
  if (withDate) drawCalendarDate(ctx, layout, new Date());
  return toCodes(ctx, { dither: 'none' });
}

export function initCalendar(root) {
  async function render() {
    const bg = await customOf('calendar');
    const layout = state.calendar.layout;
    root.innerHTML = `
      <div class="v2-bar">
        <button class="v2-ib" type="button" data-nav="home" aria-label="Back">${icon('back', { size: 24 })}</button>
        <div class="v2-title">Calendar</div>
      </div>
      <div class="v2-scroll" style="display:flex;flex-direction:column">
        <div style="flex:1 0 auto;display:flex;flex-direction:column;gap:12px;align-items:center;justify-content:center;padding:4px 16px 8px">
          <div class="v2-frame lg"><div class="v2-face"><canvas width="240" height="240" data-r="preview"></canvas></div></div>
          <div class="v2-note">The tag draws today's date itself and updates it daily.${bg ? ' Drag the photo to move it.' : ''}</div>
        </div>
        <div style="padding:8px 0 0 16px">
          <div class="v2-sec" style="margin-bottom:8px">Style</div>
          <div class="v2-thumbs" style="padding-right:16px">
            ${CALENDAR_LAYOUTS.map((l, i) => `
              <button class="v2-th ${l.id === layout ? 'on' : ''}" type="button" data-layout="${l.id}">
                <div class="thumb"><canvas width="240" height="240"></canvas></div><div class="thl">${CAL_NAMES[i]}</div>
              </button>`).join('')}
          </div>
        </div>
        <div style="padding:12px 16px 16px">${backgroundRow(Boolean(bg))}</div>
      </div>
      <div class="v2-footer"><button class="v2-cta" type="button" data-r="send">Send to tag</button></div>`;

    const q = (name) => root.querySelector(`[data-r="${name}"]`);
    paintCodes(q('preview'), calendarCodes(layout, bg, true));
    paintCodes(q('bgThumb'), calendarCodes(layout, bg, false));
    if (bg) {
      const mover = backgroundMover('calendar', () => paintCodes(q('preview'), calendarCodes(layout, custom.calendar, true)));
      wireDrag(q('preview'), {
        pick: () => 'photo',
        move: (_, dx, dy) => mover.move(dx, dy),
        end: async () => { await mover.finish(); render(); },
      });
    }
    for (const node of root.querySelectorAll('[data-layout]')) {
      const id = Number(node.dataset.layout);
      paintCodes(node.querySelector('canvas'), calendarCodes(id, bg, true));
      node.onclick = () => { state.calendar.layout = id; persist(); render(); };
    }
    q('bgPick').onclick = async () => { if (await (bg ? pickBackground('calendar') : pickNewBackground('calendar'))) render(); };
    if (q('bgClear')) q('bgClear').onclick = async () => { await clearBackground('calendar'); render(); };

    wireSend(q('send'), {
      title: 'Starting calendar',
      done: 'Calendar is on. The tag updates the date by itself.',
      task: (t, onProgress) =>
        t.activateCalendar(encode(calendarCodes(state.calendar.layout, custom.calendar, false)), state.calendar.layout, { fast: settings.fast, onProgress }),
      onDone: () => rememberShown('calendar', 'Calendar', calendarCodes(state.calendar.layout, custom.calendar, true)),
    });
  }
  return { show: render };
}

// ---------- countdown ----------

const CD_NAMES = ['Ticket', 'Checkers', 'Racing', 'Ring'];

/** Unix seconds of the chosen day (local midnight), or NaN. Accepts old date-time values too. */
function targetUnix() {
  const value = state.countdown.date;
  if (!value) return NaN;
  return Math.floor(new Date(value.includes('T') ? value : `${value}T00:00`).getTime() / 1000);
}

/** The number shown in previews: the real one once a date is picked, else a sample. */
function previewDays() {
  const target = targetUnix();
  return Number.isNaN(target) ? 30 : daysUntil(target);
}

const textOptions = () => ({ title: state.countdown.title, days: previewDays(), overrides: state.countdown.text });

function countdownCodes(template, background, withNumber) {
  const ctx = fresh();
  if (background) paintCustom(ctx, background);
  else COUNTDOWN_TEMPLATES[template - 1].draw(ctx);
  drawCountdownText(ctx, template, textOptions());
  if (withNumber) drawCountdownNumber(ctx, template, previewDays());
  return toCodes(ctx, { dither: 'none' });
}

export function initCountdown(root) {
  let built = false;
  let sel = 'title'; // which text the size slider and the outline belong to
  state.countdown.text ??= {};

  const layout = () => countdownTextLayout(work.ctx, state.countdown.template, textOptions());

  function paintPreview() {
    const q = (name) => root.querySelector(`[data-r="${name}"]`);
    paintCodes(q('preview'), countdownCodes(state.countdown.template, custom.countdown, true));
    const item = layout().find((x) => x.key === sel);
    const outline = q('outline');
    outline.hidden = !item;
    if (item) {
      const [x, y, w, h] = item.box;
      outline.style.cssText = `left:${(x - 3) / 2.4}%;top:${(y - 2) / 2.4}%;width:${(w + 6) / 2.4}%;height:${(h + 4) / 2.4}%`;
    }
  }

  function paint() {
    const bg = custom.countdown;
    const template = state.countdown.template;
    const q = (name) => root.querySelector(`[data-r="${name}"]`);
    paintPreview();
    paintCodes(q('bgThumb'), bg ?? countdownCodes(template, null, false));
    for (const node of root.querySelectorAll('[data-template]')) {
      const id = Number(node.dataset.template);
      node.classList.toggle('on', id === template);
      paintCodes(node.querySelector('canvas'), countdownCodes(id, bg, true));
    }
    for (const node of root.querySelectorAll('[data-text]')) node.classList.toggle('on', node.dataset.text === sel);
    const item = layout().find((x) => x.key === sel);
    q('size').value = item?.size ?? COUNTDOWN_TEXT[template][sel].size;
    q('size').disabled = !item;
    const moved = state.countdown.text[sel];
    q('textReset').hidden = !moved || !Object.keys(moved).length;
    const target = targetUnix();
    const drag = bg ? ' Drag the text or the photo to move it.' : ' Drag the text to move it.';
    q('note').textContent = (Number.isNaN(target)
      ? 'Pick a date. The preview shows a sample number.'
      : target <= Date.now() / 1000
        ? 'That date has passed. Pick one in the future.'
        : 'The tag counts the days down by itself.') + drag;
  }

  async function build() {
    const bg = await customOf('countdown');
    const c = state.countdown;
    root.innerHTML = `
      <div class="v2-bar">
        <button class="v2-ib" type="button" data-nav="home" aria-label="Back">${icon('back', { size: 24 })}</button>
        <div class="v2-title">Countdown</div>
      </div>
      <div class="v2-scroll" style="display:flex;flex-direction:column">
        <div style="flex:1 0 auto;display:flex;flex-direction:column;gap:10px;align-items:center;justify-content:center;padding:4px 16px 8px">
          <div class="v2-frame" style="width:min(224px,34vh)"><div class="v2-face"><canvas width="240" height="240" data-r="preview"></canvas><div class="v2-textbox" data-r="outline" hidden></div></div></div>
          <div class="v2-note" data-r="note"></div>
        </div>
        <div style="padding:8px 16px 16px;display:flex;flex-direction:column;gap:14px">
          <div>
            <label for="v2cdTitle" class="v2-field">Counting down to</label>
            <div style="display:flex;gap:8px">
              <input id="v2cdTitle" class="v2-input" type="text" maxlength="24" placeholder="e.g. Birthday" value="${escapeHtml(c.title)}" style="flex:1;min-width:0" />
              <input class="v2-input" type="date" data-r="date" aria-label="Date" value="${escapeHtml(c.date.slice(0, 10))}" style="flex:0 0 150px;padding:0 10px;font-size:15px" />
            </div>
          </div>
          <div>
            <div style="display:flex;align-items:center;justify-content:space-between">
              <div class="v2-field">Text size</div>
              <button class="v2-link" type="button" data-r="textReset" style="height:32px;padding:0 4px" hidden>Reset</button>
            </div>
            <div style="display:flex;align-items:center;gap:12px">
              <div class="v2-segs" style="flex:0 0 auto">
                <button class="v2-seg" type="button" data-text="title" style="padding:0 12px">Title</button>
                <button class="v2-seg" type="button" data-text="days" style="padding:0 12px;white-space:nowrap">Days label</button>
              </div>
              <input type="range" min="${COUNTDOWN_TEXT_SIZE.min}" max="${COUNTDOWN_TEXT_SIZE.max}" step="1" data-r="size" aria-label="Text size" style="flex:1;min-width:0" />
            </div>
          </div>
          <div>
            <div class="v2-field">Style</div>
            <div style="display:flex;gap:4px">
              ${COUNTDOWN_TEMPLATES.map((t, i) => `
                <button class="v2-th" type="button" data-template="${t.id}" style="flex:1">
                  <div class="thumb" style="width:66px;height:66px"><canvas width="240" height="240"></canvas></div><div class="thl">${CD_NAMES[i]}</div>
                </button>`).join('')}
            </div>
          </div>
          ${backgroundRow(Boolean(bg))}
        </div>
      </div>
      <div class="v2-footer"><button class="v2-cta" type="button" data-r="send">Send to tag</button></div>`;

    const q = (name) => root.querySelector(`[data-r="${name}"]`);
    root.querySelector('#v2cdTitle').oninput = (e) => { c.title = e.target.value; persist(); paint(); };
    q('date').oninput = (e) => { c.date = e.target.value; persist(); paint(); };
    for (const node of root.querySelectorAll('[data-text]')) node.onclick = () => { sel = node.dataset.text; paint(); };
    q('size').oninput = (e) => {
      c.text[sel] = { ...c.text[sel], size: Number(e.target.value) };
      persist();
      paintPreview();
    };
    q('size').onchange = () => paint();
    q('textReset').onclick = () => { delete c.text[sel]; persist(); paint(); };

    const mover = backgroundMover('countdown', paintPreview);
    wireDrag(q('preview'), {
      // Text wins over the photo; a little slack makes small text easy to grab.
      pick: (x, y) => {
        const hit = layout().find(({ box: [bx, by, bw, bh] }) => x >= bx - 10 && x <= bx + bw + 10 && y >= by - 10 && y <= by + bh + 10);
        if (hit) { sel = hit.key; paint(); return hit.key; }
        return custom.countdown ? 'photo' : null;
      },
      move: (target, dx, dy) => {
        if (target === 'photo') return mover.move(dx, dy);
        const item = layout().find((x) => x.key === target);
        if (!item) return;
        c.text[target] = { ...c.text[target], x: Math.max(0, Math.min(240, item.x + dx)), y: Math.max(0, Math.min(240, item.y + dy)) };
        paintPreview();
      },
      end: async (target) => {
        if (target === 'photo') await mover.finish();
        else persist();
        paint();
      },
    });
    for (const node of root.querySelectorAll('[data-template]')) node.onclick = () => { c.template = Number(node.dataset.template); persist(); paint(); };
    q('bgPick').onclick = async () => { if (await (bg ? pickBackground('countdown') : pickNewBackground('countdown'))) build(); };
    if (q('bgClear')) q('bgClear').onclick = async () => { await clearBackground('countdown'); build(); };

    wireSend(q('send'), {
      title: 'Starting countdown',
      done: 'Countdown is on. The tag counts the days by itself.',
      check: () => {
        const target = targetUnix();
        if (Number.isNaN(target)) { toast('Pick the date to count down to.', { error: true }); return false; }
        if (target <= Date.now() / 1000) { toast('Pick a date in the future.', { error: true }); return false; }
        return true;
      },
      task: (t, onProgress) =>
        t.startCountdown(encode(countdownCodes(c.template, custom.countdown, false)), c.template, targetUnix(), { fast: settings.fast, onProgress }),
      onDone: () => rememberShown('countdown', 'Countdown', countdownCodes(c.template, custom.countdown, true)),
    });
    built = true;
    paint();
  }

  return {
    async show() {
      if (!built) await build();
      else paint();
    },
  };
}
