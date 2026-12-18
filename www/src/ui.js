// Small DOM helpers shared by the views.

import { PANEL_WIDTH as W, PANEL_HEIGHT as H } from './protocol.js';
import { codesToRgba, quantize, quantizeVendor } from './image.js';
import { settings } from './store.js';

export const $ = (id) => document.getElementById(id);

/** html`...` → element (first node of the markup). */
export function el(markup) {
  const template = document.createElement('template');
  template.innerHTML = markup.trim();
  return template.content.firstElementChild;
}

export const escapeHtml = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** A 240×240 offscreen canvas to compose on. */
export function workCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  return { canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }) };
}

/** Reduce a composed canvas to the tag's six colours. */
export function toCodes(ctx, { dither = 'floyd-steinberg' } = {}) {
  const pixels = ctx.getImageData(0, 0, W, H);
  // 'vendor' is the official app's own dither, ported from its native library.
  if (dither === 'vendor') return quantizeVendor(pixels.data, W, H);
  return quantize(pixels.data, W, H, { dither, matchPanel: settings.matchPanel });
}

/** Show palette codes on a visible canvas, as the panel would render them. */
export function paintCodes(canvas, codes) {
  if (canvas.width !== W) canvas.width = W;
  if (canvas.height !== H) canvas.height = H;
  const rgba = codesToRgba(codes, { panelColours: settings.panelPreview });
  canvas.getContext('2d').putImageData(new ImageData(rgba, W, H), 0, 0);
}

let toastTimer;
export function toast(message, { error = false } = {}) {
  const node = $('toast');
  node.textContent = message;
  node.className = error ? 'toast show error' : 'toast show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (node.className = 'toast'), error ? 6000 : 3200);
}

/** Promise-based confirm using the shared <dialog>. */
export function confirmDialog({ title, body, confirm = 'OK', danger = false }) {
  const dialog = $('confirmDialog');
  $('confirmTitle').textContent = title;
  $('confirmBody').textContent = body;
  const ok = $('confirmOk');
  ok.textContent = confirm;
  ok.className = danger ? 'btn danger' : 'btn primary';
  return new Promise((resolve) => {
    dialog.returnValue = '';
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true });
    dialog.showModal();
  });
}
