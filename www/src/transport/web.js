// Web Bluetooth transport (Chrome / Edge on Android and desktop, Bluefy on iOS).

import { COMPANY_IDS, NOTIFY_UUID, SERVICE_UUID, WRITE_UUID, CHUNK_SIZE } from '../protocol.js';
import { TagError, sleep, withTimeout } from '../errors.js';

/** BluetoothDevice objects the browser has granted us, by device.id. */
const granted = new Map();

// Keep the actual display handle in this page only. A version or battery
// chooser can grant the same GATT service needed for the later restart.
export async function chooseDisplay(bt, options) {
  if (!bt?.requestDevice) throw Error('Web Bluetooth unavailable. Try Chrome on Android over HTTPS.');
  const device = await bt.requestDevice({ ...options, optionalServices: [SERVICE_UUID] });
  if (!device.id || device.name !== 'MS01') throw Error('Choose the MS01 display.');
  granted.set(device.id, device);
  return device;
}

export const webTransport = {
  kind: 'web',
  /** The browser owns device discovery; we can only open its chooser. */
  canScan: false,

  get available() {
    return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  },

  /** Pick up devices granted in earlier visits, where the browser allows it. */
  async restore() {
    if (!this.available || !navigator.bluetooth.getDevices) return;
    try {
      for (const device of await navigator.bluetooth.getDevices()) granted.set(device.id, device);
    } catch {
      // Not fatal: the chooser still works.
    }
  },

  /** True if we can connect to this id without showing the chooser again. */
  has(id) {
    return granted.has(id);
  },

  /** Open the browser's device chooser. Must be called from a user gesture. */
  async choose({ showAll = false, name } = {}) {
    if (!this.available) throw new TagError('This browser does not support Web Bluetooth.', 'unsupported');
    let options;
    if (showAll) options = { acceptAllDevices: true };
    else if (name) options = { filters: [{ name }] };
    else {
      options = {
        filters: [
          { services: [SERVICE_UUID] },
          ...COMPANY_IDS.map((companyIdentifier) => ({ manufacturerData: [{ companyIdentifier }] })),
        ],
      };
    }
    let device;
    try {
      device = await navigator.bluetooth.requestDevice({ ...options, optionalServices: [SERVICE_UUID] });
    } catch (error) {
      if (error?.name === 'NotFoundError') throw new TagError('No tag selected.', 'cancelled');
      throw new TagError(error?.message ?? String(error), 'permission');
    }
    granted.set(device.id, device);
    return { id: device.id, name: device.name || '' };
  },

  async connect(id, { onData, onDisconnect, timeoutMs = 15000 }) {
    const device = granted.get(id);
    if (!device) throw new TagError('This browser needs you to pick the tag again.', 'needs-chooser');

    let server;
    for (let attempt = 1; ; attempt++) {
      try {
        server = await withTimeout(device.gatt.connect(), timeoutMs, 'The tag did not respond.', () =>
          device.gatt.disconnect(),
        );
        break;
      } catch (error) {
        if (error.code === 'timeout' || attempt >= 2) {
          throw error instanceof TagError ? error : new TagError(error.message, 'timeout');
        }
        await sleep(800);
      }
    }

    let notify;
    let write;
    try {
      const service = await server.getPrimaryService(SERVICE_UUID);
      const characteristics = await service.getCharacteristics();
      const byUuid = (uuid) => characteristics.find((c) => c.uuid === uuid);
      notify = byUuid(NOTIFY_UUID) ?? characteristics.find((c) => c.properties.notify);
      write =
        byUuid(WRITE_UUID) ??
        characteristics.find((c) => c.properties.write || c.properties.writeWithoutResponse);
    } catch {
      // handled below
    }
    if (!notify || !write) {
      device.gatt.disconnect();
      throw new TagError('That device is not a SlideTag.', 'wrong-device');
    }

    const onValue = (event) => {
      const view = event.target.value;
      onData(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
    };
    const onGone = () => {
      cleanup();
      onDisconnect();
    };
    const cleanup = () => {
      notify.removeEventListener('characteristicvaluechanged', onValue);
      device.removeEventListener('gattserverdisconnected', onGone);
    };
    notify.addEventListener('characteristicvaluechanged', onValue);
    device.addEventListener('gattserverdisconnected', onGone);
    await notify.startNotifications();

    return {
      name: device.name || '',
      chunkSize: CHUNK_SIZE,
      async write(bytes, withoutResponse = false) {
        if (withoutResponse && write.properties.writeWithoutResponse) {
          await write.writeValueWithoutResponse(bytes);
        } else if (write.properties.write) {
          await write.writeValueWithResponse(bytes);
        } else {
          await write.writeValueWithoutResponse(bytes);
        }
      },
      async close() {
        cleanup();
        if (device.gatt.connected) device.gatt.disconnect();
      },
    };
  },

  /** Web pages cannot launch an app by package; this link opens Find Hub when installed. */
  async openFindHub() {
    window.open('https://www.google.com/android/find/', '_blank', 'noopener');
  },
};
