// The shared picture editor. Album, calendar and countdown all open the same
// editor the Photo screen uses, so every picture gets the same tools and the
// same dithering choices.

import { codesToRgba } from '../image.js';

let editor = null;

export function setPicker(instance) {
  editor = instance;
}
export const picker = () => editor;

/** Open the editor. See PhotoScreen.edit for the options and the result. */
export function editPicture(options) {
  return editor.edit(options);
}

/** Prepare a file with the default crop and colours, without opening the editor. */
export function quickPicture(blob) {
  return editor.quick(blob);
}

/**
 * A picture saved before originals were kept has only its palette codes.
 * Turn those back into an image file so it can still be opened in the editor.
 */
export function blobFromCodes(codes) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 240;
  canvas.getContext('2d').putImageData(new ImageData(codesToRgba(codes, { panelColours: false }), 240, 240), 0, 0);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

/** Editor state that reproduces such a picture exactly: no crop, no colour change, no dithering. */
export const EXACT_STATE = {
  pan: { x: 0, y: 0 },
  angle: 0,
  fit: 'fill',
  zoom: 1,
  texts: [],
  color: { brightness: 0, contrast: 0, saturation: 0, warmth: 0, dither: 'flat', preset: 'original' },
};
