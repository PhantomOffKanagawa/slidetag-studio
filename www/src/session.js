// The one live tag connection, the "wake your tag" connect sheet, and the job
// runner every screen uses to send something.

import { SlideTag } from './tag.js';
import { TagError } from './errors.js';
import { webTransport } from './transport/web.js';
import { devices, labelOf, settings } from './store.js';
import { $, el, escapeHtml, toast } from './ui.js';

export const isNative = Boolean(globalThis.Capacitor?.isNativePlatform?.());
export const transport = isNative
  ? (await import('./transport/native.js')).nativeTransport
  : webTransport;
export const tag = new SlideTag(transport);

const listeners = new Set();
/** Call `fn` whenever the connection or the saved tags change. */
export const onSessionChange = (fn) => listeners.add(fn);
export const notify = () => listeners.forEach((fn) => fn());
tag.addEventListener('connectionchange', notify);
tag.addEventListener('busychange', notify);

export const isConnected = () => tag.connected && tag.id === devices.activeId;

// The tag sleeps to save its battery; do not hold the link open once we are done.
const IDLE_MS = 25000;
let idleTimer;
function armIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (tag.connected && !tag.busy) tag.disconnect();
  }, IDLE_MS);
}

// ---------- advice ----------

const WAKE = 'Press the button on the back of your SlideTag';

/** Turn an error into something the person holding the tag can act on. */
export function advise(error, phase = 'job') {
  switch (error?.code) {
    case 'timeout':
      return phase === 'connect'
        ? `Connection timed out. ${WAKE}, then try again.`
        : `The tag stopped answering. ${WAKE} until the blue light blinks, keep it nearby, and try again.`;
    case 'dropped':
      return `Connection dropped. ${WAKE} to keep it awake, then try again.`;
    case 'wrong-device':
      return 'That device is not a SlideTag. Pick a different one.';
    case 'bluetooth-off':
      return 'Bluetooth is off. Turn it on and try again.';
    case 'unsupported':
      return 'This browser cannot use Bluetooth. Try Chrome on Android or a computer, or the Android app.';
    default:
      return error?.message ?? String(error);
  }
}

// ---------- connect sheet ----------

const SEARCH_MS = 25000;
let closeConnect = null;

/**
 * Make sure the active tag is connected, walking the user through waking it.
 * `add: true` always shows the list / chooser to add a new tag.
 * Resolves true when connected, false if the user backed out.
 */
export function ensureConnected({ add = false } = {}) {
  if (!add && isConnected()) {
    armIdle();
    return Promise.resolve(true);
  }
  if (!transport.available) {
    toast(advise({ code: 'unsupported' }), { error: true });
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    const sheet = $('connectSheet');
    const status = $('connectStatus');
    const found = $('connectFound');
    const buttons = {
      choose: $('connectChoose'),
      retry: $('connectRetry'),
      other: $('connectOther'),
      cancel: $('connectCancel'),
    };
    let target = add ? null : devices.active;
    let stopScan = null;
    let searchTimer = null;
    let connecting = false;
    let settled = false;
    const seen = new Map();

    const show = (names) => {
      for (const [name, button] of Object.entries(buttons)) button.hidden = !names.includes(name);
    };
    const say = (text, isError = false) => {
      status.textContent = text;
      status.classList.toggle('error', isError);
    };

    const stop = () => {
      clearTimeout(searchTimer);
      stopScan?.();
      stopScan = null;
    };

    const finish = (ok) => {
      if (settled) return;
      settled = true;
      stop();
      closeConnect = null;
      for (const button of Object.values(buttons)) button.onclick = null;
      sheet.oncancel = null;
      if (sheet.open) sheet.close();
      if (ok) armIdle();
      notify();
      resolve(ok);
    };
    closeConnect = () => finish(false);

    const fail = (error) => {
      connecting = false;
      if (error?.code === 'cancelled') {
        say(target ? `Looking for ${labelOf(target)}.` : 'Pick your tag from the list your browser shows.');
        show(transport.canScan ? ['retry', 'cancel'] : ['choose', 'cancel']);
        return;
      }
      say(advise(error, 'connect'), true);
      show(target ? ['retry', 'other', 'cancel'] : ['retry', 'cancel']);
    };

    const connectTo = async (info) => {
      if (connecting || settled) return;
      connecting = true;
      stop();
      found.replaceChildren();
      say(`Connecting to ${labelOf(devices.list.find((d) => d.id === info.id) ?? info)}…`);
      show(['cancel']);
      try {
        const link = await tag.connect(info.id);
        if (settled) {
          tag.disconnect();
          return;
        }
        devices.upsert({ ...info, name: info.name || link.name });
        devices.setActive(info.id);
        finish(true);
      } catch (error) {
        fail(error);
      }
    };

    const renderFound = () => {
      found.replaceChildren(
        ...[...seen.values()]
          .sort((a, b) => (b.rssi ?? -999) - (a.rssi ?? -999))
          .map((info) => {
            const saved = devices.list.find((d) => d.id === info.id);
            const row = el(`
              <button type="button" class="device">
                <span class="device-name">${escapeHtml(labelOf(saved ?? info))}</span>
                <span class="device-meta">${[
                  info.battery !== null ? `${info.battery}% battery` : '',
                  info.rssi !== null ? signalWord(info.rssi) : '',
                  saved ? 'saved' : 'new',
                ]
                  .filter(Boolean)
                  .join(' · ')}</span>
              </button>`);
            row.onclick = () => connectTo(info);
            return row;
          }),
      );
    };

    const search = async () => {
      connecting = false;
      seen.clear();
      found.replaceChildren();
      if (transport.canScan) {
        say(target ? `Looking for ${labelOf(target)}…` : 'Looking for tags nearby…');
        show(target ? ['other', 'cancel'] : ['cancel']);
        try {
          stopScan = await transport.scan((info) => {
            if (settled || connecting) return;
            const saved = devices.list.find((d) => d.id === info.id);
            if (saved) devices.upsert(info);
            if (target) {
              if (info.id === target.id) connectTo(info);
              return;
            }
            seen.set(info.id, info);
            say('Tap your tag.');
            renderFound();
          });
        } catch (error) {
          fail(error);
          return;
        }
        searchTimer = setTimeout(() => {
          if (connecting || settled || seen.size) return;
          stop();
          fail(new TagError('No tag answered.', 'timeout'));
        }, SEARCH_MS);
      } else if (target && transport.has(target.id)) {
        // The browser already knows this tag: connect as soon as it wakes up.
        connectTo({ id: target.id, name: target.name });
      } else {
        say(
          target
            ? `Then choose ${labelOf(target)} in the list your browser shows.`
            : 'Then choose it in the list your browser shows.',
        );
        show(['choose', 'cancel']);
      }
    };

    buttons.choose.onclick = async () => {
      try {
        const info = await transport.choose({ showAll: settings.showAll, name: target?.name || undefined });
        await connectTo(info);
      } catch (error) {
        fail(error);
      }
    };
    buttons.retry.onclick = search;
    buttons.other.onclick = () => {
      target = null;
      stop();
      search();
    };
    buttons.cancel.onclick = () => finish(false);
    sheet.oncancel = (event) => {
      event.preventDefault();
      finish(false);
    };

    $('connectTitle').textContent = target ? `Wake ${labelOf(target)}` : 'Wake your SlideTag';
    sheet.showModal();
    search();
  });
}

function signalWord(rssi) {
  if (rssi > -60) return 'very close';
  if (rssi > -75) return 'nearby';
  return 'far away';
}

// ---------- jobs ----------

/**
 * Connect if needed, run `task(tag, onProgress)` behind the progress sheet and
 * report the outcome. Resolves true on success.
 *   tip   shown after success (e.g. how to flip through an album)
 */
export async function runJob(title, task, { tip = '', done = 'Done.' } = {}) {
  if (!(await ensureConnected())) return false;
  const sheet = $('progressSheet');
  const bar = $('progressBar');
  const status = $('progressStatus');
  const tipNode = $('progressTip');
  const retry = $('progressRetry');
  const close = $('progressClose');

  $('progressTitle').textContent = title;
  status.textContent = 'Getting ready…';
  status.classList.remove('error');
  bar.removeAttribute('value');
  bar.hidden = false;
  tipNode.hidden = true;
  retry.hidden = true;
  close.hidden = true;
  sheet.oncancel = (event) => event.preventDefault(); // no escaping mid-transfer
  if (!sheet.open) sheet.showModal();

  const onProgress = ({ stage, done: sent, total, item, items }) => {
    const which = items > 1 ? ` picture ${item} of ${items}` : '';
    if (stage === 'confirm') {
      bar.removeAttribute('value');
      status.textContent = `Waiting for the tag to accept${which || ' it'}…`;
    } else {
      const overall = items > 1 ? (item - 1 + sent / total) / items : sent / total;
      bar.value = overall;
      status.textContent = `Sending${which}… ${Math.round(overall * 100)}%`;
    }
  };

  const outcome = (ok) =>
    new Promise((resolve) => {
      sheet.oncancel = null;
      close.hidden = false;
      const end = (again) => {
        retry.onclick = close.onclick = sheet.onclose = null;
        if (sheet.open) sheet.close();
        resolve(again);
      };
      retry.onclick = () => end(true);
      close.onclick = () => end(false);
      sheet.onclose = () => end(false);
      if (ok && !tip) setTimeout(() => end(false), 1400);
    });

  try {
    await task(tag, onProgress);
    armIdle();
    bar.hidden = true;
    status.textContent = done;
    if (tip) {
      tipNode.textContent = tip;
      tipNode.hidden = false;
    }
    close.textContent = 'Done';
    await outcome(true);
    return true;
  } catch (error) {
    bar.hidden = true;
    status.textContent = advise(error);
    status.classList.add('error');
    retry.hidden = false;
    close.textContent = 'Close';
    notify();
    const again = await outcome(false);
    return again ? runJob(title, task, { tip, done }) : false;
  }
}
