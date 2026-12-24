// V2 Your tags: pick the active tag, name it, and the less-used tools
// (connect, clock, Find Hub, transfer settings, Bluetooth log).

import { devices, labelOf, saveSettings, settings } from '../store.js';
import { ensureConnected, isConnected, isNative, notify, runJob, tag, transport } from '../session.js';
import { $, confirmDialog, toast } from '../ui.js';
import { displayChanged } from '../shared.js';
import { escapeHtml, icon } from './kit.js';
import { designMarkup, designOf } from './designs.js';

const SETTINGS = [
  ['fast', 'Fast transfer', 'Falls back automatically if a send fails'],
  ['compress', 'Compress pictures', ''],
  ['panelPreview', 'Preview with real panel colors', ''],
  ['matchPanel', 'Pick colors by how the panel looks', ''],
  ['showAll', 'List every Bluetooth device when adding a tag', ''],
];
const SUGGESTIONS = ['Kitchen', 'Hallway', 'Bedroom'];

let logText = '';
let about = false;
let more = false;
let naming = null; // { id, fresh } while the name sheet is open

const statusOf = (device, active) => {
  const battery = device.battery !== null ? `${device.battery}%` : '';
  if (active && isConnected()) return { text: ['Connected', battery].filter(Boolean).join(' · '), on: true };
  return { text: [active ? 'Selected' : '', battery ? `${battery} battery` : ''].filter(Boolean).join(' · ') || 'Saved', on: false };
};

const glyph = (device) => `<span class="v2-tagswatch" style="background:none">${designMarkup(device?.modelId)}</span>`;

export function initTags(root) {
  tag.addEventListener('log', (event) => {
    logText += `${new Date().toLocaleTimeString()}  ${event.detail}\n`;
    if (logText.length > 60000) logText = logText.slice(-40000);
    const pre = root.querySelector('[data-r="log"]');
    if (pre) {
      pre.textContent = logText;
      pre.scrollTop = pre.scrollHeight;
    }
  });

  /** Ask the connected tag which shell design it is and remember the answer. */
  async function detectDesign(device, { quiet = false } = {}) {
    let modelId = null;
    try {
      if (!isConnected() && !(await ensureConnected())) return;
      modelId = await tag.identify();
    } catch (error) {
      if (!quiet) toast(`Could not ask the tag: ${error?.message ?? error}`, { error: true });
      return;
    }
    if (!modelId) {
      if (!quiet) toast('The tag did not say which design it is.', { error: true });
      return;
    }
    devices.upsert({ id: device.id, modelId });
    if (!quiet) toast(designOf(modelId) ? `Design: ${designOf(modelId).name}.` : `Unknown design (${modelId}).`);
    notify();
  }

  async function addTag() {
    const known = new Set(devices.list.map((d) => d.id));
    if (!(await ensureConnected({ add: true }))) return;
    const device = devices.active;
    if (device && !device.modelId) await detectDesign(device, { quiet: true });
    if (device && (!known.has(device.id) || !device.nickname)) naming = { id: device.id, fresh: !known.has(device.id) };
    render();
  }

  function render() {
    const device = devices.active;
    const connected = isConnected();
    const list = devices.list.length
      ? `<div class="v2-card">${devices.list
          .map((d, i) => {
            const active = d.id === devices.activeId;
            const status = statusOf(d, active);
            return `
            <button class="v2-tagrow ${i === 0 ? 'first' : ''}" type="button" data-pick="${escapeHtml(d.id)}" aria-pressed="${active}">
              ${glyph(d)}
              <span style="flex:1;min-width:0">
                <span style="display:block;font-size:16px;font-weight:600">${escapeHtml(labelOf(d))}</span>
                <span style="display:flex;align-items:center;gap:6px;font-size:13px;font-weight:${status.on ? 600 : 400};color:${status.on ? 'var(--v2-good)' : 'var(--v2-muted)'}">${status.on ? '<span style="width:8px;height:8px;border-radius:50%;background:var(--v2-good)"></span>' : ''}${escapeHtml(status.text)}</span>
              </span>
              ${active ? `<span style="color:var(--v2-accent)">${icon('check', { extra: 'stroke-width="2.4"' })}</span>` : ''}
            </button>`;
          })
          .join('')}</div>`
      : '<div class="v2-note" style="padding:4px 2px">No tags yet. Add one to get started — you can add as many as you like.</div>';

    const detail = device
      ? `
      <div style="padding:24px 16px 0;display:flex;flex-direction:column;gap:10px">
        <div class="v2-sec">${escapeHtml(labelOf(device))}</div>
        <div class="v2-card">
          <div class="v2-kv first"><span class="k">Name</span><button class="v2-link" type="button" data-r="rename" style="height:44px">Rename</button></div>
          <div class="v2-kv"><span class="k">Battery</span><span class="v">${device.battery !== null ? `${device.battery}%` : 'Unknown'}</span></div>
          <div class="v2-kv"><span class="k">Connection</span><button class="v2-link" type="button" data-r="connect" style="height:44px" ${tag.busy ? 'disabled' : ''}>${connected ? 'Disconnect' : 'Connect'}</button></div>
          <button class="v2-kv" type="button" data-r="about" aria-expanded="${about}" style="width:100%;box-sizing:border-box;border-left:0;border-right:0;border-bottom:0;background:none;color:var(--v2-text);cursor:pointer;font:inherit;font-size:15px">
            <span class="k">About this tag</span>${icon('down', { size: 20, extra: about ? 'style="transform:rotate(180deg);color:var(--v2-muted)"' : 'style="color:var(--v2-muted)"' })}
          </button>
          ${about ? `
            <div class="v2-kv"><span class="k">Design</span><span style="display:flex;align-items:center;gap:10px"><span class="v">${escapeHtml(designOf(device.modelId)?.name ?? (device.modelId ? `Unknown (${device.modelId})` : 'Not detected'))}</span><button class="v2-link" type="button" data-r="detect" style="height:44px">${device.modelId ? 'Check again' : 'Detect'}</button></span></div>
            <div class="v2-kv"><span class="k">Model</span><span class="v">240 × 240, six colors</span></div>
            <div class="v2-kv"><span class="k">Bluetooth name</span><span class="v">${escapeHtml(device.name || '—')}</span></div>
            <div class="v2-kv"><span class="k">Firmware</span><span class="v">${escapeHtml(device.firmware || 'Unknown')}</span></div>
            <div class="v2-kv"><span class="k">Last used</span><span class="v">${device.lastUsed ? new Date(device.lastUsed).toLocaleDateString() : '—'}</span></div>` : ''}
        </div>
        <button class="v2-link v2-danger-link" type="button" data-r="forget" style="align-self:flex-start;height:48px;padding:0 4px">Forget this tag</button>
      </div>`
      : '';

    const tools = `
      <div style="padding:8px 16px 24px;display:flex;flex-direction:column;gap:10px">
        <div class="v2-card">
          <button class="v2-kv first" type="button" data-r="more" aria-expanded="${more}" style="width:100%;box-sizing:border-box;border:0;background:none;color:var(--v2-text);cursor:pointer;font:inherit;font-size:15px">
            <span style="font-weight:600">Tools &amp; settings</span>${icon('down', { size: 20, extra: more ? 'style="transform:rotate(180deg);color:var(--v2-muted)"' : 'style="color:var(--v2-muted)"' })}
          </button>
          ${more ? `
            ${device ? `
              <div class="v2-kv"><span class="k">Clock</span><button class="v2-link" type="button" data-r="sync" style="height:44px">Sync now</button></div>
              <div class="v2-kv"><span class="k">Lost it?</span><button class="v2-link" type="button" data-r="find" style="height:44px">Open Find Hub</button></div>` : ''}
            ${SETTINGS.filter(([key]) => !(key === 'showAll' && isNative)).map(([key, label, hint]) => `
              <label class="v2-kv" style="cursor:pointer;padding-top:8px;padding-bottom:8px">
                <span><span style="display:block;font-weight:600">${label}</span>${hint ? `<span style="display:block;font-size:13px;color:var(--v2-muted)">${hint}</span>` : ''}</span>
                <input type="checkbox" role="switch" data-setting="${key}" ${settings[key] ? 'checked' : ''} />
              </label>`).join('')}
            <div style="border-top:1px solid var(--v2-line2);padding:12px 14px;display:flex;flex-direction:column;gap:8px">
              <div style="display:flex;align-items:center;justify-content:space-between"><span class="k" style="color:var(--v2-muted);font-size:15px">Bluetooth log</span><button class="v2-link" type="button" data-r="logCopy">Copy</button></div>
              <pre data-r="log" style="margin:0;max-height:180px;overflow:auto;font-size:11px;line-height:1.4;color:var(--v2-muted);white-space:pre-wrap;word-break:break-all">${escapeHtml(logText)}</pre>
            </div>` : ''}
        </div>
        <div class="v2-note">Unofficial app. Not affiliated with Kodak or RETO.</div>
      </div>`;

    const namingDevice = naming && devices.list.find((d) => d.id === naming.id);
    const sheet = namingDevice
      ? `
      <div class="v2-sheet-wrap open">
        <button class="v2-scrim" type="button" data-r="nameClose" aria-label="Close"></button>
        <div class="v2-sheet" style="gap:16px">
          <div class="v2-grip"></div>
          <div style="display:flex;align-items:center;gap:14px">
            ${glyph(namingDevice)}
            <div>
              <div style="font-size:18px;font-weight:600">${naming.fresh ? 'New tag added' : 'Name this tag'}</div>
              <div class="v2-note">${escapeHtml([namingDevice.name, namingDevice.battery !== null ? `battery ${namingDevice.battery}%` : ''].filter(Boolean).join(' · '))}</div>
            </div>
          </div>
          <div>
            <label for="v2tagName" class="v2-field">Give it a name</label>
            <input id="v2tagName" class="v2-input" type="text" maxlength="30" placeholder="e.g. Kitchen" value="${escapeHtml(namingDevice.nickname || '')}" style="background:var(--v2-bg)" />
            <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">${SUGGESTIONS.map((s) => `<button class="v2-sug" type="button" data-sug="${s}">${s}</button>`).join('')}</div>
          </div>
          <div style="display:flex;gap:10px">
            <button class="v2-ghost" type="button" data-r="nameClose2" style="height:52px">Not now</button>
            <button class="v2-cta" type="button" data-r="nameSave" style="flex:1">Save name</button>
          </div>
        </div>
      </div>`
      : '';

    root.innerHTML = `
      <div class="v2-bar">
        <button class="v2-ib" type="button" data-nav="home" aria-label="Back">${icon('back', { size: 24 })}</button>
        <div class="v2-title">Your tags</div>
      </div>
      <div class="v2-scroll">
        <div style="padding:0 16px;display:flex;flex-direction:column;gap:12px">
          ${list}
          <button class="v2-tonal" type="button" data-r="add">${icon('plus', { size: 20 })}Add a tag</button>
        </div>
        <div class="v2-card tag-actions">
          <button type="button" data-r="ring" ${tag.busy ? 'disabled' : ''}>
            ${icon('music')}Ring Studio${icon('chevron', {size:18})}
          </button>
          <button type="button" data-r="firmware" ${tag.busy ? 'disabled' : ''}>
            ${icon('update')}Firmware updates${icon('chevron', {size:18})}
          </button>
        </div>
        ${detail}
        ${tools}
      </div>
      ${sheet}`;

    const q = (name) => root.querySelector(`[data-r="${name}"]`);
    for (const page of ['firmware', 'ring']) q(page).onclick = async () => {
      if (tag.busy) return;
      await tag.disconnect();
      location.assign(page + '.html');
    };
    for (const node of root.querySelectorAll('[data-pick]')) {
      node.onclick = async () => {
        if (node.dataset.pick === devices.activeId) return;
        await tag.disconnect();
        devices.setActive(node.dataset.pick);
        notify();
      };
    }
    q('add').onclick = addTag;
    q('more').onclick = () => { more = !more; render(); };
    for (const box of root.querySelectorAll('[data-setting]')) {
      box.onchange = () => {
        settings[box.dataset.setting] = box.checked;
        saveSettings();
        displayChanged();
      };
    }
    if (q('logCopy')) {
      q('logCopy').onclick = async () => {
        try {
          await navigator.clipboard.writeText(logText);
          toast('Log copied.');
        } catch {
          toast('Could not copy the log.', { error: true });
        }
      };
    }

    if (device) {
      q('rename').onclick = () => { naming = { id: device.id, fresh: false }; render(); };
      q('about').onclick = () => { about = !about; render(); };
      if (q('detect')) q('detect').onclick = () => detectDesign(device);
      q('connect').onclick = async () => {
        if (isConnected()) await tag.disconnect();
        else if (await ensureConnected()) toast(`Connected to ${labelOf(devices.active)}.`);
      };
      q('forget').onclick = async () => {
        const ok = await confirmDialog({
          title: `Forget ${labelOf(device)}?`,
          body: 'It is removed from this app only. Nothing on the tag changes.',
          confirm: 'Forget',
          danger: true,
        });
        if (!ok) return;
        await tag.disconnect();
        devices.forget(device.id);
        notify();
      };
      if (q('sync')) q('sync').onclick = () => runJob('Syncing clock', (t) => t.syncTime(), { done: "The tag's clock matches this device." });
      if (q('find')) {
        q('find').onclick = async () => {
          try {
            await transport.openFindHub();
          } catch (error) {
            toast(`Could not open Find Hub: ${error?.message ?? error}`, { error: true });
          }
        };
      }
    }

    if (namingDevice) {
      const input = root.querySelector('#v2tagName');
      const close = () => { naming = null; render(); };
      q('nameClose').onclick = close;
      q('nameClose2').onclick = close;
      for (const node of root.querySelectorAll('[data-sug]')) node.onclick = () => { input.value = node.dataset.sug; };
      const saveName = () => {
        devices.rename(namingDevice.id, input.value);
        naming = null;
        notify();
      };
      q('nameSave').onclick = saveName;
      input.onkeydown = (event) => { if (event.key === 'Enter') saveName(); };
    }
  }

  return { show: render };
}
