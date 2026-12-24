// RFC 9382 SPAKE2-P256-SHA256-HKDF-HMAC. Only the browser runs the PIN KDF.
const join = (...a) => new Uint8Array(a.flatMap((x) => [...x]));
const text = (s) => new TextEncoder().encode(s);
const sign = async (key, body) =>
  new Uint8Array(
    await crypto.subtle.sign(
      'HMAC',
      await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
      body,
    ),
  );
let module;
export async function curve(bytes) {
  module ??= await WebAssembly.compile(
    bytes || (await (await fetch(new URL('./p256.wasm', import.meta.url))).arrayBuffer()),
  );
  const api = (await WebAssembly.instantiate(module)).exports;
  const buf = new Uint8Array(api.memory.buffer, api.buffer(), 324);
  const check = (n) => {
    if (!n) throw Error('Invalid pairing data.');
  };
  return {
    masks(w, server = false) {
      buf.set(w);
      check(api.masks(+server));
      return buf.slice(194);
    },
    share(x) {
      buf.set(x, 32);
      check(api.share());
      return buf.slice(129, 194);
    },
    derive(peer) {
      if (peer.length !== 65) throw Error('Incomplete share.');
      buf.set(peer, 64);
      check(api.derive());
      return buf.slice(129, 194);
    },
    clear() {
      new Uint8Array(api.memory.buffer).fill(0);
    },
  };
}
export async function schedule(w, pa, pb, k, a = text('Studio1'), b = text('SlideTag1')) {
  const tt = join(...[a, b, pa, pb, k, w].map((v) => join([v.length, 0, 0, 0, 0, 0, 0, 0], v)));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', tt));
  const prk = await sign(new Uint8Array(32), hash.slice(16));
  const keys = await sign(prk, join(text('ConfirmationKeys'), [1]));
  return { ke: hash.slice(0, 16), ca: await sign(keys.slice(0, 16), tt), cb: await sign(keys.slice(16), tt) };
}
export function isValidPin(pin) {
  return typeof pin === 'string' && /^[0-9]{4,12}$/.test(pin);
}
export async function pinScalar(pin, salt) {
  if (!isValidPin(pin) || salt.length !== 16)
    throw Error('Use a 4–12 digit PIN.');
  const secret = await crypto.subtle.importKey('raw', text(pin), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt: join(text('SlideTag/PIN/v1'), salt) },
      secret,
      256,
    ),
  );
}
export async function provision(pin, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const w = await pinScalar(pin, salt),
    ec = await curve();
  try {
    return join(salt, w, ec.masks(w, true));
  } finally {
    ec.clear();
    w.fill(0);
  }
}
export async function pair(exchange, pin) {
  const salt = await exchange(12, new Uint8Array());
  if (salt.length !== 16) throw Error('Choose a PIN firmware tag.');
  const w = await pinScalar(pin, salt),
    ec = await curve();
  const x = crypto.getRandomValues(new Uint8Array(32));
  try {
    ec.masks(w);
    const pa = ec.share(x);
    for (let i = 0; i < 4; i++) await exchange(13 + i, pa.slice(1 + i * 16, 17 + i * 16));
    for (let op = 17; op <= 83; op++) await exchange(op, []);
    const pb = new Uint8Array(65);
    pb[0] = 4;
    for (let i = 0; i < 4; i++) {
      const part = await exchange(84 + i, []);
      if (part.length !== 16) throw Error('Incomplete pairing reply.');
      pb.set(part, 1 + 16 * i);
    }
    const { ca, cb, ke } = await schedule(w, pa, pb, ec.derive(pb));
    await exchange(88, ca.slice(0, 16));
    const confirmation = join(await exchange(89, ca.slice(16)), await exchange(90, []));
    let diff = confirmation.length ^ 32;
    for (let i = 0; i < 32; i++) diff |= confirmation[i] ^ cb[i];
    if (diff) throw Error('Pairing failed.');
    return crypto.subtle.importKey('raw', ke, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  } finally {
    x.fill(0);
    w.fill(0);
    ec.clear();
  }
}
