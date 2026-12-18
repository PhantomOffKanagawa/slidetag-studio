// Local dev server for on-device debugging. Not part of the app, not deployed.
// - serves www/ over HTTP on 127.0.0.1 (Tailscale/HTTPS proxies to it)
// - POST /log appends phone-side log lines to a file the dev can tail
// - injects a log-shipper into index.html at serve time, so no app file changes
import { createServer } from 'node:http';
import { readFile, appendFile } from 'node:fs/promises';
import { extname, normalize, join } from 'node:path';

const ROOT = new URL('../www/', import.meta.url).pathname;
const LOG = process.env.DEVLOG || '/tmp/claude-1000/s/920893984733/scratchpad/devlog.ndjson';
const PORT = Number(process.env.PORT || 8080);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};

// Injected before </body>. Ships BLE log events, console and errors to /log.
const SHIPPER = `
<script type="module">
import { tag } from '/src/session.js';
const send = (level, msg) => { try {
  const body = JSON.stringify({ t: Date.now(), level, msg: String(msg).slice(0, 2000) });
  if (navigator.sendBeacon) navigator.sendBeacon('/log', body);
  else fetch('/log', { method: 'POST', body, keepalive: true });
} catch {} };
tag.addEventListener('log', (e) => send('ble', e.detail));
for (const k of ['log', 'warn', 'error']) { const o = console[k].bind(console);
  console[k] = (...a) => { send(k, a.map(String).join(' ')); o(...a); }; }
addEventListener('error', (e) => send('error', (e.message||'') + ' @' + e.filename + ':' + e.lineno));
addEventListener('unhandledrejection', (e) => send('reject', e.reason && (e.reason.stack || e.reason.message) || String(e.reason)));
send('info', 'devlog connected: ' + navigator.userAgent);
</script>`;

createServer(async (req, res) => {
  try {
    if (req.method === 'POST' && req.url === '/log') {
      let body = '';
      for await (const c of req) body += c;
      await appendFile(LOG, new Date().toISOString() + ' ' + body.replace(/\n/g, ' ') + '\n');
      res.writeHead(204).end();
      return;
    }
    let path = decodeURIComponent((req.url || '/').split('?')[0]);
    if (path === '/') path = '/index.html';
    const file = join(ROOT, normalize(path).replace(/^(\.\.(\/|\\|$))+/, ''));
    if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
    let data = await readFile(file);
    if (file.endsWith('index.html')) data = Buffer.from(data.toString().replace('</body>', SHIPPER + '</body>'));
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch (e) {
    res.writeHead(e.code === 'ENOENT' ? 404 : 500).end(String(e.message || e));
  }
}).listen(PORT, '127.0.0.1', () => console.log(`dev server on http://127.0.0.1:${PORT}  logs -> ${LOG}`));
