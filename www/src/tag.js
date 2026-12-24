// One SlideTag session: framing, request/response and the high-level jobs.
// Works over any transport (see transport/); it never touches a Bluetooth API itself.

import {
  ACTION,
  MODE,
  buildPages,
  chunk,
  clearCacheCommand,
  command,
  firmwareTimestamp,
  imageConfirmCommand,
  findDeviceCommand,
  parseResponse,
  switchModeCommand,
  timeSyncCommand,
  toHex,
} from './protocol.js';
import { TagError, sleep } from './errors.js';

const nowSeconds = () => Math.floor(Date.now() / 1000);
const utcOffsetSeconds = () => -new Date().getTimezoneOffset() * 60;
const COLLECTION_MODE = { album: MODE.ALBUM, slideshow: MODE.SLIDESHOW };
// Writing an image to the tag's external flash (erase + program), and especially
// erasing every slot for a replace-all, is much slower than a normal reply, so
// those commands get a longer deadline than the default 20 s.
const SLOT_TIMEOUT_MS = 45000;
const DELETE_ALL_TIMEOUT_MS = 60000;
export const SLOT_COUNT = 12;
export const CALENDAR_LAYOUTS = 6;
export const COUNTDOWN_TEMPLATES = 4;

export class SlideTag extends EventTarget {
  #transport;
  #link = null;
  #id = null;
  #waiter = null;
  #busy = false;

  constructor(transport) {
    super();
    this.#transport = transport;
  }

  get connected() {
    return Boolean(this.#link);
  }

  /** Transport id of the connected (or last connected) tag. */
  get id() {
    return this.#id;
  }

  get busy() {
    return this.#busy;
  }

  #log(message) {
    this.dispatchEvent(new CustomEvent('log', { detail: message }));
  }

  async connect(id, { timeoutMs } = {}) {
    await this.disconnect();
    this.#log(`Connecting to ${id}…`);
    const link = await this.#transport.connect(id, {
      timeoutMs,
      onData: (bytes) => this.#onData(bytes),
      onDisconnect: () => this.#onDisconnected(link),
    });
    this.#link = link;
    this.#id = id;
    // The tag needs a moment after notifications are enabled before it accepts commands.
    await sleep(400);
    this.#log(`Connected (chunk ${link.chunkSize} bytes).`);
    this.dispatchEvent(new Event('connectionchange'));
    return link;
  }

  async disconnect() {
    const link = this.#link;
    if (!link) return;
    this.#link = null;
    this.#failWaiter(new TagError('Disconnected.', 'dropped'));
    await link.close().catch(() => {});
    this.dispatchEvent(new Event('connectionchange'));
  }

  #onDisconnected(link) {
    if (link && link !== this.#link) return;
    this.#link = null;
    this.#log('Tag disconnected.');
    this.#failWaiter(new TagError('The tag disconnected.', 'dropped'));
    this.dispatchEvent(new Event('connectionchange'));
  }

  #onData(bytes) {
    this.#log(`← ${toHex(bytes)}`);
    const response = parseResponse(bytes);
    if (response?.modelId) this.dispatchEvent(new CustomEvent('model', { detail: response.modelId }));
    if (!response || !this.#waiter || this.#waiter.cmd !== response.cmd) return;
    const waiter = this.#waiter;
    this.#waiter = null;
    clearTimeout(waiter.timer);
    waiter.resolve(response);
  }

  #failWaiter(error) {
    if (!this.#waiter) return;
    const waiter = this.#waiter;
    this.#waiter = null;
    clearTimeout(waiter.timer);
    waiter.reject(error);
  }

  async #write(bytes, withoutResponse = false) {
    if (!this.#link) throw new TagError('The tag disconnected.', 'dropped');
    try {
      await this.#link.write(bytes, withoutResponse);
    } catch (error) {
      if (error instanceof TagError) throw error;
      throw new TagError(`Bluetooth write failed: ${error?.message ?? error}`, 'dropped');
    }
  }

  /** Send a command frame and wait for the tag's reply to that command. */
  async #request(frame, timeoutMs = 20000, withoutResponse = false) {
    if (!this.#link) throw new TagError('Not connected to a tag.', 'dropped');
    if (this.#waiter) throw new TagError('Another command is still waiting for a reply.', 'busy');
    const cmd = frame[6];
    const reply = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.#waiter?.cmd === cmd) this.#waiter = null;
        reject(new TagError(`The tag did not answer command 0x${cmd.toString(16)} in time.`, 'timeout'));
      }, timeoutMs);
      this.#waiter = { cmd, resolve, reject, timer };
    });
    this.#log(`→ ${toHex(frame)}`);
    try {
      await this.#write(frame, withoutResponse);
    } catch (error) {
      this.#failWaiter(error);
    }
    return reply;
  }

  async #expectOk(frame, what, timeoutMs) {
    const response = await this.#request(frame, timeoutMs);
    if (!response.ok) {
      throw new TagError(
        `${what} was rejected by the tag (status 0x${response.status.toString(16)}).`,
        'rejected',
      );
    }
    return response;
  }

  async #exclusive(task) {
    if (this.#busy) throw new TagError('The tag is busy with another operation.', 'busy');
    this.#busy = true;
    this.dispatchEvent(new Event('busychange'));
    try {
      return await task();
    } finally {
      this.#busy = false;
      this.dispatchEvent(new Event('busychange'));
    }
  }

  #confirmFrame({ targetUnix = 0, rawTime = false, ...params }) {
    const offset = utcOffsetSeconds();
    return imageConfirmCommand({
      ...params,
      now: rawTime ? nowSeconds() : firmwareTimestamp(nowSeconds(), offset),
      target: targetUnix ? firmwareTimestamp(targetUnix, offset) : 0,
    });
  }

  #syncTime() {
    return this.#expectOk(timeSyncCommand(nowSeconds()), 'Time sync');
  }

  /** Upload one image file, then send the 0x1B confirm that says what it is for. */
  async #transfer(file, confirm, { fast = false, onProgress = () => {} } = {}) {
    await this.#expectOk(clearCacheCommand(confirm.imageIndex ?? 0, file.length), 'Preparing storage', SLOT_TIMEOUT_MS);
    const pages = buildPages(file);
    const size = this.#link?.chunkSize;
    const total = pages.reduce((n, page) => n + Math.ceil(page.length / size), 0);
    let lastError;
    for (let round = 1; round <= 3; round++) {
      let done = 0;
      // Fast (write-without-response) only on the first round; retries go reliable.
      const withoutResponse = fast && round === 1;
      for (const page of pages) {
        for (const part of chunk(page, size)) {
          await this.#write(part, withoutResponse);
          if (withoutResponse) await sleep(5);
          onProgress({ stage: 'send', done: ++done, total, round });
        }
        await sleep(2);
      }
      onProgress({ stage: 'confirm', done: total, total, round });
      const response = await this.#request(this.#confirmFrame(confirm), SLOT_TIMEOUT_MS);
      if (response.ok) {
        this.#log(`Image accepted (${file.length} bytes, ${pages.length} pages).`);
        return;
      }
      lastError = new TagError(
        `The tag did not accept the image (status 0x${response.status.toString(16)}).`,
        'rejected',
      );
      this.#log(`Round ${round} not accepted, resending…`);
    }
    throw lastError;
  }

  // ---------- jobs ----------

  syncTime() {
    return this.#exclusive(() => this.#syncTime());
  }

  /**
   * Read the tag's model ID (six hex digits naming its shell design), or null
   * if it does not answer. Sends the "find device" command, so the tag may
   * blink or beep once.
   */
  identify({ timeoutMs = 4000 } = {}) {
    return this.#exclusive(async () => {
      const frame = findDeviceCommand();
      const seen = new Promise((resolve) => {
        const done = (value) => {
          clearTimeout(timer);
          this.removeEventListener('model', onModel);
          resolve(value);
        };
        const onModel = (event) => done(event.detail);
        const timer = setTimeout(() => done(null), timeoutMs);
        this.addEventListener('model', onModel);
      });
      this.#log(`→ ${toHex(frame)}`);
      await this.#write(frame);
      return seen;
    });
  }

  /** Check the binding state on the same link before requesting update mode. */
  restartForUpdate(checkBeforeRestart) {
    return this.#exclusive(async () => {
      const state = await this.#request(findDeviceCommand(), 5000, true);
      if (state.findState !== 0) {
        throw new TagError('Cannot confirm an unlinked tag. Check Find Hub or Find My.', 'bound');
      }
      checkBeforeRestart?.();
      // The tag may disconnect immediately. Never replay the restart automatically.
      let result;
      try {
        result = await this.#request(command(0x20, [0, 0]), 5000, true);
      } catch (error) {
        throw new TagError(error.message, 'restart-uncertain');
      }
      if (!result.ok) throw new TagError('The tag rejected the restart.', 'rejected');
    });
  }

  /** Show an image right away without storing it in a slot. */
  showNow(file, options) {
    return this.#exclusive(async () => {
      await this.#syncTime();
      await this.#transfer(file, { mode: MODE.APP_DISPLAY, action: ACTION.DISPLAY_ONLY, imageIndex: 0 }, options);
    });
  }

  /**
   * Write a whole album or slideshow on one connection.
   *   kind          'album' | 'slideshow'
   *   items         [{ slot: 1..12, file }]
   *   replaceAll    wipe the tag's existing collection first
   *   shuffle       true/false to set the order, null to leave it alone
   *   intervalDays  slideshow only: days each picture stays up (0..30)
   *   showSlot      slot to put on screen when done (default: the first item)
   */
  applyCollection({ kind, items, replaceAll = false, shuffle = null, intervalDays = 1, showSlot }, options = {}) {
    const mode = COLLECTION_MODE[kind];
    if (!mode) throw new TagError(`Unknown collection "${kind}".`);
    if (!items.length) throw new TagError('Nothing to send.');
    for (const { slot } of items) {
      if (!(slot >= 1 && slot <= SLOT_COUNT)) throw new TagError(`Slot ${slot} is out of range.`);
    }
    const onProgress = options.onProgress ?? (() => {});
    const display = showSlot ?? items[0].slot;
    return this.#exclusive(async () => {
      await this.#syncTime();
      // Both steps are best-effort: the official app carries on if they are
      // refused, so we do too — and we must also carry on if they time out,
      // otherwise a slow reply (erasing every slot can take a while) would abort
      // the whole album instead of just being skipped.
      const bestEffort = async (frame, note, timeoutMs) => {
        try {
          const reply = await this.#request(frame, timeoutMs);
          if (!reply.ok) this.#log(`${note} was not accepted; continuing.`);
        } catch (error) {
          if (error?.code === 'dropped') throw error; // link is gone — stop now
          this.#log(`${note} did not answer (${error?.code ?? 'error'}); continuing.`);
        }
      };
      if (shuffle !== null) {
        await bestEffort(switchModeCommand(shuffle), 'Order change');
      }
      if (replaceAll) {
        await bestEffort(
          this.#confirmFrame({ mode, action: ACTION.DELETE_ALL_NO_DISPLAY, rawTime: true }),
          'Clearing the old pictures',
          DELETE_ALL_TIMEOUT_MS,
        );
      }
      // The picture to show goes last so the panel refreshes once, at the end.
      const ordered = [...items].sort((a, b) => (a.slot === display) - (b.slot === display));
      for (const [index, item] of ordered.entries()) {
        if (index > 0) await sleep(100);
        await this.#transfer(
          item.file,
          {
            mode,
            action: item.slot === display ? ACTION.SAVE_AND_DISPLAY : ACTION.SAVE_ONLY,
            imageIndex: item.slot,
            intervalDays: kind === 'slideshow' ? intervalDays : 0,
          },
          {
            ...options,
            onProgress: (p) => onProgress({ ...p, item: index + 1, items: ordered.length, slot: item.slot }),
          },
        );
      }
    });
  }

  deleteAll(kind) {
    return this.#exclusive(() =>
      this.#expectOk(this.#confirmFrame({ mode: COLLECTION_MODE[kind], action: ACTION.DELETE_ALL }), 'Delete all'),
    );
  }

  /** Calendar mode: `file` is the background, the tag draws the date for `layout` (1..6). */
  activateCalendar(file, layout, options) {
    if (!(layout >= 1 && layout <= CALENDAR_LAYOUTS)) throw new TagError('Calendar layout must be 1–6.');
    return this.#exclusive(async () => {
      await this.#syncTime();
      await this.#transfer(
        file,
        { mode: MODE.CALENDAR, action: ACTION.SAVE_AND_DISPLAY, imageIndex: layout },
        options,
      );
    });
  }

  /** Countdown mode: `file` is the background, the tag counts down to `targetUnix`. */
  startCountdown(file, template, targetUnix, options) {
    if (!(template >= 1 && template <= COUNTDOWN_TEMPLATES)) {
      throw new TagError('Countdown template must be 1–4.');
    }
    if (!(targetUnix > nowSeconds())) throw new TagError('The countdown date must be in the future.');
    return this.#exclusive(async () => {
      await this.#syncTime();
      await this.#transfer(
        file,
        { mode: MODE.COUNTDOWN, action: ACTION.SAVE_AND_DISPLAY, imageIndex: template, targetUnix },
        options,
      );
    });
  }
}
