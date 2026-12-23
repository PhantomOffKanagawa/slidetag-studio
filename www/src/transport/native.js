// Native transport for the Capacitor shell (Android now, iOS later).
// vendor/capacitor.js is a prebuilt bundle of the plugins; see native/entry.js.

import { CHUNK_SIZE, NOTIFY_UUID, SERVICE_UUID, WRITE_UUID, parseAdvert } from '../protocol.js';
import { TagError } from '../errors.js';

const FIND_HUB_PACKAGE = 'com.google.android.apps.adm';
const FIND_HUB_WEB = 'https://www.google.com/android/find/';

let plugins = null;
let ready = null;

async function load() {
  plugins ??= await import('../../vendor/capacitor.js');
  return plugins;
}

export async function ble() {
  const { BleClient } = await load();
  ready ??= BleClient.initialize({ androidNeverForLocation: true }).catch((error) => {
    ready = null;
    throw new TagError(
      `Bluetooth permission is needed to talk to the tag (${error?.message ?? error}).`,
      'permission',
    );
  });
  await ready;
  if (!(await BleClient.isEnabled())) {
    try {
      await BleClient.requestEnable();
    } catch {
      throw new TagError('Bluetooth is turned off.', 'bluetooth-off');
    }
  }
  return BleClient;
}

const toBytes = (view) => new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
const toView = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** Rebuild the full manufacturer block (company ID first) the parser expects. */
function advertOf(result) {
  for (const [key, view] of Object.entries(result.manufacturerData ?? {})) {
    const company = Number(key);
    const data = toBytes(view);
    const full = new Uint8Array(data.length + 2);
    full[0] = company & 0xff;
    full[1] = company >> 8;
    full.set(data, 2);
    const advert = parseAdvert(full);
    if (advert) return advert;
  }
  return null;
}

export const nativeTransport = {
  kind: 'native',
  canScan: true,
  available: true,

  async restore() {},

  has() {
    return true;
  },

  /**
   * Report nearby tags until the returned function is called. A tag only
   * advertises for a short while after its button is pressed.
   */
  async scan(onFound) {
    const client = await ble();
    await client.requestLEScan({ allowDuplicates: true }, (result) => {
      const advert = advertOf(result);
      const offersService = (result.uuids ?? []).some((uuid) => uuid.toLowerCase() === SERVICE_UUID);
      if (!advert && !offersService) return;
      onFound({
        id: result.device.deviceId,
        name: result.localName || result.device.name || '',
        rssi: result.rssi ?? null,
        battery: advert?.battery ?? null,
        firmware: advert?.firmware ?? null,
        mac: advert?.mac ?? null,
      });
    });
    return () => client.stopLEScan().catch(() => {});
  },

  async connect(id, { onData, onDisconnect, timeoutMs = 15000 }) {
    const client = await ble();
    try {
      await client.connect(id, () => onDisconnect(), { timeout: timeoutMs });
    } catch (error) {
      throw new TagError(`The tag did not respond (${error?.message ?? error}).`, 'timeout');
    }
    try {
      await client.startNotifications(id, SERVICE_UUID, NOTIFY_UUID, (view) => onData(toBytes(view)));
    } catch {
      await client.disconnect(id).catch(() => {});
      throw new TagError('That device is not a SlideTag.', 'wrong-device');
    }
    let chunkSize = CHUNK_SIZE;
    try {
      // Faster connection interval while we push an image; Android only.
      await client.requestConnectionPriority(id, 1);
    } catch {
      // optional
    }
    try {
      const mtu = await client.getMtu(id);
      if (mtu > 23) chunkSize = Math.min(CHUNK_SIZE, mtu - 3);
      else chunkSize = 20;
    } catch {
      // keep the default
    }
    return {
      name: '',
      chunkSize,
      async write(bytes, withoutResponse = false) {
        if (withoutResponse) await client.writeWithoutResponse(id, SERVICE_UUID, WRITE_UUID, toView(bytes));
        else await client.write(id, SERVICE_UUID, WRITE_UUID, toView(bytes));
      },
      async close() {
        await client.stopNotifications(id, SERVICE_UUID, NOTIFY_UUID).catch(() => {});
        await client.disconnect(id).catch(() => {});
      },
    };
  },

  /** Same behaviour as the official app: launch Find Hub, else its store page. */
  async openFindHub() {
    const { AppLauncher, Capacitor } = await load();
    if (Capacitor.getPlatform() === 'android') {
      try {
        const { completed } = await AppLauncher.openUrl({ url: FIND_HUB_PACKAGE });
        if (completed) return;
      } catch {
        // fall through
      }
      try {
        await AppLauncher.openUrl({ url: `market://details?id=${FIND_HUB_PACKAGE}` });
        return;
      } catch {
        // fall through
      }
    }
    window.open(FIND_HUB_WEB, '_system');
  },
};
