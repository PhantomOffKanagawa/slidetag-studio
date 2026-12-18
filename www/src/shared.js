// Things every screen shares: encoding and display-setting refresh.

import { encodeImage } from './protocol.js';
import { settings } from './store.js';

export const encode = (codes) => encodeImage(codes, undefined, undefined, { compress: settings.compress });

const hooks = new Set();
/** Run `fn` when a setting that changes how previews look is toggled. */
export const onDisplayChange = (fn) => hooks.add(fn);
export const displayChanged = () => hooks.forEach((fn) => fn());
