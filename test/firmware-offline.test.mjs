import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { posix } from 'node:path';
import vm from 'node:vm';

const source = (path) => readFileSync(new URL('../www/' + path, import.meta.url), 'utf8');

test('every static updater and Ring Studio dependency is precached for offline use', async () => {
  const listeners = {};
  const cached = new Set();
  const self = {
    addEventListener: (event, fn) => {
      listeners[event] = fn;
    },
    skipWaiting() {},
  };
  const caches = {
    async open() {
      return {
        async addAll(paths) {
          for (const path of paths) cached.add(path);
        },
      };
    },
  };
  vm.runInNewContext(source('sw.js'), { self, caches });
  let installation;
  listeners.install({
    waitUntil(p) {
      installation = p;
    },
  });
  await installation;
  const seen = new Set();
  function visit(path) {
    if (seen.has(path)) return;
    seen.add(path);
    assert.ok(cached.has(path), 'missing cached updater asset ' + path);
    const js = source(path);
    for (const [, rel] of js.matchAll(/^import\s+[^;]+?\s+from\s+['"]([^'"]+)['"]/gm)) {
      visit(posix.join(posix.dirname(path), rel));
    }
  }
  assert.ok(cached.has('firmware.html'));
  assert.ok(cached.has('ring.html') && cached.has('src/ring/desk.css'));
  for (const page of ['firmware.html', 'ring.html'])
    for (const [, entry] of source(page).matchAll(/<script[^>]*src="([^"]+)"/g)) visit(entry);
  assert.ok(seen.has('src/ring/client.js') && seen.has('src/ring/roll.js'));
  assert.ok(seen.has('src/firmware/battery.js'));
  assert.ok(seen.has('src/firmware/dfu.js'));
});
