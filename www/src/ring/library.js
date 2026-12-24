import { trimEditor } from './trim.js';
import { archive, unzip, maxBytes } from './archive.js';
import { encodeScore } from './client.js';
import { midiTracks, excerpt, suggest, arrangeTimed, exportMidi } from './score.js';
import { scoreTiming, waveform } from './preview.js';
const $ = (id) => document.getElementById(id);
const clean = (s) =>
  String(s || 'Untitled')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '-')
    .trim()
    .slice(0, 80) || 'Untitled';
const suffix = (n) => (n.type === 'source' ? '.mid' : '.json');
const title = (name) => clean(name.replace(/\.(json|midi?)$/i, ''));
const bytesOf = (item) =>
  item.type === 'source'
    ? item.bytes
    : new TextEncoder().encode(
        JSON.stringify({
          name: item.name,
          format: 'tone-v1',
          events: item.events,
          intro: item.intro,
          favorite: item.favorite,
        }),
      );
function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export function asTone(obj, fallback) {
  encodeScore(obj);
  return {
    name: clean(obj.name || fallback),
    format: 'tone-v1',
    events: obj.events,
    intro: obj.intro === true,
    favorite: obj.favorite === true,
  };
}
let db;
function access(mode, work) {
  return new Promise((resolve, reject) => {
    if (!db) return reject(Error('Browser library unavailable. Allow site storage or export a file.'));
    const tx = db.transaction('items', mode),
      store = tx.objectStore('items');
    const result = work(store);
    tx.oncomplete = () => resolve(result?.result);
    tx.onabort = () => reject(Error('Library could not be saved. Check your available browser storage.'));
  });
}
async function put(...items) {
  await access('readwrite', (s) => {
    for (const item of items) s.put(item);
  });
}
const date = () => Date.now();
const uid = () => crypto.randomUUID();
export function library({ open, current, stop, notify }) {
  const sheet = $('collection'),
    midi = $('midi');
  let all = [],
    shown = [],
    source,
    parts = [],
    part,
    clip,
    active = null;
  const error = (e) => {
    const msg = e.message || String(e);
    if (sheet.open) $('libStatus').textContent = msg;
    else notify(msg, true);
  };
  const run = (fn) => async () => {
    try {
      await fn();
    } catch (e) {
      error(e);
    }
  };
  function render() {
    const query = $('search').value.toLowerCase();
    shown = all
      .filter((o) => o.name.toLowerCase().includes(query) && ($('filter').value !== 'stars' || o.favorite))
      .sort((a, b) => ($('filter').value === 'alpha' ? a.name.localeCompare(b.name) : b.updated - a.updated));
    const root = $('items');
    root.replaceChildren();
    $('libStatus').textContent = shown.length + ' of ' + all.length + ' · Stored in this browser';
    $('zip').disabled = !shown.length;
    for (const item of shown) {
      const row = document.createElement('div');
      row.className = 'item';
      const button = (text, caption, fn) => {
        const b = document.createElement('button');
        b.textContent = text;
        b.title = caption;
        b.setAttribute('aria-label', caption);
        b.onclick = run(fn);
        row.append(b);
        return b;
      };
      const star = button(item.favorite ? '★' : '☆', 'Favourite ' + item.name, async () => {
        await put({ ...item, favorite: !item.favorite });
        await refresh();
      });
      star.setAttribute('aria-pressed', !!item.favorite);
      const load = button(item.name, 'Open ' + item.name, async () => {
        if (item.type === 'source') {
          const tracks = midiTracks(item.bytes);
          sheet.close();
          choose(item, tracks);
        } else {
          if (!open(item)) return;
          active = item.id;
          sheet.close();
        }
        await put({ ...item, updated: date() });
      });
      const sub = document.createElement('small');
      sub.textContent =
        item.type === 'source'
          ? 'MIDI · Choose a section'
          : item.events.filter((e) => e[0]).length +
            ' notes · ' +
            (item.events.reduce((v, e) => v + e[1], 0) / 1000).toFixed(1) +
            's';
      load.append(sub);
      const menu = document.createElement('select');
      menu.setAttribute('aria-label', 'Manage ' + item.name);
      for (const a of ['More', 'Rename', 'Duplicate', 'Export', 'Delete']) menu.add(new Option(a, a));
      menu.onchange = run(async () => {
        const a = menu.value;
        menu.selectedIndex = 0;
        if (a === 'Delete') {
          if (!confirm('Remove ' + item.name + ' from this browser?')) return;
          await access('readwrite', (s) => s.delete(item.id));
          if (active === item.id) active = null;
        } else if (a === 'Rename') {
          const name = prompt('Name', item.name);
          if (!name?.trim()) return;
          await put({ ...item, name: clean(name) });
          if (active === item.id) $('name').value = clean(name);
        } else if (a === 'Duplicate')
          await put({ ...item, id: uid(), name: clean(item.name + ' copy'), updated: date() });
        else if (a === 'Export') download(new Blob([bytesOf(item)]), item.name + suffix(item));
        await refresh();
      });
      row.append(menu);
      root.append(row);
    }
  }
  async function refresh() {
    all = await access('readonly', (s) => s.getAll());
    render();
  }
  $('search').oninput = $('filter').onchange = render;
  $('library').onclick = run(async () => {
    stop();
    await ready;
    sheet.showModal();
    await refresh();
  });
  $('zip').onclick = run(() =>
    download(
      archive(shown.map((o, i) => ({ name: i + 1 + '-' + o.name + suffix(o), bytes: bytesOf(o) }))),
      'SlideTag-library.zip',
    ),
  );
  $('remember').onclick = run(async () => {
    await ready;
    const item = current();
    const prev = active && (await access('readonly', (s) => s.get(active)));
    const overwrite = prev && confirm('Update ' + prev.name + '? Cancel to save as a new copy.');
    const entry = {
      ...item,
      id: overwrite ? prev.id : uid(),
      updated: date(),
      favorite: overwrite ? prev.favorite : false,
    };
    await put(entry);
    active = entry.id;
    notify('Saved ' + entry.name + ' to My library.');
  });
  for (const [id, ext] of [
    ['export', 'json'],
    ['midOut', 'mid'],
    ['share', 'json'],
  ]) {
    $(id).onclick = run(async () => {
      const obj = current();
      const file = new File([ext === 'mid' ? exportMidi(obj.events) : bytesOf(obj)], obj.name + '.' + ext, {
        type: ext === 'mid' ? 'audio/midi' : 'application/json',
      });
      if (id === 'share' && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: obj.name });
        } catch (e) {
          if (e.name !== 'AbortError') throw e;
        }
      } else download(file, file.name);
    });
  }
  const ready = new Promise((resolve, reject) => {
    const req = indexedDB.open('slidetag.rings', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('items', { keyPath: 'id' });
    req.onsuccess = () => {
      db = req.result;
      resolve();
    };
    req.onerror = () => reject(Error('Cannot open browser library.'));
  })
    .then(async () => {
      const key = 'slidetag.ring.selection.v1',
        old = localStorage.getItem(key);
      if (old) {
        const tone = asTone(JSON.parse(old), 'Remembered ring');
        await put({ ...tone, id: 'legacy', updated: date(), favorite: true });
        localStorage.removeItem(key);
      }
    })
    .catch(error);
  async function readFiles(files) {
    if (!files.length) return;
    if (files.length > 500 || files.reduce((a, f) => a + f.size, 0) > maxBytes)
      throw Error('Choose up to 500 files and 32 MiB at once.');
    const inputs = [];
    let sum = 0,
      skipped = 0;
    for (const f of files) {
      const data = new Uint8Array(await f.arrayBuffer());
      const added = /\.zip$/i.test(f.name) ? await unzip(data) : [{ name: f.name, bytes: data }];
      for (const item of added) {
        sum += item.bytes.length;
        if (sum > maxBytes || inputs.length >= 500)
          throw Error('Limit each import to 500 songs and 32 MiB unpacked.');
        inputs.push(item);
      }
    }
    const batch = files.length > 1 || /\.zip$/i.test(files[0].name);
    const items = [];
    for (const { name, bytes } of inputs) {
      try {
        if (bytes.length > 1048576) throw Error('Choose MIDI files up to 1 MiB.');
        let item;
        if (/\.midi?$/i.test(name)) {
          const tracks = midiTracks(bytes);
          item = { name: title(name), type: 'source', bytes };
          if (!batch) {
            choose(item, tracks);
            return;
          }
        } else {
          if (!/\.json$/i.test(name) || bytes.length > 16384)
            throw Error('Choose MIDI, tone-v1 JSON or ZIP.');
          item = asTone(JSON.parse(new TextDecoder().decode(bytes)), title(name));
          if (!batch) {
            if (open(item)) active = null;
            return;
          }
        }
        items.push({ ...item, id: uid(), updated: date() });
      } catch (e) {
        if (!batch) throw e;
        skipped++;
      }
      if ((items.length + skipped) % 8 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    if (!items.length) throw Error('No compatible songs in this import.');
    await ready;
    await put(...items);
    $('filter').value = 'recent';
    $('search').value = '';
    sheet.showModal();
    await refresh();
    $('libStatus').textContent =
      'Added ' + items.length + ' · Skipped ' + skipped + '. Open a MIDI to choose its section.';
  }
  $('file').onchange = async (e) => {
    const files = Array.from(e.target.files);
    e.target.value = '';
    stop();
    $('file').disabled = true;
    try {
      await readFiles(files);
    } catch (e) {
      error(e);
    } finally {
      $('file').disabled = false;
    }
  };
  const options = () => ({
    voice: $('part').value,
    fold: $('fold').checked,
    shift: +$('shift').value,
    short: $('short').checked ? 80 : 0,
    simplify: $('simplify').checked,
    quantize: !$('rhythm').checked,
  });
  function choose(item, tracks) {
    stop();
    source = item;
    parts = tracks;
    $('source').textContent = item.name;
    $('voice').replaceChildren(
      ...tracks.map((t, i) => new Option((i === 0 ? 'Suggested · ' : '') + t.name, i)),
    );
    $('shift').value = 0;
    midi.showModal();
    track();
  }
  let preview;
  const trim = trimEditor(inspect);
  function track() {
    part = parts[+$('voice').value];
    best();
  }
  function best() {
    trim.load(part, suggest(part, options(), $('intro').checked ? 10000 : 12000), options());
  }
  function inspect(start, end) {
    $('solo').pause();
    clip = preview = null;
    $('semitones').textContent = (+$('shift').value > 0 ? '+' : '') + $('shift').value + ' st';
    const status = $('clipInfo');
    status.dataset.error = 'false';
    try {
      preview = excerpt(part, start, Math.min(end, start + 16000), { ...options(), previewOnly: true });
      clip = excerpt(part, start, end, options());
      const n = clip.events.filter((e) => e[0]).length;
      const duration = clip.events.reduce((sum, e) => sum + e[1], 0);
      const budget = $('intro').checked ? 10000 : 12000;
      let info =
        n +
        '/29 notes · ' +
        (duration / 1000).toFixed(2) +
        ' s' +
        (duration > budget ? ' · Ring cuts at ' + budget / 1000 + ' s' : '');
      if (clip.removed) info += ' · ' + clip.removed + ' skipped';
      if (clip.folded) info += ' · ' + clip.folded + ' octave shifts';
      try {
        arrangeTimed(clip.events, $('intro').checked);
      } catch (e) {
        status.dataset.error = 'true';
        info += ' · ' + e.message;
      }
      status.textContent = info;
    } catch (e) {
      status.dataset.error = 'true';
      status.textContent =
        e.message + (preview && end - start > 16000 ? ' Preview plays the first 16 s.' : '');
    }
    $('take').disabled = !clip;
    $('audition').disabled = !preview;
  }
  $('voice').onchange = track;
  $('best').onclick = best;
  for (const id of ['part', 'fold', 'shift', 'short', 'simplify', 'rhythm'])
    $(id).oninput = () => trim.update(options());
  $('audition').onclick = () => {
    if (!$('solo').paused) {
      $('solo').pause();
      return;
    }
    const t = scoreTiming(preview.events);
    $('solo').src = waveform(t.pulses, t.seconds * 32768);
    $('solo').play().catch(error);
  };
  $('solo').onplay = () => ($('audition').textContent = 'Stop');
  $('solo').onpause = () => ($('audition').textContent = 'Preview solo');
  midi.onclose = () => $('solo').pause();
  $('take').onclick = () => {
    if (open({ ...clip, name: source.name, intro: $('intro').checked })) {
      active = null;
      midi.close();
    }
  };
  for (const d of [sheet, midi]) d.querySelector('[data-close]').onclick = () => d.close();
  return () => {
    active = null;
  };
}
