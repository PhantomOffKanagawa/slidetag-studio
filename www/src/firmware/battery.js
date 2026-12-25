import { chooseDisplay } from '../transport/web.js';
import { compareVersions } from './provider.js';
import { versionFilters } from './version-filter.js';

// Studio's conservative preflight policy. This is not a battery discharge model.
export const MIN_BATTERY = 50;
export const CHECK_LIFETIME = 2 * 60 * 1000;

export function batteryFilters(version) {
  // Each aligned range can be represented by one masked prefix. Together they
  // cover exactly 50..100. Never count an invalid high byte (e.g. 255) as full.
  const ranges = [
    [50, 254],
    [52, 252],
    [56, 248],
    [64, 224],
    [96, 252],
    [100, 255],
  ];
  return versionFilters(version).flatMap(({ manufacturerData: [field] }) =>
    ranges.map(([first, mask]) => ({
      manufacturerData: [
        {
          companyIdentifier: field.companyIdentifier,
          // Company ID already stripped. Skip two device number bytes.
          dataPrefix: Uint8Array.of(...field.dataPrefix, 0, 0, first),
          mask: Uint8Array.of(...field.mask, 0, 0, mask),
        },
      ],
    })),
  );
}

// No name-only fallback. Cancelling or seeing no match leaves the level unknown.
export async function matchBattery(bt, version) {
  const device = await chooseDisplay(bt, { filters: batteryFilters(version) });
  if (!device.id || device.name !== 'MS01') throw Error('Choose the original MS01 display.');
  return { id: device.id, version, batteryMinimum: MIN_BATTERY };
}

export function batteryCheck(scan, version, expectedId, now = Date.now()) {
  if (!scan?.id || (expectedId && scan.id !== expectedId))
    throw Error('The selected tag changed. Check the original display.');
  if (compareVersions(scan.version, version) !== 0)
    throw Error('The display version changed. Read the tag again.');
  const value = scan.battery;
  const percent = Number.isInteger(value) && value >= 0 && value <= 100 ? value : null;
  const filtered = value === undefined && scan.batteryMinimum === MIN_BATTERY;
  return {
    id: scan.id,
    version,
    checkedAt: now,
    percent,
    filtered,
    minimum: filtered ? MIN_BATTERY : null,
    passed: filtered || (percent !== null && percent >= MIN_BATTERY),
  };
}

export function recentBattery(check, id, version, now = Date.now()) {
  if (!check || check.id !== id || check.version !== version) return false;
  const elapsed = now - check.checkedAt;
  return elapsed >= 0 && elapsed < CHECK_LIFETIME;
}

// The PIN image was tested on one board revision only.
export async function matchPinBattery(bt) {
  const version = '1.0.30';
  return matchBoardBattery(bt, version);
}

export async function matchBoardBattery(bt, version) {
  if (!['1.0.29', '1.0.30'].includes(version)) throw Error('Unexpected board version.');
  const filters = batteryFilters(version).filter(
    ({ manufacturerData: [m] }) => m.companyIdentifier === 0x5258 && m.dataPrefix[0] === 0xfd,
  );
  if (filters.length !== 6) throw Error('Unexpected R30 battery policy.');
  for (const {
    manufacturerData: [m],
  } of filters) {
    m.dataPrefix[1] = 0x21;
    m.mask[1] = 255;
  }
  const device = await chooseDisplay(bt, { filters });
  return { id: device.id, version, batteryMinimum: MIN_BATTERY, pinBoard: true };
}
