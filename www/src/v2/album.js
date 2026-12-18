// V2 Album: an ordered list of up to 12 pictures. "Button press" stores them as
// the tag's album; "Automatically" stores them as its slideshow.
//
// Add picks one or more files and drops them straight in. Tap a picture to
// select it: it then shows remove and download buttons, and a second tap opens
// it in the editor (crop, text, colours, replace). Drag a picture to change
// the order: straight away with a mouse, after a short hold on touch. Dragging
// onto the bar that replaces the Send button during a drag also removes it.
// The last removal can be undone.

import { SLOT_COUNT } from '../tag.js';
import { images, load, save, settings } from '../store.js';
import { runJob } from '../session.js';
import { confirmDialog, paintCodes, toast } from '../ui.js';
import { encode } from '../shared.js';
import { icon, rememberShown, wireSend } from './kit.js';
import { EXACT_STATE, blobFromCodes, editPicture, quickPicture } from './picker.js';

const state = load('v2album', { order: [], next: 1, mode: 'manual', days: 1, shuffle: false, migrated: false, edits: {} });
state.edits ??= {};
const persist = () => save('v2album', state);
const key = (id) => `v2album:${id}`;
const srcKey = (id) => `v2album:${id}:src`;
const cache = new Map(); // id -> codes
let menu = false;
let selected = null; // id of the tapped picture, which shows its actions

const kind = () => (state.mode === 'manual' ? 'album' : 'slideshow');
const TIPS = {
  album: 'Tip: press the button on the back of the tag to flip through the album. If the tag is asleep, the first press wakes it and the second changes the picture.',
  slideshow: 'The tag will now change picture by itself. Pressing the button on the back skips ahead.',
};
const HOLD_MS = 280; // touch: hold this long before a drag starts, so the list can still scroll
const SLOP = 7; // px of movement that turns a mouse press into a drag, or cancels a touch hold

async function codesOf(id) {
  if (!cache.has(id)) cache.set(id, await images.get(key(id)));
  return cache.get(id);
}

async function store(id, result) {
  cache.set(id, result.codes);
  await images.set(key(id), result.codes);
  if (result.blob) await images.set(srcKey(id), result.blob);
  state.edits[id] = result.state;
  persist();
}

async function discard(id) {
  cache.delete(id);
  delete state.edits[id];
  await images.delete(key(id));
  await images.delete(srcKey(id));
}

/** Bring over pictures prepared in the old Albums screen, once. */
async function migrate() {
  if (state.migrated) return;
  state.migrated = true;
  if (!state.order.length) {
    for (let slot = 1; slot <= SLOT_COUNT; slot++) {
      const codes = await images.get(`album:${slot}`);
      if (!codes) continue;
      const id = state.next++;
      await images.set(key(id), codes);
      cache.set(id, codes);
      state.order.push(id);
    }
  }
  persist();
}

export function initAlbum(root) {
  /**
   * Take a picture out of the list. Its data is kept until the next removal
   * (or the next visit to this screen) so the removal can be undone.
   */
  async function remove(id) {
    const index = state.order.indexOf(id);
    if (index < 0) return;
    if (selected === id) selected = null;
    await emptyTrash();
    state.order.splice(index, 1);
    state.trash = { id, index };
    persist();
    await render();
  }
  async function emptyTrash() {
    if (!state.trash) return;
    const { id } = state.trash;
    delete state.trash;
    await discard(id);
    persist();
  }
  async function undoRemove() {
    if (!state.trash) return;
    const { id, index } = state.trash;
    delete state.trash;
    if (state.order.length < SLOT_COUNT) state.order.splice(Math.min(index, state.order.length), 0, id);
    else await discard(id);
    persist();
    await render();
  }

  async function addFiles(files) {
    const room = SLOT_COUNT - state.order.length;
    const list = [...files].filter((f) => f.type.startsWith('image/'));
    if (list.length > room) toast(`Only ${room} more picture${room === 1 ? '' : 's'} fit. The rest were skipped.`, { error: true });
    for (const file of list.slice(0, room)) {
      const result = await quickPicture(file);
      if (!result) continue;
      const id = state.next++;
      await store(id, result);
      state.order.push(id);
      persist();
      await render();
    }
  }

  function select(id) {
    selected = id;
    for (const node of root.querySelectorAll('[data-pic]')) node.classList.toggle('on', Number(node.dataset.pic) === id);
  }

  /** Save the picture as it will look on the tag. */
  async function download(id) {
    const blob = await blobFromCodes(await codesOf(id));
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `slidetag-picture-${state.order.indexOf(id) + 1}.png`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  async function open(id) {
    const n = state.order.indexOf(id) + 1;
    // Pictures from before originals were kept reopen from their saved pixels.
    const blob = (await images.getRaw(srcKey(id))) ?? (await blobFromCodes(await codesOf(id)));
    const result = await editPicture({
      title: `Picture ${n}`,
      blob,
      state: state.edits[id] ?? EXACT_STATE,
      removable: true,
    });
    if (!result) return;
    if (result.action === 'remove') return remove(id);
    await store(id, result);
    render();
  }

  async function clearAll() {
    menu = false;
    const ok = await confirmDialog({
      title: 'Remove all pictures?',
      body: 'Clears this list. You can also erase them from the tag in the next step.',
      confirm: 'Remove all',
      danger: true,
    });
    if (!ok) return render();
    await emptyTrash();
    for (const id of state.order) await discard(id);
    state.order = [];
    persist();
    render();
    const alsoTag = await confirmDialog({
      title: 'Erase them from the tag too?',
      body: 'Every stored picture in this mode is erased from the tag.',
      confirm: 'Erase from tag',
      danger: true,
    });
    if (alsoTag) runJob('Deleting pictures', (t) => t.deleteAll(kind()), { done: 'Tag cleared.' });
  }

  // ---- drag to reorder ----

  function wireDrag(grid, zone) {
    const overZone = (event) => {
      const b = zone.getBoundingClientRect();
      return event.clientY >= b.top && event.clientX >= b.left && event.clientX <= b.right && event.clientY <= b.bottom;
    };
    let drag = null; // { id, node, ghost, dx, dy, pointerId }
    let press = null; // { id, node, x, y, pointerId, timer, touch }
    let suppressClick = false;

    const renumber = () => {
      [...grid.querySelectorAll('[data-pic]')].forEach((node, i) => {
        node.querySelector('.v2-num').textContent = i + 1;
      });
    };

    const begin = (event) => {
      const { node, id, pointerId } = press;
      const box = node.getBoundingClientRect();
      const ghost = node.cloneNode(true);
      ghost.classList.add('v2-ghostpic');
      ghost.style.width = `${box.width}px`;
      ghost.style.height = `${box.height}px`;
      ghost.style.left = `${box.left}px`;
      ghost.style.top = `${box.top}px`;
      const source = node.querySelector('canvas');
      ghost.querySelector('canvas').getContext('2d').drawImage(source, 0, 0);
      document.body.append(ghost);
      node.classList.add('v2-dragging');
      grid.classList.add('v2-sorting');
      root.classList.add('v2-album-dragging');
      drag = { id, node, ghost, dx: event.clientX - box.left, dy: event.clientY - box.top, pointerId };
      press = null;
      try {
        grid.setPointerCapture(pointerId);
      } catch {
        // The pointer may already be gone; the drag then simply ends on its own.
      }
      navigator.vibrate?.(8);
    };

    const move = (event) => {
      drag.ghost.style.left = `${event.clientX - drag.dx}px`;
      drag.ghost.style.top = `${event.clientY - drag.dy}px`;
      drag.hot = overZone(event);
      zone.classList.toggle('hot', drag.hot);
      drag.ghost.classList.toggle('v2-leaving', drag.hot);
      if (drag.hot) return;
      // Whichever tile the finger is over swaps places with the gap.
      const over = [...grid.querySelectorAll('[data-pic]')].find((node) => {
        if (node === drag.node) return false;
        const b = node.getBoundingClientRect();
        return event.clientX >= b.left && event.clientX <= b.right && event.clientY >= b.top && event.clientY <= b.bottom;
      });
      if (!over) return;
      const tiles = [...grid.querySelectorAll('[data-pic]')];
      const forward = tiles.indexOf(over) > tiles.indexOf(drag.node);
      grid.insertBefore(drag.node, forward ? over.nextSibling : over);
      renumber();
    };

    const end = (commit) => {
      clearTimeout(press?.timer);
      press = null;
      if (!drag) return;
      drag.ghost.remove();
      drag.node.classList.remove('v2-dragging');
      grid.classList.remove('v2-sorting');
      root.classList.remove('v2-album-dragging');
      zone.classList.remove('hot');
      const dropped = commit && drag.hot ? drag.id : null;
      drag = null;
      suppressClick = true;
      setTimeout(() => (suppressClick = false), 0);
      if (commit) {
        state.order = [...grid.querySelectorAll('[data-pic]')].map((node) => Number(node.dataset.pic));
        persist();
        if (dropped !== null) remove(dropped);
      } else {
        render();
      }
    };

    grid.addEventListener('pointerdown', (event) => {
      const node = event.target.closest('[data-pic]');
      if (!node || drag || event.target.closest('[data-x], [data-dl]') || (event.pointerType === 'mouse' && event.button !== 0)) return;
      const touch = event.pointerType !== 'mouse';
      press = { id: Number(node.dataset.pic), node, x: event.clientX, y: event.clientY, pointerId: event.pointerId, touch, timer: 0 };
      if (touch) press.timer = setTimeout(() => press && begin({ clientX: press.x, clientY: press.y }), HOLD_MS);
    });
    grid.addEventListener('pointermove', (event) => {
      if (drag) {
        if (event.pointerId === drag.pointerId) move(event);
        return;
      }
      if (!press || event.pointerId !== press.pointerId) return;
      const far = Math.hypot(event.clientX - press.x, event.clientY - press.y) > SLOP;
      if (!far) return;
      if (press.touch) {
        // Moved before the hold finished: the user is scrolling, not dragging.
        clearTimeout(press.timer);
        press = null;
      } else {
        begin(event);
        move(event);
      }
    });
    grid.addEventListener('pointerup', () => end(true));
    grid.addEventListener('pointercancel', () => end(false));
    // Once a drag has started, keep the page from scrolling under the finger.
    grid.addEventListener('touchmove', (event) => { if (drag) event.preventDefault(); }, { passive: false });
    grid.addEventListener('contextmenu', (event) => { if (event.target.closest('[data-pic]')) event.preventDefault(); });
    grid.addEventListener('click', (event) => {
      if (suppressClick) {
        event.stopPropagation();
        event.preventDefault();
        return;
      }
      const node = event.target.closest('[data-pic]');
      if (!node) return;
      const id = Number(node.dataset.pic);
      if (event.target.closest('[data-x]')) remove(id);
      else if (event.target.closest('[data-dl]')) download(id);
      else if (selected === id) open(id);
      else select(id);
    }, true);
    // Keyboard: Enter opens, Delete removes, arrow keys move the focused picture.
    grid.addEventListener('keydown', (event) => {
      const node = event.target.closest('[data-pic]');
      if (node && event.target === node && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        const id = Number(node.dataset.pic);
        return void (selected === id ? open(id) : select(id));
      }
      if (node && (event.key === 'Delete' || event.key === 'Backspace')) {
        event.preventDefault();
        return void remove(Number(node.dataset.pic));
      }
      const delta = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
      if (!node || !delta) return;
      const id = Number(node.dataset.pic);
      const i = state.order.indexOf(id);
      const j = i + delta;
      if (j < 0 || j >= state.order.length) return;
      event.preventDefault();
      [state.order[i], state.order[j]] = [state.order[j], state.order[i]];
      persist();
      render().then(() => root.querySelector(`[data-pic="${id}"]`)?.focus());
    });
  }

  const everyLabel = () => (state.days === 1 ? 'Every day' : `Every ${state.days} days`);

  async function render() {
    const count = state.order.length;
    const auto = state.mode === 'auto';
    root.innerHTML = `
      <div class="v2-bar" style="padding-right:4px">
        <button class="v2-ib" type="button" data-nav="home" aria-label="Back">${icon('back', { size: 24 })}</button>
        <div class="v2-title">Album<span style="font-size:14px;font-weight:500;color:var(--v2-muted);margin-left:10px">${count} of ${SLOT_COUNT}</span></div>
        <button class="v2-ib" type="button" data-r="menu" aria-label="More options" ${count ? '' : 'hidden'}>${icon('dots', { fill: true })}</button>
      </div>
      ${menu ? `
        <div style="position:absolute;right:10px;top:56px;z-index:2;background:var(--v2-surface2);border:1px solid var(--v2-line);border-radius:12px;box-shadow:0 10px 24px rgba(0,0,0,.5);overflow:hidden">
          <button type="button" data-r="clearAll" style="display:flex;align-items:center;gap:10px;height:48px;padding:0 16px;border:0;background:none;color:var(--v2-danger);font-size:14px;font-weight:600;cursor:pointer">${icon('trash', { size: 18 })}Remove all pictures</button>
        </div>` : ''}
      <div class="v2-scroll" style="padding:0 16px;display:flex;flex-direction:column;gap:12px">
        <div class="v2-grid" data-r="grid">
          ${state.order.map((id, n) => `
            <div class="v2-pic ${selected === id ? 'on' : ''}" role="button" tabindex="0" data-pic="${id}" aria-label="Picture ${n + 1}. Tap to select, tap again to edit, drag or use arrow keys to move">
              <canvas width="240" height="240"></canvas><span class="v2-num">${n + 1}</span>
              <span class="v2-editpill">Edit</span>
              <button class="v2-x" type="button" data-x aria-label="Remove picture ${n + 1}">${icon('close', { size: 16 })}</button>
              <button class="v2-x dl" type="button" data-dl aria-label="Download picture ${n + 1}">${icon('download', { size: 16 })}</button>
            </div>`).join('')}
          ${count < SLOT_COUNT ? `<button class="v2-add" type="button" data-r="add">${icon('plus', { size: 24 })}${count ? 'Add' : 'Add pictures'}</button>` : ''}
        </div>
        <input type="file" accept="image/*" multiple data-r="file" hidden />
        ${state.trash ? '<div class="v2-undo">Picture removed<button class="v2-link" type="button" data-r="undo" style="height:44px;padding:0 4px">Undo</button></div>' : ''}
        <div class="v2-note">${count > 1 ? 'Tap a picture to select it, tap again to edit. Hold and drag to change the order.' : count ? 'Tap the picture to select it, tap again to edit.' : 'Add up to 12 pictures. You can pick several at once.'}</div>
        <div style="display:flex;flex-direction:column;gap:10px;padding:14px 0 16px;border-top:1px solid var(--v2-surface2)">
          <div class="v2-sec">Change picture</div>
          <div class="v2-segs big">
            <button class="v2-seg ${auto ? '' : 'on'}" type="button" data-mode="manual">Button press</button>
            <button class="v2-seg ${auto ? 'on' : ''}" type="button" data-mode="auto">Automatically</button>
          </div>
          ${auto ? `
            <div style="display:flex;flex-direction:column;gap:8px">
              <div style="display:flex;justify-content:space-between;font-size:15px;font-weight:600"><span data-r="every">${everyLabel()}</span><span style="color:var(--v2-muted);font-weight:500;font-size:13px">1–30 days</span></div>
              <input type="range" min="1" max="30" step="1" value="${state.days}" data-r="days" aria-label="Days between pictures" style="margin:8px 0" />
            </div>
            <button type="button" role="switch" aria-checked="${state.shuffle}" data-r="shuffle" style="display:flex;align-items:center;justify-content:space-between;height:48px;padding:0;border:0;background:none;color:var(--v2-text);font-size:15px;font-weight:600;cursor:pointer">
              Shuffle the order
              <span style="position:relative;width:52px;height:32px;border-radius:999px;box-sizing:border-box;${state.shuffle ? 'background:var(--v2-accent);border:2px solid var(--v2-accent)' : 'background:var(--v2-surface2);border:2px solid var(--v2-muted2)'}"><span style="position:absolute;top:50%;border-radius:50%;transition:left .12s;${state.shuffle ? 'left:22px;width:24px;height:24px;margin-top:-12px;background:var(--v2-on-accent)' : 'left:6px;width:16px;height:16px;margin-top:-8px;background:var(--v2-muted2)'}"></span></span>
            </button>`
            : '<div class="v2-note">Press the button on the back of the tag to see the next picture.</div>'}
        </div>
      </div>
      <div class="v2-footer">
        <button class="v2-cta" type="button" data-r="send">Send to tag</button>
        <div class="v2-dropzone" data-r="zone">${icon('trash', { size: 20 })}Drop here to remove</div>
      </div>`;

    const q = (name) => root.querySelector(`[data-r="${name}"]`);
    for (const node of root.querySelectorAll('[data-pic]')) {
      codesOf(Number(node.dataset.pic)).then((codes) => codes && paintCodes(node.querySelector('canvas'), codes));
    }
    wireDrag(q('grid'), q('zone'));
    // A tap anywhere else puts the selection away.
    root.onclick = (event) => { if (selected !== null && !event.target.closest('[data-pic]')) select(null); };
    if (q('undo')) q('undo').onclick = undoRemove;
    q('menu').onclick = () => { menu = !menu; render(); };
    if (q('clearAll')) q('clearAll').onclick = clearAll;
    if (q('add')) q('add').onclick = () => q('file').click();
    q('file').onchange = (event) => {
      const files = [...event.target.files];
      event.target.value = '';
      addFiles(files);
    };
    for (const node of root.querySelectorAll('[data-mode]')) {
      node.onclick = () => { state.mode = node.dataset.mode; persist(); render(); };
    }
    if (q('days')) q('days').oninput = (e) => { state.days = Number(e.target.value); persist(); q('every').textContent = everyLabel(); };
    if (q('shuffle')) q('shuffle').onclick = () => { state.shuffle = !state.shuffle; persist(); render(); };

    q('send').disabled = count === 0;
    wireSend(q('send'), {
      title: () => (kind() === 'album' ? 'Updating album' : 'Updating slideshow'),
      label: count ? `Send ${count} picture${count > 1 ? 's' : ''} to tag` : 'Send to tag',
      tip: () => TIPS[kind()],
      done: () => `${state.order.length} picture${state.order.length > 1 ? 's' : ''} saved to the tag.`,
      check: () => {
        if (state.order.length) return true;
        toast('Add a picture first.', { error: true });
        return false;
      },
      task: async (t, onProgress) => {
        const items = [];
        for (const [n, id] of state.order.entries()) items.push({ slot: n + 1, file: encode(await codesOf(id)) });
        return t.applyCollection(
          { kind: kind(), items, replaceAll: true, shuffle: state.mode === 'auto' ? state.shuffle : false, intervalDays: state.days },
          { fast: settings.fast, onProgress },
        );
      },
      onDone: async () => rememberShown('album', state.mode === 'auto' ? 'Slideshow' : 'Album', await codesOf(state.order[0])),
    });
  }

  return {
    async show() {
      await migrate();
      await emptyTrash();
      menu = false;
      if (!state.order.includes(selected)) selected = null;
      await render();
    },
    /** Files dropped or pasted while this screen is open. */
    addFiles,
  };
}
