// Persistence: small JSON values in localStorage, prepared images in IndexedDB.

import { macFromName } from './protocol.js';

const PREFIX = 'slidetag.';

export function load(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw === null ? fallback : { ...fallback, ...JSON.parse(raw) };
  } catch {
    return fallback;
  }
}

export function save(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Storage may be full or blocked; the app still works for this session.
  }
}

// ---------- prepared images (palette codes, one byte per pixel) ----------

let dbPromise = null;
const memory = new Map(); // fallback when IndexedDB is unavailable

function db() {
  dbPromise ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open('slidetag', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('images');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function tx(mode, run) {
  const database = await db();
  if (!database) return run(null)?.result;
  return new Promise((resolve, reject) => {
    const transaction = database.transaction('images', mode);
    const request = run(transaction.objectStore('images'));
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onerror = () => reject(transaction.error);
  });
}

export const images = {
  async get(key) {
    const value = await tx('readonly', (store) => (store ? store.get(key) : { result: memory.get(key) }));
    return value ? new Uint8Array(value) : null;
  },
  /** The stored value as it is: used for original photo files (Blobs). */
  getRaw(key) {
    return tx('readonly', (store) => (store ? store.get(key) : { result: memory.get(key) })).then((value) => value ?? null);
  },
  set(key, codes) {
    return tx('readwrite', (store) => (store ? store.put(codes, key) : void memory.set(key, codes)));
  },
  delete(key) {
    return tx('readwrite', (store) => (store ? store.delete(key) : void memory.delete(key)));
  },
};

// ---------- saved tags ----------

/**
 * A saved tag: { id, name, nickname, battery, firmware, lastUsed }.
 * `id` is whatever the transport connects with (a MAC on Android, an opaque id in browsers).
 */
export const devices = {
  list: load('devices', { items: [] }).items,
  activeId: load('active', { id: null }).id,

  get active() {
    return this.list.find((d) => d.id === this.activeId) ?? null;
  },

  persist() {
    save('devices', { items: this.list });
    save('active', { id: this.activeId });
  },

  /** Add or refresh a tag and return its record. */
  upsert(info) {
    let device = this.list.find((d) => d.id === info.id);
    if (!device) {
      device = { id: info.id, name: '', nickname: '', battery: null, firmware: null, lastUsed: 0 };
      this.list.push(device);
    }
    for (const key of ['name', 'battery', 'firmware', 'modelId']) {
      if (info[key] !== undefined && info[key] !== null && info[key] !== '') device[key] = info[key];
    }
    this.persist();
    return device;
  },

  setActive(id) {
    this.activeId = id;
    const device = this.active;
    if (device) device.lastUsed = Date.now();
    this.persist();
  },

  rename(id, nickname) {
    const device = this.list.find((d) => d.id === id);
    if (device) device.nickname = nickname.trim();
    this.persist();
  },

  forget(id) {
    this.list = this.list.filter((d) => d.id !== id);
    if (this.activeId === id) this.activeId = this.list[0]?.id ?? null;
    this.persist();
  },
};

/** What to call a tag in the UI. */
export function labelOf(device) {
  if (!device) return 'No tag';
  if (device.nickname) return device.nickname;
  const mac = macFromName(device.name);
  if (mac) return `SlideTag ${mac.slice(-5).replace(':', '')}`;
  return device.name || 'SlideTag';
}

export const settings = load('settings', {
  fast: true,
  compress: true,
  panelPreview: true,
  matchPanel: false,
  showAll: false,
});
export const saveSettings = () => save('settings', settings);
