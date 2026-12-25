import { COMPANY_IDS, parseAdvert } from '../protocol.js';
import { chooseDisplay, webTransport } from '../transport/web.js';
import { SlideTag } from '../tag.js';
import { matchVersion } from './version-filter.js';
import { matchBattery } from './battery.js';
import { controlChannel } from './dfu.js';

const native = globalThis.Capacitor?.isNativePlatform?.();
const client = async () => (await import('../transport/native.js')).ble();
const DFU = '0000fe59-0000-1000-8000-00805f9b34fb';
const CONTROL = '8ec90001-f315-4f60-9fb8-838830daea50';
const PACKET = '8ec90002-f315-4f60-9fb8-838830daea50';
const NAME = 'EH-TEST-FF';
const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function radio() {
  if (!navigator.bluetooth) throw new Error('Web Bluetooth unavailable. Try Chrome on Android over HTTPS.');
  return navigator.bluetooth;
}

export function canReadAdvert() {
  return native || !!globalThis.BluetoothDevice?.prototype.watchAdvertisements;
}

export async function readBattery(version, filterOnly = false) {
  if (native || (!filterOnly && canReadAdvert())) return readVersion();
  return matchBattery(radio(), version);
}

export async function readVersion(candidate) {
  if (native) {
    const { nativeTransport } = await import('../transport/native.js');
    const device = await (await client()).requestDevice({ namePrefix: 'MS01' });
    let stop;
    try {
      let found;
      const scan = new Promise((resolve) => {
        found = resolve;
      });
      stop = await nativeTransport.scan((info) => {
        if (info.id === device.deviceId && info.name === 'MS01' && info.firmware)
          found({ id: info.id, version: info.firmware, battery: info.battery });
      });
      return await timedVersion(scan);
    } finally {
      await stop?.();
    }
  }
  const bt = radio();
  if (candidate) return matchVersion(bt, candidate);
  const device = await chooseDisplay(bt, {
    filters: [{ name: 'MS01' }],
    optionalManufacturerData: COMPANY_IDS,
  });
  if (!device.id || device.name !== 'MS01') throw Error('Choose the MS01 display.');
  const controller = new AbortController();
  const { signal } = controller;
  try {
    const scan = new Promise((resolve) => {
      device.addEventListener(
        'advertisementreceived',
        (event) => {
          for (const id of COMPANY_IDS) {
            const data = event.manufacturerData.get(id);
            if (!data) continue;
            const adv = parseAdvert(
              Uint8Array.of(
                id & 255,
                id >> 8,
                ...new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
              ),
            );
            if (adv)
              resolve({
                id: device.id,
                version: adv.firmware,
                battery: adv.battery,
                pinBoard: id === 0x5258 && data.getUint8(0) === 0xfd && adv.hardware === 0x21,
              });
          }
        },
        { signal },
      );
    });
    await device.watchAdvertisements({ signal });
    return await timedVersion(scan);
  } finally {
    controller.abort();
  }
}

async function timedVersion(version) {
  let timer;
  try {
    return await Promise.race([
      version,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('No version received. Wake the tag or enter its version.')),
          15000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function restart(expectedId, checkBeforeRestart) {
  const transport = native ? (await import('../transport/native.js')).nativeTransport : webTransport;
  const device = native
    ? await (await client()).requestDevice({ namePrefix: 'MS01' })
    : expectedId && webTransport.has(expectedId)
      ? { id: expectedId, name: 'MS01' }
      : await transport.choose({ name: 'MS01' });
  if (device.name !== 'MS01') throw new Error('Choose the MS01 display.');
  const id = native ? device.deviceId : device.id;
  if (expectedId && expectedId !== id)
    throw new Error('The selected tag changed. Read its version again before restarting.');
  const tag = new SlideTag(transport);
  try {
    checkBeforeRestart?.();
    await tag.connect(id);
    await tag.restartForUpdate(checkBeforeRestart);
  } finally {
    await tag.disconnect();
  }
}

export async function connectDfu(onDisconnect) {
  if (native) {
    const ble = await client();
    const device = await ble.requestDevice({ namePrefix: NAME });
    if (device.name !== NAME) throw new Error('Unexpected update device name.');
    const id = device.deviceId;
    const link = controlChannel(
      (bytes) => ble.write(id, DFU, CONTROL, view(bytes)),
      (bytes) => ble.writeWithoutResponse(id, DFU, PACKET, view(bytes)),
      onDisconnect,
    );
    const close = () => ble.disconnect(id).catch(() => {});
    try {
      await ble.connect(id, link.disconnect);
      const service = (await ble.getServices(id)).find((s) => s.uuid === DFU);
      const props = (uuid) => service?.characteristics.find((c) => c.uuid === uuid)?.properties;
      if (!props(CONTROL)?.notify || !props(CONTROL)?.write || !props(PACKET)?.writeWithoutResponse)
        throw new Error('Unexpected DFU characteristics.');
      await ble.startNotifications(id, DFU, CONTROL, link.receive);
      return { ...link, close };
    } catch (e) {
      await close();
      throw e;
    }
  }
  const device = await radio().requestDevice({ filters: [{ name: NAME }], optionalServices: [DFU] });
  const close = () => device.gatt.disconnect();
  try {
    const service = await (await device.gatt.connect()).getPrimaryService(DFU);
    const control = await service.getCharacteristic(CONTROL);
    const packet = await service.getCharacteristic(PACKET);
    if (!control.properties.notify || !control.properties.write || !packet.properties.writeWithoutResponse)
      throw new Error('Unexpected DFU characteristics.');
    const link = controlChannel(
      (bytes) => control.writeValueWithResponse(bytes),
      (bytes) => packet.writeValueWithoutResponse(bytes),
      onDisconnect,
    );
    device.addEventListener('gattserverdisconnected', link.disconnect, { once: true });
    control.addEventListener('characteristicvaluechanged', (event) => link.receive(event.target.value));
    await control.startNotifications();
    return { ...link, close };
  } catch (e) {
    close();
    throw e;
  }
}
