// The nine shell designs a SlideTag is sold in. A tag reports a six-digit
// model ID (see Tag.identify); the official app keys its frame pictures by the
// same ID. These are our own small sketches of each shell, not vendor artwork.

const STAR_COLOURS = ['#2b4fa8', '#7a1f3d', '#d8342b', '#ef7d1a', '#f6b300'];
const PASTELS = ['#8fd3e8', '#c9a6e8', '#f2b6c6', '#f6e08a', '#9fe0b5'];

/** Dots down both sides, standing in for the printed stars. */
const sideDots = (colours) =>
  colours
    .map((c, i) => `<circle cx="4.2" cy="${11 + i * 5.2}" r="1.1" fill="${c}"/><circle cx="31.8" cy="${11 + i * 5.2}" r="1.1" fill="${c}"/>`)
    .join('');

export const DESIGNS = {
  EE90F8: { name: 'Black with stars', body: '#17171a', edge: '#000', art: sideDots(PASTELS) + '<rect x="12" y="35" width="12" height="2.4" rx="1.2" fill="#8fd3e8"/>' },
  '0A6E5D': { name: 'Pink', body: '#f3b9c8', edge: '#e28fa8', art: '<rect x="4" y="4" width="28" height="34" rx="1.5" fill="none" stroke="#fbe3ea" stroke-width="1"/><rect x="6" y="33" width="14" height="3" fill="#fbe3ea"/>' },
  '1A732B': { name: 'Navy and gold', body: '#123c8c', edge: '#0a2a66', art: '<rect x="4" y="4" width="28" height="34" rx="1.5" fill="none" stroke="#d9b24a" stroke-width="1"/><rect x="6" y="33" width="14" height="3" fill="#d9b24a"/>' },
  BC347F: { name: 'Red stripes', body: '#d8342b', edge: '#a82219', art: [6, 9, 30, 33, 36, 39].map((y) => `<rect x="3" y="${y}" width="30" height="0.9" fill="#fbe9e6"/>`).join('') },
  A1CC44: { name: 'Green and cream', body: '#efeedd', edge: '#c9c8b4', art: '<path d="M3 2h30a2 2 0 0 1 2 2v19H1V4a2 2 0 0 1 2-2z" fill="#9cc7a8"/><rect x="7" y="35" width="22" height="3" fill="#1f4d3a"/>' },
  '71E437': { name: 'Silver', body: '#cfcfd1', edge: '#9d9da1', art: '<rect x="3" y="33" width="30" height="0.9" fill="#2a2a2c"/><rect x="3" y="35.4" width="30" height="0.9" fill="#2a2a2c"/><rect x="3" y="37.8" width="30" height="0.9" fill="#2a2a2c"/>' },
  '28B72F': { name: 'White with stars', body: '#f4f2e9', edge: '#cfccbd', art: sideDots(STAR_COLOURS) + '<rect x="12" y="35" width="12" height="2.4" rx="1.2" fill="#f6b300"/>' },
  B695D8: { name: 'Cream', body: '#efecd9', edge: '#c9c6b0', art: '<path d="M35 30v8a2 2 0 0 1-2 2H18c9-1 14-5 17-10z" fill="#17171a"/><path d="M35 27v3c-3 5-8 9-17 10h-3c10-2 16-6 20-13z" fill="#f6b300"/>' },
  556013: { name: 'Cream and yellow', body: '#f1eedc', edge: '#c9c6b0', art: '<path d="M1 30h34v8a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2z" fill="#f6b300"/><rect x="1" y="20" width="5" height="0.9" fill="#f6b300"/><rect x="1" y="23" width="5" height="0.9" fill="#f6b300"/><rect x="1" y="26" width="5" height="0.9" fill="#f6b300"/><rect x="30" y="20" width="5" height="0.9" fill="#f6b300"/><rect x="30" y="23" width="5" height="0.9" fill="#f6b300"/><rect x="30" y="26" width="5" height="0.9" fill="#f6b300"/>' },
};

const UNKNOWN = { name: '', body: '#3b372e', edge: '#57524a', art: '' };

const normalise = (modelId) => String(modelId ?? '').replace(/[^0-9a-f]/gi, '').toUpperCase();

/** The design for a model ID, or null when it is missing or not one we know. */
export function designOf(modelId) {
  return DESIGNS[normalise(modelId)] ?? null;
}

/** A small picture of the tag's shell; a plain grey shell when the design is unknown. */
export function designMarkup(modelId, { height = 40 } = {}) {
  const d = designOf(modelId) ?? UNKNOWN;
  const label = d.name ? `${d.name} tag` : 'Tag';
  return `<svg class="v2-design" viewBox="0 0 36 42" height="${height}" width="${(height * 36) / 42}" role="img" aria-label="${label}">
    <rect x="1" y="2" width="34" height="38" rx="3" fill="${d.body}" stroke="${d.edge}" stroke-width="1"/>
    ${d.art}
    <rect x="8" y="9" width="20" height="20" rx="1.2" fill="#8d8f93" stroke="rgba(0,0,0,.35)" stroke-width="0.6"/>
  </svg>`;
}
