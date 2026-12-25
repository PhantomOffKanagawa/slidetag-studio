// The chooser can match a specific advertisement even on browsers that do not
// expose the raw payload to script. Never turn a missing match into a version.
import { chooseDisplay } from '../transport/web.js';
import { COMPANY_IDS } from '../protocol.js';
import { versionParts } from './provider.js';

export function versionFilters(version) {
  const [major, minor, patch] = versionParts(version);
  // Company ID is already stripped. The next bytes are format, hardware,
  // packed major/minor, patch. Ignore hardware revision.
  return COMPANY_IDS.flatMap((companyIdentifier) =>
    [0xfc, 0xfd, 0xfe, 4].map((format) => ({
      manufacturerData: [
        {
          companyIdentifier,
          dataPrefix: Uint8Array.of(format, 0, (major << 4) | minor, patch),
          mask: Uint8Array.of(255, 0, 255, 255),
        },
      ],
    })),
  );
}

export async function matchVersion(bt, version) {
  // No name-only fallback in the filter. An engine ignoring manufacturerData
  // must reject the empty filter rather than list all nearby MS01 devices.
  const device = await chooseDisplay(bt, { filters: versionFilters(version) });
  if (device.name !== 'MS01') throw new Error('Choose only your MS01 display.');
  return { id: device.id, version };
}

export const supportedVersions = ['1.0.30', '1.0.29', '1.0.28', '1.0.27'];
export async function matchSupported(bt) {
  const device = await chooseDisplay(bt, { filters: supportedVersions.flatMap(versionFilters) });
  // The chooser does not tell us which filter matched.
  return { id: device.id };
}
