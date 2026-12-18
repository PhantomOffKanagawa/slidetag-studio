// V2 Home: what was last sent, and the four things the tag can show.

import { transport } from '../session.js';
import { paintCodes } from '../ui.js';
import { chipMarkup, icon, lastShown } from './kit.js';

const ROWS = [
  { screen: 'photo', icon: 'photo', title: 'Photo', detail: 'A picture, with text if you like' },
  { screen: 'album', icon: 'album', title: 'Album', detail: 'Up to 12 pictures that take turns' },
  { screen: 'calendar', icon: 'calendar', title: 'Calendar', detail: 'The date over a background' },
  { screen: 'countdown', icon: 'countdown', title: 'Countdown', detail: 'Days left until a date' },
];

export function initHome(root) {
  async function show() {
    const shown = await lastShown();
    const hero = shown.screen
      ? `<div class="v2-frame"><div class="v2-face"><canvas width="240" height="240" data-r="hero"></canvas></div></div>
         <div style="display:flex;align-items:center;gap:12px">
           <div>
             <div style="font-size:13px;color:var(--v2-muted)">Last sent to your tag</div>
             <div style="font-size:18px;font-weight:600;line-height:1.3">${shown.label}</div>
           </div>
           <button class="v2-tonal" type="button" data-nav="${shown.screen}" style="height:44px;font-size:14px">Edit</button>
         </div>`
      : `<div class="v2-frame"><div class="v2-face" style="display:flex;align-items:center;justify-content:center;color:var(--v2-muted);font-size:13px;font-weight:600">Nothing sent yet</div></div>
         <button class="v2-tonal" type="button" data-nav="photo">Start with a photo</button>`;

    root.innerHTML = `
      <div class="v2-bar pad" style="justify-content:space-between">
        <div class="v2-title">SlideTag</div>
        ${chipMarkup()}
      </div>
      <div class="v2-scroll">
        ${transport.available ? '' : `<div class="v2-banner"><strong style="color:var(--v2-text)">This browser can't use Bluetooth.</strong> You can still design pictures here. To send them, open this page in Chrome or Edge on Android or a computer, or install the Android app.</div>`}
        <div style="padding:8px 16px 0;display:flex;flex-direction:column;align-items:center;gap:12px">${hero}</div>
        <div style="padding:22px 16px 16px;display:flex;flex-direction:column;gap:10px">
          <div class="v2-sec">${shown.screen ? 'Show something else' : 'What do you want to show?'}</div>
          <div class="v2-card">
            ${ROWS.map(
              (row, i) => `
              <button class="v2-row ${i === 0 ? 'first' : ''}" type="button" data-nav="${row.screen}">
                <span class="ri">${icon(row.icon)}</span>
                <span style="flex:1;min-width:0"><span class="rt">${row.title}</span><span class="rd">${row.detail}</span></span>
                <span class="v2-chev">${icon('chevron', { size: 20 })}</span>
              </button>`,
            ).join('')}
          </div>
        </div>
      </div>`;
    const canvas = root.querySelector('[data-r="hero"]');
    if (canvas && shown.codes) paintCodes(canvas, shown.codes);
  }
  return { show };
}
