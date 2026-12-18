// Canvas drawing for everything that is not a photo: the backgrounds and text
// for the tag's calendar and countdown modes.
//
// In calendar/countdown mode the tag draws the date or the remaining days on top
// of the uploaded picture, at positions fixed per layout. The backgrounds here
// follow the same geometry as the official ones so those digits land on a panel.

import { PALETTE, PANEL_WIDTH as W, PANEL_HEIGHT as H } from './protocol.js';

export const colour = (name) => {
  const [r, g, b] = PALETTE.find((p) => p.name === name).rgb;
  return `rgb(${r} ${g} ${b})`;
};

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

function box(ctx, x, y, w, h, r, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

function fill(ctx, name) {
  ctx.fillStyle = colour(name);
  ctx.fillRect(0, 0, W, H);
}

// ---------- calendar ----------

export const CALENDAR_LAYOUTS = [
  {
    id: 1,
    name: 'A · Flip clock',
    draw(ctx) {
      fill(ctx, 'black');
      const y = 23;
      for (const x of [17, 46, 75]) box(ctx, x, y, 23, 44, 3, colour('yellow'));
      box(ctx, 101, 43, 10, 4, 0, colour('white'));
      for (const x of [115, 143, 171, 200]) box(ctx, x, y, 23, 44, 3, colour('yellow'));
      box(ctx, 17, 72, 101, 146, 5, colour('white'));
      box(ctx, 122, 72, 101, 146, 5, colour('white'));
    },
  },
  {
    id: 2,
    name: 'B · Poster',
    draw(ctx) {
      fill(ctx, 'black');
      box(ctx, 17, 15, 206, 172, 4, colour('yellow'));
      box(ctx, 17, 192, 206, 33, 4, colour('red'));
    },
  },
  {
    id: 3,
    name: 'C · Film strip',
    draw(ctx) {
      fill(ctx, 'black');
      for (const x of [7, 59, 111, 163, 215]) {
        box(ctx, x, 6, 19, 28, 5, colour('white'));
        box(ctx, x, 206, 19, 28, 5, colour('white'));
      }
    },
  },
  {
    id: 4,
    name: 'D · Stripes',
    draw(ctx) {
      fill(ctx, 'green');
      ctx.fillStyle = colour('red');
      ctx.fillRect(0, 139, W, 12);
      ctx.fillRect(0, 161, W, 14);
      box(ctx, 9, 186, 222, 42, 21, colour('red'));
    },
  },
  {
    id: 5,
    name: 'E · Frame',
    draw(ctx) {
      fill(ctx, 'blue');
      ctx.strokeStyle = colour('yellow');
      const frame = (inset, notch, width) => {
        const a = inset;
        const b = W - inset;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(a + notch, a);
        ctx.lineTo(b - notch, a);
        ctx.arc(b, a, notch, Math.PI, Math.PI / 2, true);
        ctx.lineTo(b, b - notch);
        ctx.arc(b, b, notch, -Math.PI / 2, Math.PI, true);
        ctx.lineTo(a + notch, b);
        ctx.arc(a, b, notch, 0, -Math.PI / 2, true);
        ctx.lineTo(a, a + notch);
        ctx.arc(a, a, notch, Math.PI / 2, 0, true);
        ctx.closePath();
        ctx.stroke();
      };
      frame(13, 22, 4);
      frame(20, 20, 2);
    },
  },
  {
    id: 6,
    name: 'F · Block',
    draw(ctx) {
      fill(ctx, 'red');
      ctx.fillStyle = colour('yellow');
      ctx.fillRect(15, 60, 210, 164);
    },
  },
];

// ---------- countdown ----------

export const COUNTDOWN_TEMPLATES = [
  {
    id: 1,
    name: 'A · Ticket',
    ink: 'black',
    draw(ctx) {
      fill(ctx, 'white');
      ctx.fillStyle = colour('red');
      ctx.fillRect(0, 194, W, 7);
      ctx.fillRect(0, 205, W, 8);
      ctx.fillRect(0, 218, W, 22);
    },
  },
  {
    id: 2,
    name: 'B · Checkers',
    ink: 'black',
    draw(ctx) {
      fill(ctx, 'yellow');
      ctx.fillStyle = colour('red');
      const cell = W / 11;
      for (let column = 0; column < 11; column++) {
        const odd = column % 2 === 1;
        ctx.fillRect(column * cell, odd ? cell : 0, cell + 0.5, cell);
        ctx.fillRect(column * cell, H - (odd ? 2 * cell : cell), cell + 0.5, cell);
      }
    },
  },
  {
    id: 3,
    name: 'C · Racing',
    ink: 'white',
    draw(ctx) {
      fill(ctx, 'blue');
      ctx.fillStyle = colour('yellow');
      for (const x of [104, 119]) {
        ctx.fillRect(x, 0, 9, 38);
        ctx.fillRect(x, 201, 9, 39);
      }
    },
  },
  {
    id: 4,
    name: 'D · Ring',
    ink: 'white',
    draw(ctx) {
      fill(ctx, 'black');
      ctx.strokeStyle = colour('yellow');
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, 110, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, 99, 0, Math.PI * 2);
      ctx.stroke();
    },
  },
];

// ---------- date / number overlays (preview only) ----------
//
// In calendar and countdown mode the tag itself draws the date or the days-left
// over the background, using its own fonts at fixed positions. These helpers
// paint a representative date/number into the same regions so the preview shows
// the finished face, not just the background. They are an approximation of the
// tag's own renderer (digit font and sub-pixel positions differ), never sent to
// the tag — the tag draws the real values from the date you pick.

const NUM_FONT = '"DIN Condensed", "Oswald", "Arial Narrow", "Helvetica Neue", system-ui, sans-serif';
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** Draw `text` to fill a box, shrinking until it fits. `align`: 'center' | 'left' | 'right'. */
function fitText(ctx, text, x, y, w, h, ink, { align = 'center', weight = 800, font = NUM_FONT, max = h } = {}) {
  ctx.fillStyle = colour(ink);
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  let size = Math.ceil(max);
  do {
    ctx.font = `${weight} ${size}px ${font}`;
    if (ctx.measureText(text).width <= w || size <= 7) break;
    size -= 1;
  } while (size > 7);
  const cx = align === 'left' ? x : align === 'right' ? x + w : x + w / 2;
  ctx.fillText(text, cx, y + h / 2 + 1, w);
}

/** A sample date for calendar previews: today, unless one is given. */
export function sampleDate(date = new Date()) {
  return { day: date.getDate(), month: date.getMonth(), year: date.getFullYear() };
}

/**
 * Overlay the date a calendar layout (1..6) would show. `date` is a Date or
 * { day, month (0-11), year }. Call after the matching layout's draw().
 */
export function drawCalendarDate(ctx, layoutId, date = new Date()) {
  const { day, month, year } = date instanceof Date ? sampleDate(date) : date;
  const dd = String(day).padStart(2, '0');
  const mon = MONTHS[month];
  const yr = String(year);
  // Boxes, fonts and field layout below are taken from the firmware's on-device
  // calendar renderer (fn file 0x4b248, case = layoutId-1), so the preview lands
  // the date where the tag actually draws it. `max` ≈ the firmware font height.
  switch (layoutId) {
    case 1: {
      // A · Flip clock — one char per yellow tab (MON over 3, YEAR over 4),
      // then the two day digits fill the white cards.
      const monTabs = [17, 46, 75];
      const yrTabs = [115, 143, 171, 200];
      [...mon].forEach((ch, i) => fitText(ctx, ch, monTabs[i], 23, 23, 44, 'black', { max: 25 }));
      [...yr].forEach((ch, i) => fitText(ctx, ch, yrTabs[i], 23, 23, 44, 'black', { max: 25 }));
      fitText(ctx, dd[0], 17, 72, 101, 146, 'black', { max: 113 });
      fitText(ctx, dd[1], 122, 72, 101, 146, 'black', { max: 113 });
      break;
    }
    case 2: // B · Poster — month on top, big day, year on the red strip
      fitText(ctx, mon, 24, 22, 192, 35, 'black', { max: 22 });
      fitText(ctx, dd, 24, 42, 192, 145, 'black', { max: 113 });
      fitText(ctx, yr, 24, 193, 192, 30, 'white', { max: 22 });
      break;
    case 3: // C · Film strip — MON YEAR on top, big day below
      fitText(ctx, `${mon} ${yr}`, 18, 45, 204, 35, 'white', { max: 23 });
      fitText(ctx, dd, 12, 74, 216, 128, 'white', { max: 101 });
      break;
    case 4: // D · Stripes — big day up top, MON YEAR in the red pill
      fitText(ctx, dd, 16, 14, 208, 116, 'white', { max: 101 });
      fitText(ctx, `${mon} ${yr}`, 24, 180, 192, 53, 'white', { max: 23 });
      break;
    case 5: // E · Frame — month top, big day, year below
      fitText(ctx, mon, 54, 34, 132, 32, 'yellow', { max: 22 });
      fitText(ctx, dd, 28, 63, 184, 118, 'yellow', { max: 96 });
      fitText(ctx, yr, 56, 177, 128, 32, 'yellow', { max: 22 });
      break;
    case 6: // F · Block — month and year in the top corners, big day in the block
      fitText(ctx, mon, 16, 21, 70, 24, 'white', { max: 22 });
      fitText(ctx, yr, 149, 21, 84, 24, 'white', { max: 22 });
      fitText(ctx, dd, 24, 66, 192, 150, 'black', { max: 125 });
      break;
  }
}

/** Days between now and a future Unix-seconds target, clamped to 0..9999. */
export function daysUntil(targetUnix, now = Date.now()) {
  const days = Math.ceil((targetUnix * 1000 - now) / 86400000);
  return Math.max(0, Math.min(9999, days));
}

// Where the official app puts each piece of countdown text, per template. Its
// artwork is laid out on a 150-unit square; these are its Android boxes scaled
// to the 240 px panel. The app bakes the title and the "DAYS LEFT" label into
// the picture it uploads, and leaves the number box empty for the tag to fill.
// Number colours are the ones the app's own preview uses; the ink the tag
// really prints with has not been confirmed on hardware.
const SERIF = 'Georgia, "Times New Roman", serif';
export const COUNTDOWN_TEXT = {
  1: { title: { y: 32, size: 18, ink: 'black', font: SERIF, weight: 700 }, number: { box: [3, 38, 234, 109], ink: 'black' }, days: { y: 170, size: 20, ink: 'black', font: SERIF, weight: 700 } },
  2: { title: { y: 64, size: 22, ink: 'black', font: NUM_FONT, weight: 700 }, number: { box: [6, 80, 227, 80], ink: 'red' }, days: { y: 170, size: 22, ink: 'black', font: NUM_FONT, weight: 700 } },
  3: { title: { y: 51, size: 22, ink: 'yellow', font: FONT, weight: 800 }, number: { box: [13, 56, 214, 115], ink: 'white' }, days: { y: 179, size: 22, ink: 'yellow', font: FONT, weight: 800 } },
  4: { title: { y: 66, size: 20, ink: 'white', font: FONT, weight: 500 }, number: { box: [26, 62, 189, 109], ink: 'red' }, days: { y: 178, size: 20, ink: 'white', font: FONT, weight: 500, mixedCase: true } },
};
export const COUNTDOWN_TEXT_SIZE = { min: 10, max: 48 };

/** The label under the number, worded as the official app words it. */
export function daysLeftLabel(templateId, days) {
  const text = days === 1 ? 'Day Left' : 'Days Left';
  return COUNTDOWN_TEXT[templateId]?.days.mixedCase ? text : text.toUpperCase();
}

/**
 * The movable countdown texts (title and days label) with their final place and
 * size. `overrides` = { title: { x, y, size }, days: { x, y, size } }, each
 * field optional; anything missing falls back to the template's own spot.
 * Returns [{ key, text, x, y, size, ink, font, weight, box: [x, y, w, h] }].
 */
export function countdownTextLayout(ctx, templateId, { title = '', days = 0, overrides = {} } = {}) {
  const spec = COUNTDOWN_TEXT[templateId] ?? COUNTDOWN_TEXT[1];
  const texts = { title: title.trim(), days: daysLeftLabel(templateId, days) };
  const items = [];
  for (const key of ['title', 'days']) {
    const text = texts[key];
    if (!text) continue;
    const base = spec[key];
    const over = overrides[key] ?? {};
    const size = Math.max(COUNTDOWN_TEXT_SIZE.min, Math.min(COUNTDOWN_TEXT_SIZE.max, over.size ?? base.size));
    ctx.font = `${base.weight} ${size}px ${base.font}`;
    const width = Math.min(ctx.measureText(text).width, W - 16);
    const x = Math.max(0, Math.min(W, over.x ?? W / 2));
    const y = Math.max(0, Math.min(H, over.y ?? base.y));
    items.push({ key, text, x, y, size, ink: base.ink, font: base.font, weight: base.weight, box: [x - width / 2, y - size * 0.6, width, size * 1.2] });
  }
  return items;
}

/** Draw the title and days label: the text that is sent to the tag as part of the background. */
export function drawCountdownText(ctx, templateId, options) {
  for (const item of countdownTextLayout(ctx, templateId, options)) {
    ctx.font = `${item.weight} ${item.size}px ${item.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = colour(item.ink);
    ctx.fillText(item.text, item.x, item.y, W - 16);
  }
}

/**
 * Overlay the number of days a countdown template (1..4) would show, in the box
 * the tag fills in. Preview only: the tag draws the real number itself.
 */
export function drawCountdownNumber(ctx, templateId, days = 0) {
  const spec = COUNTDOWN_TEXT[templateId]?.number;
  if (!spec) return;
  const [x, y, w, h] = spec.box;
  // Digits fill about four fifths of the box height in the app's artwork.
  fitText(ctx, String(days), x, y, w, h, spec.ink, { max: h * 0.8 });
}

// ---------- to-do ----------
