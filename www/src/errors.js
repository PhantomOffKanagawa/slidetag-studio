/**
 * Errors carry a `code` so the UI can give the right advice:
 *   unsupported  no Bluetooth API here        cancelled   user dismissed a chooser
 *   bluetooth-off / permission                 timeout     tag never showed up / answered
 *   wrong-device  no SlideTag service          dropped     link lost mid-operation
 *   rejected      tag answered "no"            busy
 */
export class TagError extends Error {
  constructor(message, code = 'error') {
    super(message);
    this.name = 'TagError';
    this.code = code;
  }
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Reject with a TagError if `promise` has not settled after `ms`. */
export function withTimeout(promise, ms, message, onTimeout) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      onTimeout?.();
      reject(new TagError(message, 'timeout'));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
