// Shared bits for the V2 screens: icons, navigation, the device chip and the
// "Send to tag" button that drives the real job runner.

import { devices, images, labelOf, load, save } from '../store.js';
import { isConnected, runJob } from '../session.js';
import { escapeHtml } from '../ui.js';

export { escapeHtml };

/** Inline stroke icons. `extra` is appended to the <svg> attributes. */
const PATHS = {
  music: '<path d="M9 18V5l11-2v13M9 9l11-2"/><ellipse cx="6" cy="18" rx="3" ry="2.5"/><ellipse cx="17" cy="16" rx="3" ry="2.5"/>',
  update: '<path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  photo: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 15l4-4 4 4 3-3 5 5"/><circle cx="15.5" cy="9" r="1.3"/>',
  album: '<rect x="3" y="7" width="14" height="13" rx="2"/><path d="M7 4h12a2 2 0 0 1 2 2v11"/>',
  calendar: '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>',
  countdown: '<path d="M7 4h10M7 20h10M8 4v3a4 4 0 0 0 8 0V4M8 20v-3a4 4 0 0 1 8 0v3"/>',
  camera: '<path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L18 6h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z"/><circle cx="12" cy="12.5" r="3.2"/>',
  fit: '<path d="M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4"/>',
  rotate: '<path d="M21 12a9 9 0 1 1-3-6.7M21 3v5h-5"/>',
  text: '<path d="M5 7V5h14v2M12 5v14M9 19h6"/>',
  color: '<path d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h7M15 18h5"/><circle cx="16" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="13" cy="18" r="2"/>',
  dots: '<circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M5 7h14M9 7V5h6v2M7 7l1 12h8l1-12"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  download: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  left: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  right: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  tags: '<rect x="4" y="4" width="16" height="16" rx="2"/><circle cx="12" cy="11" r="4"/><circle cx="7.5" cy="17" r="0.9"/>',
};
export function icon(name, { size = 22, fill = false, extra = '' } = {}) {
  const paint = fill ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"';
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" ${paint} aria-hidden="true" ${extra}>${PATHS[name]}</svg>`;
}

// ---------- navigation ----------

// 'edit' is the picture editor other screens open (see picker.js); it is never a starting point.
export const SCREENS = ['home', 'photo', 'album', 'calendar', 'countdown', 'tags', 'edit'];
export function navigate(name) {
  location.hash = SCREENS.includes(name) ? name : 'home';
}
export function currentScreen() {
  const name = location.hash.slice(1);
  return SCREENS.includes(name) ? name : 'home';
}

// ---------- device chip ----------

/** Markup for the connection chip shown in a screen's top bar. */
export function chipMarkup() {
  const device = devices.active;
  const name = device ? labelOf(device) : 'Add a tag';
  const batt = device && device.battery != null ? `<span class="v2-batt">${device.battery}%</span>` : '';
  return `<button class="v2-chip" type="button" data-nav="tags" aria-label="Tags">
    <span class="v2-dot ${isConnected() ? 'on' : ''}"></span>${escapeHtml(name)}${batt}
    ${icon('down', { size: 18 })}
  </button>`;
}

// ---------- send button ----------

/**
 * Wire a `.v2-cta` button to a job. `task(tag, onProgress)` does the transfer;
 * the button shows idle → sending → done while runJob drives connect/progress.
 */
export function wireSend(button, { title, label = 'Send to tag', task, tip = '', done = 'Done.', check = () => true, onDone = () => {} }) {
  const set = (state) => {
    button.className = `v2-cta ${state === 'idle' ? '' : state}`.trim();
    button.innerHTML =
      state === 'done' ? `${icon('check', { size: 20, extra: 'stroke-width="2.4"' })} On your tag`
      : state === 'busy' ? 'Sending…'
      : label;
  };
  let timer;
  set('idle');
  button.onclick = async () => {
    if (button.classList.contains('busy')) return;
    // `check` may veto the send (and explain why) before anything is connected.
    if (!(await check())) return;
    clearTimeout(timer);
    set('busy');
    const ok = await runJob(
      typeof title === 'function' ? title() : title,
      task,
      { tip: typeof tip === 'function' ? tip() : tip, done: typeof done === 'function' ? done() : done },
    );
    if (ok) {
      await onDone();
      set('done');
      timer = setTimeout(() => set('idle'), 2600);
    } else {
      set('idle');
    }
  };
  return { reset: () => set('idle') };
}

// ---------- what is on the tag ----------

/** Remember what was last sent so Home can show it. `screen` is where to edit it. */
export async function rememberShown(screen, label, codes) {
  save('shown', { screen, label });
  if (codes) await images.set('shown', codes);
}
export async function lastShown() {
  const meta = load('shown', { screen: null, label: '' });
  return { ...meta, codes: meta.screen ? await images.get('shown') : null };
}
