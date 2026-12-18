// App shell (V2): a home hub and one screen per thing the tag can show.

import { isNative, onSessionChange, transport } from './session.js';
import { $ } from './ui.js';
import { onDisplayChange } from './shared.js';
import { SCREENS, currentScreen, navigate } from './v2/kit.js';
import { initHome } from './v2/home.js';
import { PhotoScreen } from './v2/photo.js';
import { initAlbum } from './v2/album.js';
import { initCalendar, initCountdown } from './v2/widgets.js';
import { initTags } from './v2/tags.js';
import { setPicker } from './v2/picker.js';

const screens = {};

function route() {
  let name = currentScreen();
  // The editor only makes sense while another screen is waiting for its picture.
  if (name === 'edit' && !screens.edit.editing) {
    history.replaceState(null, '', '#home');
    name = 'home';
  }
  if (name !== 'edit') screens.edit.cancel();
  for (const id of SCREENS) $(`screen-${id}`).classList.toggle('active', id === name);
  Promise.resolve(screens[name]?.show?.()).catch((error) => console.error(error));
}

/**
 * Foldables: the Android shell reports the hinge (see MainActivity); browsers
 * that support it use the CSS viewport-segments media query instead.
 */
function applyFold(fold) {
  const root = document.documentElement;
  const book = fold?.orientation === 'vertical';
  root.classList.toggle('fold-book', book);
  if (book) {
    root.style.setProperty('--fold-left', `${fold.left}px`);
    root.style.setProperty('--fold-right', `${fold.right}px`);
  }
}

async function init() {
  window.__slidetagFold = applyFold;
  try {
    applyFold(JSON.parse(window.SlideTagHost?.fold() ?? 'null'));
  } catch {
    // No hinge information: the ordinary layout applies.
  }

  document.documentElement.classList.toggle('native', isNative);
  await transport.restore();

  screens.home = initHome($('screen-home'));
  screens.photo = new PhotoScreen($('screen-photo'));
  screens.edit = new PhotoScreen($('screen-edit'), { pick: true });
  setPicker(screens.edit);
  screens.album = initAlbum($('screen-album'));
  screens.calendar = initCalendar($('screen-calendar'));
  screens.countdown = initCountdown($('screen-countdown'));
  screens.tags = initTags($('screen-tags'));

  // Anything marked data-nav="<screen>" navigates; the browser's own Back works too.
  document.addEventListener('click', (event) => {
    const link = event.target.closest('[data-nav]');
    if (link) navigate(link.dataset.nav);
  });

  // Paste / drop goes to the open editor or the album, otherwise to the Photo screen.
  const takeImage = (file) => {
    if (!file) return;
    const here = currentScreen();
    if (here === 'edit') return void screens.edit.load(file);
    if (here === 'album') return void screens.album.addFiles([file]);
    navigate('photo');
    screens.photo.load(file);
  };
  window.addEventListener('paste', (event) => {
    const item = [...(event.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'));
    if (item) takeImage(item.getAsFile());
  });
  window.addEventListener('dragover', (event) => event.preventDefault());
  window.addEventListener('drop', (event) => {
    event.preventDefault();
    takeImage(event.dataTransfer?.files?.[0]);
  });

  // Home and Tags show connection state; previews depend on the display settings.
  onSessionChange(() => {
    const name = currentScreen();
    if (name === 'home' || name === 'tags') screens[name].show();
  });
  onDisplayChange(() => {
    const name = currentScreen();
    if (name !== 'tags') screens[name].show?.();
  });

  window.addEventListener('hashchange', route);
  route();

  if (!isNative && 'serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

init();
