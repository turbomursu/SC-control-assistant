import { Layout, label, parseInput } from './model.js';
import { devices, initialAnchors } from './devices.js';
import { slotIdentities } from './controls-model.js';
import {
  hatAxis, hatDirections, padKey, physicalKey, parsePhysicalKey, identityFromKey, physicalName,
  resolveControl, groupBound, groupOrder, mapLabel, bindingTags, boundTo, comparedInput, compareRows,
  deviceForInput, searchActions
} from './viewer-model.js';

const $ = selector => document.querySelector(selector);
let layout = null;
let slots = [];
let overrides = {};
let anchors = [];
let prefs = { version: 1, source: 'active', pads: {}, inputs: {}, markers: {}, compare: ['', ''] };
// Layouts compared side by side with the bindings source: [A, B], each { id, name, layout, slots } or { id, name, error }.
let layoutList = [];
const compared = [null, null];
const comparedCache = new Map();
let selectedDevice = devices[0].id;
let selectedView = 0;
let current = null;
let recent = [];
let placing = null;
let loadError = '';
const padNames = new Map();
const padStates = new Map();
let seenPads = [];
// Named spots from the photo templates; the user links a pressed control to one once.
const photoSpots = initialAnchors();
let held = new Set();

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}
function button(text, handler, className = '') {
  const node = el('button', className, text);
  node.type = 'button';
  node.addEventListener('click', () => Promise.resolve().then(handler).catch(error => toast(error.message, true)));
  return node;
}
let toastTimer;
function toast(message, error = false) {
  const node = $('#toast');
  node.textContent = message; node.hidden = false; node.classList.toggle('error', error);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { node.hidden = true; }, error ? 7000 : 3000);
}
async function api(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(15000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
}
async function savePrefs() {
  prefs = await api('/api/viewer-preferences', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(prefs) });
}

// Game folders (LIVE, PTU, HOTFIX...): "Bindings from" lists each folder's profile; picking one makes it the active folder.
let games = null;
let gameKey = '';
const activeGame = () => games?.settings.installs.find(item => item.id === games.settings.active) || null;
const gameSignature = () => { const game = activeGame(); return game ? `${game.id}|${game.root}|${game.profile}` : ''; };
async function loadGames() {
  try { games = await api('/api/game-settings'); } catch (error) { games = null; toast(error.message, true); }
  renderSourceSelect();
}
function renderSourceSelect() {
  const select = $('#source');
  const project = select.querySelector('[value=workspace]');
  const options = games ? games.settings.installs.map(item => {
    const option = el('option', '', `${item.name} profile${item.profile === 'default' ? '' : ` (${item.profile})`}`);
    option.value = `game:${item.id}`;
    option.title = item.root;
    return option;
  }) : [Object.assign(el('option', '', 'Game profile'), { value: 'game:' })];
  select.replaceChildren(...options, project);
  select.value = prefs.source === 'workspace' && !project.disabled ? 'workspace' : `game:${games ? games.settings.active : ''}`;
}
// Another folder means another export folder too: forget cached comparison layouts and list them again.
async function gameChanged() {
  gameKey = gameSignature();
  comparedCache.clear();
  await loadBindings();
  await loadLayoutList();
  await loadCompared();
}

async function loadBindings() {
  layout = null; slots = []; loadError = '';
  const { workspace } = await api('/api/workspace').catch(() => ({ workspace: null }));
  $('#source').querySelector('[value=workspace]').disabled = !workspace;
  overrides = workspace?.situationOverrides || {};
  anchors = Array.isArray(workspace?.anchors) ? workspace.anchors.filter(anchor => anchor.input && devices.some(device => device.id === anchor.device)) : [];
  try {
    if (prefs.source === 'workspace' && workspace) {
      layout = new Layout(workspace.xml);
      $('#sourceInfo').textContent = 'Editor project (not yet in game unless exported and imported)';
    } else {
      const source = await api('/api/source?name=active');
      layout = new Layout(source.xml);
      $('#sourceInfo').textContent = `${source.install?.name || 'Game'} · ${source.name} · saved ${new Date(source.modified).toLocaleString()}`;
      $('#sourceInfo').title = source.path;
    }
    renderSourceSelect();
    slots = slotIdentities(layout);
  } catch (error) {
    loadError = error.message;
    $('#sourceInfo').textContent = 'Could not read bindings';
    renderSourceSelect();
  }
  render();
}

// ---------- Layout comparison ----------
const kindNames = { mappings: 'Exported from the game', imported: 'Imported into this tool', exports: 'Saved by this tool' };
function shortLayoutName(name = '') {
  return name.replace(/\.xml$/i, '').replace(/^layout_/i, '').replace(/_exported$/i, '') || name;
}
async function loadLayoutList() {
  try { layoutList = (await api('/api/layouts')).items; } catch (error) { layoutList = []; toast(error.message, true); }
  renderCompareSelects();
}
function renderCompareSelects() {
  ['#compareA', '#compareB'].forEach((selector, index) => {
    const select = $(selector);
    const value = prefs.compare?.[index] || '';
    const none = el('option', '', index ? '— B: none —' : '— A: none —');
    none.value = '';
    const groups = Object.entries(kindNames).map(([kind, name]) => {
      const group = el('optgroup');
      group.label = kind === 'mappings' && activeGame() ? `${name} (${activeGame().name})` : name;
      for (const item of layoutList.filter(entry => entry.kind === kind)) {
        const option = el('option', '', `${index ? 'B' : 'A'}: ${shortLayoutName(item.name)} · ${new Date(item.modified).toLocaleDateString()}`);
        option.value = item.id; option.title = item.name;
        group.append(option);
      }
      return group;
    }).filter(group => group.children.length);
    const missing = value && !layoutList.some(item => item.id === value) ? [Object.assign(el('option', '', `${index ? 'B' : 'A'}: ${shortLayoutName(value.replace(/^\w+:/, ''))} (missing)`), { value })] : [];
    select.replaceChildren(none, ...missing, ...groups);
    select.value = value;
    select.classList.toggle('active-compare', Boolean(value));
    select.title = value ? layoutList.find(item => item.id === value)?.name || value : 'Choose an exported layout to compare';
  });
}
async function loadCompared() {
  await Promise.all([0, 1].map(async index => {
    const id = prefs.compare?.[index] || '';
    if (!id) { compared[index] = null; return; }
    if (!comparedCache.has(id)) {
      try {
        const item = await api(`/api/layouts/xml?id=${encodeURIComponent(id)}`);
        const parsed = new Layout(item.xml);
        comparedCache.set(id, { id, name: item.name, layout: parsed, slots: slotIdentities(parsed) });
      } catch (error) {
        return void (compared[index] = { id, name: id.replace(/^\w+:/, ''), error: error.message });
      }
    }
    compared[index] = comparedCache.get(id);
  }));
  document.body.classList.toggle('comparing', compared.some(Boolean));
  render();
}
async function setCompare(index, id) {
  const compare = [...(prefs.compare || ['', ''])];
  compare[index] = id;
  prefs = { ...prefs, compare };
  await savePrefs();
  renderCompareSelects();
  await loadCompared();
}
async function importLayouts(files) {
  const added = [];
  for (const file of files) {
    const xml = await file.text();
    try { new Layout(xml); } catch (error) { throw new Error(`${file.name}: ${error.message}`); }
    const item = await api('/api/reference-layouts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: file.name, xml }) });
    added.push(`imported:${item.id}`);
  }
  await loadLayoutList();
  const compare = [...(prefs.compare || ['', ''])];
  for (const id of added.slice(-2)) {
    if (compare.includes(id)) continue;
    const empty = compare.indexOf('');
    compare[empty >= 0 ? empty : 1] = id;
  }
  prefs = { ...prefs, compare };
  await savePrefs();
  renderCompareSelects();
  await loadCompared();
  toast(`Imported ${added.length} layout${added.length === 1 ? '' : 's'} into this tool (stored in data\\references.json; game files untouched).`);
}
$('#compareA').addEventListener('change', event => setCompare(0, event.target.value).catch(error => toast(error.message, true)));
$('#compareB').addEventListener('change', event => setCompare(1, event.target.value).catch(error => toast(error.message, true)));
$('#importLayout').addEventListener('click', () => $('#importFile').click());
// The bindings editor runs in its own window; this window only shows bindings. Reuse the window if it is open.
let editorWindow = null;
$('#openEditor').addEventListener('click', event => {
  event.preventDefault();
  if (editorWindow && !editorWindow.closed) { editorWindow.focus(); return; }
  editorWindow = window.open('/editor.html', 'sc-bindings-editor', 'popup,width=1500,height=950');
  if (!editorWindow) location.href = '/editor.html'; // pop-ups blocked: open it here instead
});
// The project may change in the editor window; show its latest state when this window regains focus.
// Edits made in the editor or Game folders windows show up when this window is focused again.
window.addEventListener('focus', async () => {
  try {
    await loadGames();
    if (gameSignature() !== gameKey) await gameChanged();
    else if (prefs.source === 'workspace') await loadBindings();
  } catch (error) { toast(error.message, true); }
});
$('#importFile').addEventListener('change', event => {
  const files = [...event.target.files];
  event.target.value = '';
  if (files.length) importLayouts(files).catch(error => { toast(error.message, true); loadLayoutList(); });
});

function renderComparison(result) {
  const section = el('section', 'compare');
  const base = prefs.source === 'workspace' && $('#source').value === 'workspace' ? 'Project' : activeGame()?.name || 'Game';
  const columns = [{ letter: '', name: base, title: $('#sourceInfo').textContent, input: result.input, note: '', bound: result.bound }];
  compared.forEach((other, index) => {
    if (!other) return;
    const letter = index ? 'B' : 'A';
    if (other.error) { columns.push({ letter, name: shortLayoutName(other.name), title: other.name, error: other.error, input: null, note: other.error, warn: true, bound: [] }); return; }
    const mapped = comparedInput(result, other.slots, result.identity.usb);
    columns.push({ letter, name: shortLayoutName(other.name), title: other.name, ...mapped, bound: boundTo(other.layout, mapped.input) });
  });
  const groups = compareRows(columns, overrides);
  const rows = groups.flatMap(group => group.items);
  const differing = rows.filter(row => row.differs).length;
  section.append(el('h3', '', rows.length
    ? `${rows.length} action${rows.length === 1 ? '' : 's'} across ${columns.length} layouts · ${differing ? `${differing} differ${differing === 1 ? 's' : ''}` : 'all the same'}`
    : `Nothing explicitly bound here in any of the ${columns.length} layouts`));
  const table = el('table');
  const headRow = el('tr');
  headRow.append(el('th', '', 'Action'));
  for (const column of columns) {
    const th = el('th', 'col');
    th.title = column.title || '';
    th.append(el('span', '', column.letter ? `${column.letter} · ${column.name}` : column.name));
    const small = el('small');
    small.append(el('code', '', column.input || '—'));
    th.append(small);
    if (column.note) th.append(el('small', column.warn ? 'warn-text' : 'muted', column.note));
    headRow.append(th);
  }
  const thead = el('thead'); thead.append(headRow);
  const tbody = el('tbody');
  for (const group of groups) {
    const groupRow = el('tr', `group-row group-${group.id}`);
    const th = el('th', '', group.name); th.colSpan = columns.length + 1;
    groupRow.append(th);
    tbody.append(groupRow);
    for (const row of group.items) {
      const tr = el('tr', row.differs ? 'differs' : '');
      tr.dataset.action = row.key;
      const name = el('td');
      name.append(el('span', 'action-name', label(row.action.name)), el('span', 'action-meta', mapLabel(row.action.map)));
      name.title = row.key;
      tr.append(name);
      row.cells.forEach((cell, index) => {
        if (columns[index].error) { tr.append(el('td', 'cell na', 'n/a')); return; }
        const td = el('td', `cell ${cell ? 'yes' : 'no'}`, cell ? '✓' : '—');
        td.title = cell ? cell.map(entry => entry.input).join(', ') : `Not bound to ${columns[index].input || 'this input'}`;
        if (cell) for (const tag of new Set(cell.flatMap(entry => bindingTags(entry)))) td.append(' ', el('span', 'tag', tag));
        tr.append(td);
      });
      tbody.append(tr);
    }
  }
  table.append(thead, tbody);
  if (rows.length) section.append(table);
  section.append(el('p', 'hint', 'Compares explicit, nonblank rebinds only; game defaults absent from an XML are not shown. Situation groups are inferred from action maps. A layout\'s jsN numbering is matched by device product where its options identify one.'));
  return section;
}

// ---------- Controller polling ----------
// Direct HID input from the local server (all interfaces); the browser Gamepad API (max. four) is the fallback.
const native = { status: 'connecting', message: '', pads: [], byId: new Map() };
const hatNeutral = 1.2857;
function connectNative() {
  const fallback = message => {
    if (native.status !== 'connecting') return;
    native.status = 'unavailable'; native.message = message; padStates.clear(); renderStatus();
  };
  if (!window.EventSource) { fallback(''); return; }
  const source = new EventSource('/api/hid/stream');
  source.onerror = () => fallback('local controller stream not reachable');
  setTimeout(() => fallback('controller reader did not start in time'), 10000);
  source.onmessage = event => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message.t === 'devices') {
      const byId = new Map();
      native.pads = message.list.map((device, index) => {
        const old = native.byId.get(device.i);
        const pad = old && old.buttons.length === Math.max(1, device.buttons) ? old : {
          connected: true, id: `${device.name || 'HID controller'} (Vendor: ${device.vid} Product: ${device.pid})`,
          buttons: Array.from({ length: Math.max(1, device.buttons) }, () => ({ pressed: false, value: 0 })),
          axes: [0, 0, 0, 0, 0, 0, 0, 0, 0, hatNeutral],
          ready: false, reported: false
        };
        pad.index = index; pad.collection = device.collection;
        byId.set(device.i, pad);
        return pad;
      });
      // Interfaces report their current state on open; quiet ones (nothing since connect) start released.
      const batch = native.pads;
      setTimeout(() => { for (const pad of batch) pad.ready = true; }, 1500);
      native.byId = byId;
      // Direct pads replace browser pads entirely; never carry browser rest positions over to them.
      if (native.status !== 'ready') padStates.clear();
      native.status = 'ready'; native.message = '';
      renderStatus();
    } else if (message.t === 's') {
      const pad = native.byId.get(message.i);
      if (!pad) return;
      const down = new Set(message.b);
      pad.buttons.forEach((item, index) => { const pressed = down.has(index + 1); item.pressed = pressed; item.value = pressed ? 1 : 0; });
      message.a.forEach((value, index) => { pad.axes[index] = value; });
      pad.axes[hatAxis] = message.h >= 0 ? -1 + message.h * 2 / 7 : hatNeutral;
      // A quiet interface's first report shows its true axis rest positions; learn them instead of reporting movement.
      if (pad.ready && !pad.reported) pad.rebaseAxes = true;
      pad.ready = true; pad.reported = true;
    } else if (message.t === 'unavailable') {
      native.status = 'unavailable'; native.message = message.message || ''; native.pads = []; native.byId = new Map();
      padStates.clear();
      renderStatus();
    }
  };
}
function readPads() {
  if (native.status === 'ready') return native.pads.filter(pad => pad.ready);
  if (native.status === 'connecting') return [];
  return [...(navigator.getGamepads?.() || [])].filter(pad => pad && pad.connected !== false);
}

function sample() {
  const pads = readPads();
  const events = [];
  const present = new Set();
  const nowHeld = new Set();
  const now = performance.now();
  for (const pad of pads) {
    present.add(pad.index);
    const key = padKey(pad, pads);
    const signature = `${pad.id}|${pad.buttons.length}|${pad.axes.length}`;
    let state = padStates.get(pad.index);
    if (!state || state.signature !== signature) {
      // Browser pads appear only after a press, so they start released to count that press; direct HID pads start as they are.
      state = { signature, buttons: pad.buttons.map(item => native.status === 'ready' && (item.pressed || item.value > .5)), axes: [...pad.axes], live: [...pad.axes], moved: pad.axes.map(() => 0), hat: hatDirections(pad.axes[hatAxis]) };
      padStates.set(pad.index, state);
    }
    if (pad.rebaseAxes) {
      pad.rebaseAxes = false;
      pad.axes.forEach((value, index) => { if (index !== hatAxis) { state.axes[index] = value; state.live[index] = value; } });
    }
    pad.buttons.forEach((item, index) => {
      const down = item.pressed || item.value > .5;
      if (down && !state.buttons[index]) events.push({ pad, physical: { kind: 'button', index } });
      if (down) nowHeld.add(physicalKey(key, { kind: 'button', index }));
      state.buttons[index] = down;
    });
    pad.axes.forEach((value, index) => {
      if (index === hatAxis) {
        const directions = hatDirections(value);
        for (const direction of directions) {
          if (!state.hat.includes(direction)) events.push({ pad, physical: { kind: 'hat', index, direction } });
          nowHeld.add(physicalKey(key, { kind: 'hat', index, direction }));
        }
        state.hat = directions;
        return;
      }
      if (Math.abs(value - state.axes[index]) > .4) {
        events.push({ pad, physical: { kind: 'axis', index } });
        state.axes[index] = value;
      }
      if (Math.abs(value - state.live[index]) > .01) { state.moved[index] = now; state.live[index] = value; }
      if (now - state.moved[index] < 500) nowHeld.add(physicalKey(key, { kind: 'axis', index }));
    });
  }
  if (nowHeld.size !== held.size || [...nowHeld].some(item => !held.has(item))) { held = nowHeld; markHeld(); }
  for (const index of padStates.keys()) if (!present.has(index)) padStates.delete(index);
  const signature = pads.map(pad => `${pad.index}:${pad.id}`).join(',');
  if (signature !== seenPads.map(pad => `${pad.index}:${pad.id}`).join(',')) { seenPads = pads; renderDevices(); renderStatus(); }
  else seenPads = pads;
  for (const event of events) {
    const key = padKey(event.pad, pads);
    padNames.set(key, event.pad.id.replace(/\s*\((?:STANDARD GAMEPAD )?Vendor:.*\)\s*$/i, '').replace(/^[0-9a-f]{4}-[0-9a-f]{4}-/i, '').trim());
    show(physicalKey(key, event.physical), true);
  }
  requestAnimationFrame(sample);
}

function show(key, fromPress = false) {
  if (query) clearSearch();
  current = key;
  recent = [key, ...recent.filter(item => item !== key)].slice(0, 8);
  const { pad } = parsePhysicalKey(key);
  const spot = prefs.markers[key] || calibratedAnchor(key);
  const device = spot?.device || identityFromKey(pad).device?.id;
  if (device && (device !== selectedDevice || (spot && spot.view !== selectedView))) {
    selectedDevice = device; selectedView = spot?.view || 0;
  }
  if (placing && placing !== key) stopPlacing();
  render();
  if (fromPress) { const panel = $('#panel'); panel.classList.remove('flash'); void panel.offsetWidth; panel.classList.add('flash'); }
}

// Anchors the user calibrated in the old editor already record which SC input sits where on the photo.
function calibratedAnchor(key, input = layout && resolveControl({ layout, slots, key, prefs }).input) {
  const { pad } = parsePhysicalKey(key);
  const device = identityFromKey(pad).device?.id;
  return input ? anchors.find(anchor => anchor.input === input && (!device || anchor.device === device)) || null : null;
}

// ---------- Action search ----------
// Read-only: finds actions in the shown profile and lights up where their inputs sit on the photos.
let query = '';
let focusInput = null;
let searchCache = null;
let locationCache = null;
function searchResults() {
  if (!layout || !query) return { total: 0, items: [] };
  if (searchCache?.layout !== layout || searchCache.query !== query) searchCache = { layout, query, result: searchActions(layout.actions(), query) };
  return searchCache.result;
}
// SC input -> places on the photos: the user's markers (resolved to their current input), then old-editor calibrations.
function inputLocations() {
  const c = locationCache;
  if (c && c.layout === layout && c.prefs === prefs && c.slots === slots && c.anchors === anchors) return c.map;
  const map = new Map();
  const add = (input, location) => { if (!map.has(input)) map.set(input, []); map.get(input).push(location); };
  if (layout) for (const [key, marker] of Object.entries(prefs.markers)) {
    if (!devices.some(device => device.id === marker.device)) continue;
    const { input } = resolveControl({ layout, slots, key, prefs });
    if (input) add(input, { key, device: marker.device, view: marker.view, x: marker.x, y: marker.y, name: spotName(marker.spot) || physicalName(parsePhysicalKey(key).physical) });
  }
  for (const anchor of anchors) {
    if (map.get(anchor.input)?.some(location => location.device === anchor.device)) continue;
    add(anchor.input, { key: null, device: anchor.device, view: anchor.view, x: anchor.x, y: anchor.y, name: anchor.name, calibrated: true });
  }
  locationCache = { layout, prefs, slots, anchors, map };
  return map;
}
const locationsOf = parts => parts.flatMap(part => inputLocations().get(part) || []);
// Every place a shown result's bindings appear, with the input and action that put it there.
function foundLocations() {
  const found = [];
  for (const { action, binds } of searchResults().items) {
    for (const bind of binds) for (const location of locationsOf(bind.parts)) found.push({ ...location, input: bind.input, action });
  }
  return found;
}
function focusBind(bind) {
  focusInput = bind.input;
  const location = locationsOf(bind.parts)[0];
  const device = location?.device || deviceForInput(slots, bind.parts[0]).device?.id;
  if (device) { selectedDevice = device; selectedView = location?.view || 0; }
  if (!location) toast(`${bind.input} is not on a photo yet. Press that control once and mark it.`);
  render();
}
function setQuery(value) {
  query = value.trim();
  focusInput = null;
  if (query && placing) stopPlacing();
  render();
}
function clearSearch() {
  query = ''; focusInput = null;
  $('#actionSearch').value = '';
}
$('#actionSearch').addEventListener('input', event => setQuery(event.target.value));
$('#actionSearch').addEventListener('keydown', event => {
  if (event.key === 'Escape') { clearSearch(); render(); event.target.blur(); }
  if (event.key === 'Enter') {
    const bind = searchResults().items.flatMap(item => item.binds).find(item => locationsOf(item.parts).length) || searchResults().items[0]?.binds[0];
    if (bind) focusBind(bind);
  }
});
window.addEventListener('keydown', event => {
  if (event.key !== '/' || event.ctrlKey || event.altKey || event.metaKey) return;
  if (event.target.closest?.('input, select, textarea, [contenteditable]')) return;
  event.preventDefault();
  $('#actionSearch').focus();
});

function renderSearch(panel) {
  const { total, items } = searchResults();
  panel.append(el('p', 'eyebrow', 'Action search'),
    el('h2', '', total ? `${total} ${total === 1 ? 'action matches' : 'actions match'} “${query}”` : `No action matches “${query}”`));
  if (!total) { panel.append(el('p', 'muted', 'Searches action names, action maps and bound inputs (for example "landing gear", "spaceship_targeting" or "js2_button5").')); return; }
  if (total > items.length) panel.append(el('p', 'hint', `Showing the first ${items.length}. Add words to narrow the search.`));
  const ul = el('ul', 'results');
  for (const { action, binds } of items) {
    const li = el('li');
    li.append(el('span', 'action-name', label(action.name)), el('span', 'action-meta', mapLabel(action.map)));
    li.title = `${action.map} / ${action.name}`;
    if (!binds.length) li.append(el('span', 'result-unbound', 'Not explicitly bound in this profile'));
    for (const bind of binds) {
      const located = locationsOf(bind.parts).length > 0;
      const node = button('', () => focusBind(bind), `result-bind${located ? ' located' : ''}${bind.input === focusInput ? ' focus' : ''}`);
      node.dataset.input = bind.input;
      node.append(el('span', 'result-device', deviceForInput(slots, bind.parts[0]).name), el('code', '', bind.input));
      for (const tag of bindingTags(bind)) node.append(el('span', 'tag', tag));
      node.title = located ? 'Show it on the photo' : 'Not on a photo yet: press the control once and mark it';
      li.append(node);
    }
    ul.append(li);
  }
  panel.append(ul, el('p', 'hint', 'Only explicit bindings in the shown profile are listed. Press a control or clear the search to go back.'));
}

// ---------- Rendering ----------
function render() { renderDevices(); renderStage(); renderPanel(); renderRecent(); renderStatus(); }

function connectedUsb() {
  const pads = native.status === 'ready' ? native.pads : seenPads;
  return new Set(pads.map(pad => identityFromKey(padKey(pad, pads)).usb));
}
// "interface 2 of 4" for products that expose several identical HID interfaces (one SC jsN each).
function interfaceLabel(key) {
  const pads = native.status === 'ready' ? native.pads : seenPads;
  const base = key.split('|').slice(0, 3).join('|');
  const total = pads.filter(pad => padKey(pad, pads).startsWith(`${base}|`)).length;
  return total > 1 ? ` · interface ${Number(key.split('|')[3].slice(1)) + 1} of ${total}` : '';
}
function renderDevices() {
  const usb = connectedUsb();
  const found = query ? foundLocations() : [];
  $('#devices').replaceChildren(...devices.map(device => {
    const node = button(device.name, () => { selectedDevice = device.id; selectedView = 0; renderDevices(); renderStage(); }, 'device-tab');
    node.setAttribute('aria-pressed', String(device.id === selectedDevice));
    node.dataset.device = device.id;
    if (usb.has(device.usb)) { node.classList.add('connected'); node.title = 'Seen by the browser in this session'; }
    const hits = found.filter(location => location.device === device.id).length;
    if (hits) node.append(el('span', 'hit-count', String(hits)));
    return node;
  }));
}
function deviceName(identity) {
  return identity.device?.name || padNames.get(identity.key) || 'Unrecognized controller';
}
function renderStage() {
  const device = devices.find(item => item.id === selectedDevice);
  if (selectedView >= device.images.length) selectedView = 0;
  $('#views').replaceChildren(...(device.images.length > 1 ? device.images.map((_, view) => {
    const node = button(`View ${view + 1}`, () => { selectedView = view; renderStage(); }, 'view-tab');
    node.setAttribute('aria-pressed', String(view === selectedView));
    return node;
  }) : []));
  const image = $('#deviceImage');
  const source = `/assets/${device.images[selectedView]}`;
  if (image.getAttribute('src') !== source) image.src = source;
  image.alt = `${device.name} photo`;
  $('#photo').classList.toggle('placing', Boolean(placing));
  $('#placeHint').hidden = !placing;
  const markers = Object.entries(prefs.markers).filter(([, marker]) => marker.device === selectedDevice && marker.view === selectedView);
  const found = query ? foundLocations().filter(location => location.device === selectedDevice && location.view === selectedView) : [];
  const foundKeys = new Map(found.filter(location => location.key).map(location => [location.key, location]));
  $('#markers').replaceChildren(...markers.map(([key, marker]) => {
    const { physical, pad } = parsePhysicalKey(key);
    const hit = foundKeys.get(key);
    const node = button('', () => show(key), `marker${key === current && !query ? ' current' : ''}${hit ? ' found' : ''}${hit?.input === focusInput && hit ? ' focus' : ''}`);
    node.style.left = `${marker.x}%`; node.style.top = `${marker.y}%`;
    node.dataset.key = key;
    const name = spotName(marker.spot);
    node.title = `${deviceName(identityFromKey(pad))} · ${name ? `${name} · ` : ''}${physicalName(physical)}`;
    node.setAttribute('aria-label', node.title);
    if (hit && hit.input === focusInput) node.append(el('span', 'marker-tag', `${label(hit.action.name)} · ${hit.input}`));
    else if (key === current && layout && !query) {
      const count = resolveControl({ layout, slots, key, prefs }).bound.length;
      node.append(el('span', 'marker-tag', `${name ? `${name} · ` : ''}${physicalName(physical)} · ${count} action${count === 1 ? '' : 's'}`));
    }
    return node;
  }));
  for (const hit of found.filter(location => location.calibrated)) {
    const node = el('span', `marker found calibrated${hit.input === focusInput ? ' focus' : ''}`);
    node.style.left = `${hit.x}%`; node.style.top = `${hit.y}%`;
    node.dataset.input = hit.input;
    node.title = `${hit.name} · ${hit.input} (calibrated in the old editor)`;
    if (hit.input === focusInput) node.append(el('span', 'marker-tag', `${label(hit.action.name)} · ${hit.input}`));
    $('#markers').append(node);
  }
  if (current && layout && !query && !prefs.markers[current]) {
    const result = resolveControl({ layout, slots, key: current, prefs });
    const anchor = calibratedAnchor(current, result.input);
    if (anchor && anchor.device === selectedDevice && anchor.view === selectedView) {
      const node = el('span', 'marker current calibrated');
      node.style.left = `${anchor.x}%`; node.style.top = `${anchor.y}%`;
      node.dataset.key = current;
      node.title = `${anchor.name} (calibrated in the old editor)`;
      node.append(el('span', 'marker-tag', `${anchor.name} · ${result.bound.length} action${result.bound.length === 1 ? '' : 's'}`));
      $('#markers').append(node);
    }
  }
  if (needsSpot()) renderSpotPicker();
  markHeld();
}

function spotName(id) {
  return id ? photoSpots.find(spot => spot.id === id)?.name || '' : '';
}
// Where the control appears on a photo: a spot the user linked, or an old-editor calibration.
function located(key) {
  return Boolean(prefs.markers[key] || (layout && calibratedAnchor(key)));
}
// The pressed control has no place on the photo yet and belongs to (or may belong to) the shown controller.
function needsSpot() {
  if (!current || placing || query || located(current)) return false;
  const device = identityFromKey(parsePhysicalKey(current).pad).device;
  return !device || device.id === selectedDevice;
}
function renderSpotPicker() {
  const { physical } = parsePhysicalKey(current);
  const kind = physical.kind === 'axis' ? 'axis' : 'button';
  const taken = new Set(Object.values(prefs.markers).map(marker => marker.spot).filter(Boolean));
  const spots = photoSpots.filter(spot => spot.device === selectedDevice && spot.view === selectedView && spot.kind === kind && !taken.has(spot.id));
  const banner = el('div', 'press-banner');
  banner.append(el('strong', '', `Pressed ${physicalName(physical)}`),
    el('span', '', spots.length ? ' · click its dot (or anywhere on the photo) to show it here on every press'
      : ' · click where it is on the photo to show it here on every press'));
  $('#markers').append(banner, ...spots.map(spot => {
    const node = button('', () => saveMarker(current, { device: spot.device, view: spot.view, x: spot.x, y: spot.y, spot: spot.id }), 'spot');
    node.style.left = `${spot.x}%`; node.style.top = `${spot.y}%`;
    node.dataset.spot = spot.id;
    node.title = `${spot.name}: this is ${physicalName(physical)}`;
    node.setAttribute('aria-label', node.title);
    node.append(el('span', 'spot-name', spot.name));
    return node;
  }));
}
async function saveMarker(key, marker) {
  prefs = { ...prefs, markers: { ...prefs.markers, [key]: marker } };
  await savePrefs();
  render();
  const { physical } = parsePhysicalKey(key);
  toast(`${physicalName(physical)} will now light up on the photo${marker.spot ? ` (${spotName(marker.spot)})` : ''}.`);
}
function markHeld() {
  for (const node of document.querySelectorAll('#markers [data-key]')) node.classList.toggle('held', held.has(node.dataset.key));
}

const sourceText = {
  manual: 'SC input set by you',
  saved: 'Slot chosen by you',
  product: 'Slot matched by product ID',
  likely: 'Likely slot: the only matching slot with bindings here',
  ambiguous: 'Several slots report this product',
  unknown: 'No slot in this profile reports this product'
};

function renderPanel() {
  const panel = $('#panel');
  panel.replaceChildren();
  if (loadError) { panel.append(el('h2', '', 'Bindings unavailable'), el('p', 'error', loadError)); return; }
  if (query && layout) { renderSearch(panel); return; }
  if (!current) {
    panel.append(el('p', 'eyebrow', 'Ready'), el('h2', '', 'Press a button or move an axis'),
      el('p', 'muted', 'Any button, hat or axis on your controllers. Its bound actions appear here, grouped by situation.'));
    if (!navigator.getGamepads && native.status !== 'ready') panel.append(el('p', 'error', 'This browser does not support controller input. Use Microsoft Edge or Chrome.'));
    return;
  }
  if (!layout) return;
  const result = resolveControl({ layout, slots, key: current, prefs });
  const head = el('div', 'press-head');
  head.append(el('p', 'eyebrow', `${deviceName(result.identity)}${interfaceLabel(current)}`), el('h2', '', physicalName(result.physical)));
  const id = el('div', 'sc-input');
  id.dataset.input = result.input || '';
  const certain = ['manual', 'saved', 'product'].includes(result.slotSource);
  const select = el('select', `slot-select${certain ? '' : ' uncertain'}`);
  select.setAttribute('aria-label', 'SC slot (jsN) for this controller');
  const automatic = {
    product: `Auto · ${result.slot}`, likely: `Auto · ${result.slot} (likely)`,
    ambiguous: 'Choose jsN…', unknown: 'Choose jsN…'
  };
  const auto = el('option', '', automatic[result.slotSource] || 'Auto (detect)');
  auto.value = '';
  select.append(auto);
  const counts = new Map([...result.candidates, ...result.others].map(item => [item.slot, item.count]));
  const products = new Map(slots.map(slot => [slot.id, slot.products]));
  const productName = list => [...new Set(list.map(product => {
    const guid = /\{([0-9A-F]{4})([0-9A-F]{4})-/i.exec(product);
    const known = guid && devices.find(device => device.usb === `${guid[2]}:${guid[1]}`.toLowerCase());
    return known?.name || product.replace(/\s*\{.*$/, '').trim() || 'Unnamed product';
  }))].join(' / ');
  const ids = [...new Set([...slots.map(slot => slot.id), ...Array.from({ length: 16 }, (_, index) => `js${index + 1}`)])]
    .sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)));
  const optionFor = slot => {
    const option = el('option');
    option.value = slot;
    const count = counts.get(slot) ?? 0;
    const known = products.get(slot);
    const who = !known ? 'not in profile' : known.length ? productName(known) : 'no device identity';
    option.textContent = `${slot} · ${who}${result.token ? ` · ${count} action${count === 1 ? '' : 's'} here` : ''}`;
    return option;
  };
  const sameProduct = el('optgroup'); sameProduct.label = 'Same product as this controller';
  const rest = el('optgroup'); rest.label = result.candidates.length ? 'Other slots' : 'All slots';
  for (const slot of ids) (result.candidates.some(item => item.slot === slot) ? sameProduct : rest).append(optionFor(slot));
  if (sameProduct.children.length) select.append(sameProduct);
  select.append(rest);
  select.value = result.slotSource === 'saved' ? result.slot : '';
  select.addEventListener('change', () => {
    const pad = result.identity.key;
    const pads = { ...prefs.pads };
    if (select.value) pads[pad] = select.value; else delete pads[pad];
    // A slot choice covers every control of this interface, so drop older per-control input corrections on it.
    const inputs = Object.fromEntries(Object.entries(prefs.inputs).filter(([key]) => !key.startsWith(`${pad}|`)));
    prefs = { ...prefs, pads, inputs };
    savePrefs().then(() => { render(); toast(select.value ? `Saved: every control on this controller is now ${select.value}.` : 'Slot back to automatic.'); })
      .catch(error => toast(error.message, true));
  });
  const code = el('code', '', result.inputSource === 'manual' ? result.input : result.token ? `_${result.token}` : '_?');
  id.append(result.inputSource === 'manual' ? code : select, ...(result.inputSource === 'manual' ? [] : [code]));
  id.append(el('span', `badge ${certain ? 'ok' : 'warn'}`, sourceText[result.slotSource]));
  head.append(id);
  if (result.slotSource === 'ambiguous' || result.slotSource === 'unknown') head.append(el('p', 'hint warn-text', result.slotSource === 'unknown'
    ? 'No slot in this profile reports this controller. Pick its jsN from the list; slots without a device identity are likely candidates.'
    : 'Several slots report this product. Pick the jsN whose actions match what this control does in game.'));
  else if (result.slotSource === 'likely') head.append(el('p', 'hint', 'Identical interfaces cannot be told apart; this is a guess. Change the jsN if it is wrong. The choice applies to every control on this controller.'));
  if (result.inputSource === 'numbering') head.append(el('p', 'hint', result.token
    ? `"${result.token}" assumes Windows numbering (browser ${result.physical.kind} ${result.physical.index + (result.physical.kind === 'button' ? 1 : 0)}). Unverified until checked in game.`
    : 'No SC axis name is known for this browser axis.'));
  if (result.inputSource === 'manual') head.append(button('Remove old input correction to choose a slot', async () => {
    const inputs = { ...prefs.inputs }; delete inputs[current];
    prefs = { ...prefs, inputs }; await savePrefs(); render();
  }, 'link'));
  panel.append(head);

  const list = el('section', 'bound');
  if (!result.input) list.append(el('p', 'muted', 'Choose the SC slot to see bound actions.'));
  else if (compared.some(Boolean)) list.append(renderComparison(result));
  else if (!result.bound.length) list.append(el('p', 'empty', `Nothing is explicitly bound to ${result.input} in this profile.`));
  else {
    list.append(el('h3', '', `${result.bound.length} bound action${result.bound.length === 1 ? '' : 's'}`));
    for (const group of groupBound(result.bound, overrides)) {
      const section = el('div', `group group-${group.id}`);
      section.append(el('h4', '', group.name));
      const ul = el('ul');
      for (const entry of group.items) {
        const li = el('li');
        li.append(el('span', 'action-name', label(entry.action.name)));
        const meta = el('span', 'action-meta', mapLabel(entry.action.map));
        for (const tag of bindingTags(entry)) meta.append(el('span', 'tag', tag));
        for (const other of entry.situations.slice(1)) meta.append(el('span', 'tag situation', groupOrder.find(item => item.id === other)?.name || other));
        li.append(meta);
        li.title = `${entry.action.map} / ${entry.action.name} · ${entry.input}`;
        ul.append(li);
      }
      section.append(ul);
      list.append(section);
    }
    list.append(el('p', 'hint', 'Situation groups are inferred from action maps; the XML does not record mode gating.'));
  }
  panel.append(list);

  const tools = el('div', 'tools');
  const marker = prefs.markers[current];
  const anchor = !marker && calibratedAnchor(current, result.input);
  if (anchor) tools.append(el('p', 'hint', `Shown on the photo from your old-editor calibration (${anchor.name}).`));
  else if (needsSpot()) tools.append(el('p', 'hint', 'Not on the photo yet: click its dot on the picture once and it lights up on every press.'));
  tools.append(button(marker ? 'Move marker on photo' : 'Mark on photo', () => startPlacing(current)));
  if (marker) tools.append(button('Remove marker', async () => {
    const markers = { ...prefs.markers }; delete markers[current];
    prefs = { ...prefs, markers }; await savePrefs(); render();
  }));
  panel.append(tools);

}

function renderRecent() {
  $('#recent').replaceChildren(...recent.map(key => {
    const { pad, physical } = parsePhysicalKey(key);
    const node = button(`${deviceName(identityFromKey(pad))} · ${physicalName(physical)}`, () => show(key), 'chip');
    node.setAttribute('aria-pressed', String(key === current));
    return node;
  }));
}
function renderStatus() {
  const direct = native.status === 'ready';
  if (native.status === 'connecting') { $('#padStatus').textContent = 'Starting direct controller reading…'; return; }
  if (!direct && !navigator.getGamepads) { $('#padStatus').textContent = 'Controller input not supported in this browser.'; return; }
  if (direct && !native.pads.length) { $('#padStatus').textContent = 'Reading controllers directly: none connected.'; return; }
  const fallback = native.status === 'unavailable' ? ` Direct reading unavailable${native.message ? ` (${native.message})` : ''}; the browser shows at most four controllers.` : '';
  if (!direct && !seenPads.length) { $('#padStatus').textContent = `No controllers yet. Press any button; browsers reveal controllers only after a press.${fallback}`; return; }
  const counts = new Map();
  for (const pad of direct ? native.pads : seenPads) {
    const identity = identityFromKey(padKey(pad, direct ? native.pads : seenPads));
    const name = identity.device?.name || pad.id.replace(/\s*\(.*$/, '');
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  const list = [...counts].map(([name, count]) => count > 1 ? `${name} ×${count}` : name).join(', ');
  $('#padStatus').textContent = direct ? `Reading directly (all interfaces): ${list}` : `Seen: ${list}.${fallback}`;
}

// ---------- Marker placement ----------
function startPlacing(key) {
  placing = key;
  const marker = prefs.markers[key];
  if (marker) { selectedDevice = marker.device; selectedView = marker.view; }
  render();
}
function stopPlacing() { placing = null; $('#photo').classList.remove('placing'); $('#placeHint').hidden = true; }
$('#photo').addEventListener('click', event => {
  const key = placing || (needsSpot() ? current : null);
  if (!key || event.target.closest('.marker, .spot, .press-banner')) return;
  const rect = $('#deviceImage').getBoundingClientRect();
  const x = Math.round((event.clientX - rect.left) / rect.width * 1000) / 10;
  const y = Math.round((event.clientY - rect.top) / rect.height * 1000) / 10;
  if (x < 0 || x > 100 || y < 0 || y > 100) return;
  stopPlacing();
  saveMarker(key, { device: selectedDevice, view: selectedView, x, y }).catch(error => toast(error.message, true));
});
$('#cancelPlace').addEventListener('click', event => { event.stopPropagation(); stopPlacing(); render(); });
$('#source').addEventListener('change', async () => {
  const value = $('#source').value;
  try {
    const id = value.startsWith('game:') ? value.slice(5) : null;
    if (id && games && games.settings.active !== id) {
      games = await api('/api/game-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...games.settings, active: id }) });
    }
    prefs = { ...prefs, source: id === null ? 'workspace' : 'active' };
    await savePrefs();
    if (gameSignature() !== gameKey) await gameChanged(); else await loadBindings();
  } catch (error) { toast(error.message, true); renderSourceSelect(); }
});
window.addEventListener('keydown', event => { if (event.key === 'Escape' && placing) { stopPlacing(); render(); } });

async function init() {
  try { prefs = await api('/api/viewer-preferences'); } catch (error) { toast(error.message, true); }
  render();
  connectNative();
  await loadGames();
  gameKey = gameSignature();
  await loadBindings();
  renderCompareSelects();
  loadLayoutList().then(loadCompared).catch(error => toast(error.message, true));
  requestAnimationFrame(sample);
}
init();
