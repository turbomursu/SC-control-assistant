import http from 'node:http';
import { readFile, writeFile, mkdir, rename, copyFile, stat, readdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { loadGameSettings, defaultSettings, validGameSettings, activeInstall, gamePaths, describeInstall, detectInstalls, readBuild, samePath, settingsFile } from './tools/game-paths.mjs';
import { startShipService, SHIP_PORT } from './tools/ship/service.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(root, 'public');
const dataDir = process.env.SC_EDITOR_DATA || path.join(root, 'data');
const exportDir = path.join(dataDir, 'exports');
const stateFile = path.join(dataDir, 'workspace.json');
const referenceFile = path.join(dataDir, 'references.json');
const preferencesFile = path.join(dataDir, 'inspector-preferences.json');
// Game folders (LIVE, PTU, HOTFIX...): the active one decides which actionmaps.xml, export folder and build are read.
let { settings: gameSettings, saved: gameSettingsSaved } = loadGameSettings(dataDir);
const install = () => activeInstall(gameSettingsSaved ? gameSettings : (gameSettings = defaultSettings()));
const gameFiles = () => gamePaths(install());
const sources = {
  active: () => gameFiles().actionmaps,
  exported: () => path.join(gameFiles().mappingsDir, 'layout_290806_exported.xml')
};
// Layouts exported from the game (Options > Keybindings > Control profiles > Save). Listed for comparison only; never written.
const mappingsDir = () => process.env.SC_EDITOR_MAPPINGS || gameFiles().mappingsDir;
// The Star Citizen Profile Editor's example layouts, where its installer puts them for this Windows user.
const examplesDir = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'Star Citizen Profile Editor', 'example-profiles');
const referenceSources = () => [
  { id: 'live-export', kind: `Previous ${install().name} export`, path: sources.exported() },
  { id: 'example-twcs', kind: 'Installed editor example; LIVE compatibility unverified', path: path.join(examplesDir, 'layout_Thrustmaster.T.16000M.and.TWCS.modified.xml') },
  { id: 'example-hotas', kind: 'Installed editor example; LIVE compatibility unverified', path: path.join(examplesDir, 'layout_HOTAS_exported.xml') },
  { id: 'example-vpc', kind: 'Installed editor example; LIVE compatibility unverified', path: path.join(examplesDir, 'layout_DualVPCAlphas_exported.xml') }
];
let gameWrites = Promise.resolve();
function gameSettingsView() {
  const settings = gameSettingsSaved ? gameSettings : (gameSettings = defaultSettings());
  const installs = settings.installs.map(describeInstall);
  const detected = detectInstalls().filter(found => !settings.installs.some(item => samePath(item.root, found.root)));
  return { settings, saved: gameSettingsSaved, file: settingsFile(dataDir), installs, detected, mappingsOverride: process.env.SC_EDITOR_MAPPINGS || null };
}
let importedReferences = [];
let savingReferences = false;
let inspectorPreferences = { version: 1, hiddenControls: [], hiddenObserved: [] };
let preferenceWrites = Promise.resolve();
const port = Number(process.env.SC_EDITOR_PORT || 4173);
const origin = `http://127.0.0.1:${port}`;
let revision = 0;
let workspace = null;
let saving = false;
await mkdir(exportDir, { recursive: true });
try {
  const saved = JSON.parse(await readFile(stateFile, 'utf8'));
  revision = saved.revision;
  workspace = saved.workspace;
} catch (error) {
  if (error.code !== 'ENOENT') throw new Error(`Cannot load ${stateFile}; restore a backup before starting.`, { cause: error });
}
try {
  const saved = JSON.parse(await readFile(referenceFile, 'utf8'));
  if (saved.version !== 1 || !Array.isArray(saved.items)) throw new Error('Invalid reference library.');
  importedReferences = saved.items;
} catch (error) {
  if (error.code !== 'ENOENT') throw new Error(`Cannot load ${referenceFile}; preserve it and restore a valid reference library.`, { cause: error });
}
const digest = xml => createHash('sha256').update(xml).digest('hex');
// View-only Control inspector preferences; kept apart from the binding workspace and XML.
const preferencePatterns = {
  hiddenControls: /^(js|kb|mo|gp)[1-9]\d*_\S{1,80}$/i,
  hiddenObserved: /^[^\r\n]{1,400}\|\d{1,3}\|(button|axis)\|\d{1,4}$/
};
function validPreferences(value) {
  const valid = list => Array.isArray(value?.[list]) && value[list].length <= 5000 &&
    value[list].every(item => typeof item === 'string' && preferencePatterns[list].test(item)) && new Set(value[list]).size === value[list].length;
  if (value?.version !== 1 || !valid('hiddenControls') || !valid('hiddenObserved')) {
    throw Object.assign(new Error('Invalid inspector hidden-input preferences.'), { status: 400 });
  }
  return { version: 1, hiddenControls: value.hiddenControls, hiddenObserved: value.hiddenObserved };
}
// Controller viewer: per-interface slot choices, input corrections and photo markers. Never touches XML.
const viewerFile = path.join(dataDir, 'viewer-preferences.json');
const padKeyPattern = '[0-9a-f]{4}:[0-9a-f]{4}\\|b\\d{1,3}\\|a\\d{1,3}\\|#\\d{1,2}';
const viewerPatterns = {
  pad: new RegExp(`^${padKeyPattern}$`),
  physical: new RegExp(`^${padKeyPattern}\\|(button\\|\\d{1,3}|axis\\|\\d{1,2}|hat\\|\\d{1,2}\\|(up|down|left|right))$`),
  slot: /^js[1-9]\d{0,2}$/,
  input: /^js[1-9]\d{0,2}_[a-z0-9_]{1,40}$/,
  device: /^[a-z][a-z0-9-]{1,30}$/,
  spot: /^[a-z][a-z0-9-]{1,40}$/,
  compare: /^(?:(?:mappings|exports):[^\\/:*?"<>|\r\n]{1,200}\.xml|imported:[0-9a-f]{64})$/i
};
let viewerPreferences = { version: 1, source: 'active', pads: {}, inputs: {}, markers: {}, compare: ['', ''] };
let viewerWrites = Promise.resolve();
function validViewer(value) {
  const record = (object, keyPattern, check) => object && typeof object === 'object' && !Array.isArray(object) &&
    Object.keys(object).length <= 2000 && Object.entries(object).every(([key, item]) => keyPattern.test(key) && check(item));
  const percent = number => typeof number === 'number' && Number.isFinite(number) && number >= 0 && number <= 100;
  const ok = value?.version === 1 && ['active', 'workspace'].includes(value.source) &&
    record(value.pads, viewerPatterns.pad, slot => typeof slot === 'string' && viewerPatterns.slot.test(slot)) &&
    record(value.inputs, viewerPatterns.physical, input => typeof input === 'string' && viewerPatterns.input.test(input)) &&
    record(value.markers, viewerPatterns.physical, marker => marker && typeof marker.device === 'string' && viewerPatterns.device.test(marker.device) &&
      Number.isInteger(marker.view) && marker.view >= 0 && marker.view < 8 && percent(marker.x) && percent(marker.y) &&
      (marker.spot === undefined || (typeof marker.spot === 'string' && viewerPatterns.spot.test(marker.spot))) &&
      Object.keys(marker).length === (marker.spot === undefined ? 4 : 5)) &&
    (value.compare === undefined || (Array.isArray(value.compare) && value.compare.length === 2 &&
      value.compare.every(id => id === '' || (typeof id === 'string' && viewerPatterns.compare.test(id)))));
  if (!ok) throw Object.assign(new Error('Invalid controller viewer preferences.'), { status: 400 });
  return { version: 1, source: value.source, pads: value.pads, inputs: value.inputs, markers: value.markers, compare: value.compare || ['', ''] };
}
try {
  viewerPreferences = validViewer(JSON.parse(await readFile(viewerFile, 'utf8')));
} catch (error) {
  if (error.code !== 'ENOENT') throw new Error(`Cannot load ${viewerFile}; preserve it, then fix or remove it.`, { cause: error });
}
try {
  inspectorPreferences = validPreferences(JSON.parse(await readFile(preferencesFile, 'utf8')));
} catch (error) {
  if (error.code !== 'ENOENT') throw new Error(`Cannot load ${preferencesFile}; preserve it, then fix or remove it.`, { cause: error });
}

// Layout files the viewer can compare against the active profile: the game's export folder, this tool's exports and
// XML the user imported into the reference library. Folder files are read-only and looked up by exact directory entry.
const layoutFolders = { mappings: mappingsDir, exports: () => exportDir };
async function folderLayouts(kind) {
  const dir = layoutFolders[kind]();
  let names;
  try { names = await readdir(dir); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const items = await Promise.all(names.filter(name => /\.xml$/i.test(name) && viewerPatterns.compare.test(`${kind}:${name}`)).map(async name => {
    try {
      const info = await stat(path.join(dir, name));
      return info.isFile() ? { id: `${kind}:${name}`, name, kind, modified: info.mtime.toISOString() } : null;
    } catch { return null; }
  }));
  return items.filter(Boolean).sort((a, b) => b.modified.localeCompare(a.modified));
}
async function comparableLayout(id) {
  const match = /^(mappings|exports|imported):(.+)$/.exec(id || '');
  if (!match || !viewerPatterns.compare.test(id)) throw Object.assign(new Error('Unknown layout.'), { status: 400 });
  const [, kind, name] = match;
  if (kind === 'imported') {
    const item = importedReferences.find(reference => reference.id === name);
    if (!item) throw Object.assign(new Error('That imported layout was removed.'), { status: 404 });
    return { id, name: item.name, kind, modified: item.modified, xml: item.xml };
  }
  const item = (await folderLayouts(kind)).find(entry => entry.name === name);
  if (!item) throw Object.assign(new Error(`${name} is no longer in its folder.`), { status: 404 });
  const file = path.join(layoutFolders[kind](), name);
  if ((await stat(file)).size > 4 * 1024 * 1024) throw Object.assign(new Error('Layout file is too large (4 MB limit).'), { status: 413 });
  return { ...item, xml: await readFile(file, 'utf8') };
}

async function writeReferences(items) {
  if (savingReferences) throw Object.assign(new Error('Reference library is being saved. Retry your change.'), { status: 409 });
  savingReferences = true;
  try {
    await writeFile(`${referenceFile}.tmp`, JSON.stringify({ version: 1, items }, null, 2), 'utf8');
    await rename(`${referenceFile}.tmp`, referenceFile);
    importedReferences = items;
  } finally { savingReferences = false; }
}

function send(res, status, value, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8` });
  res.end(type === 'application/json' ? JSON.stringify(value) : value);
}

// Direct controller reading. Browsers expose at most four gamepads, so the viewer streams HID input from a
// read-only Windows helper (tools\hid-reader.ps1). It runs only while a viewer page is open and never writes to devices.
const hidDisabled = process.platform !== 'win32' || process.env.SC_EDITOR_HID === 'off';
const hid = { child: null, clients: new Set(), devices: null, states: new Map(), pending: new Map(), message: '', stopTimer: null, flushTimer: null };
function hidSend(res, message) { res.write(`data: ${JSON.stringify(message)}\n\n`); }
function hidBroadcast(message) { for (const res of hid.clients) hidSend(res, message); }
function hidLine(line) {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.t === 'devices' && Array.isArray(message.list)) {
    hid.devices = message.list.map(({ path: devicePath = '', ...device }) => ({ ...device, collection: Number(/&col(\d+)/i.exec(devicePath)?.[1]) || 0 }));
    const ids = new Set(hid.devices.map(device => device.i));
    for (const id of hid.states.keys()) if (!ids.has(id)) hid.states.delete(id);
    hidBroadcast({ t: 'devices', list: hid.devices });
    for (const state of hid.states.values()) hidBroadcast(state);
  } else if (message.t === 's') {
    hid.states.set(message.i, message);
    hid.pending.set(message.i, message);
    hid.flushTimer ??= setTimeout(() => {
      hid.flushTimer = null;
      for (const state of hid.pending.values()) hidBroadcast(state);
      hid.pending.clear();
    }, 20);
  } else if (message.t === 'error') hid.message = String(message.message || '').slice(0, 300);
}
function hidStart() {
  clearTimeout(hid.stopTimer); hid.stopTimer = null;
  if (hid.child || hidDisabled) return;
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'tools', 'hid-reader.ps1')],
    { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  hid.child = child; hid.message = '';
  let buffer = '', stderr = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    if (hid.child !== child) return;
    const lines = (buffer + chunk).split(/\r?\n/);
    buffer = lines.pop();
    if (buffer.length > 1e6) buffer = '';
    for (const line of lines) hidLine(line);
  });
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
  child.stdin.on('error', () => {});
  child.on('error', error => { hid.message = error.message; });
  child.on('exit', code => {
    if (hid.child !== child) return;
    hid.child = null; hid.devices = null; hid.states.clear();
    if (code) hid.message = stderr.trim().split(/\r?\n/)[0] || hid.message || `Controller reader exited (${code}).`;
    if (hid.clients.size) hidBroadcast({ t: 'unavailable', message: hid.message || 'Controller reader stopped.' });
  });
}
function hidStream(req, res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
  res.write('retry: 5000\n\n');
  if (hidDisabled) { hidSend(res, { t: 'unavailable', message: 'Direct controller reading is turned off.' }); return; }
  hid.clients.add(res);
  hidStart();
  if (hid.devices) {
    hidSend(res, { t: 'devices', list: hid.devices });
    for (const state of hid.states.values()) hidSend(res, state);
  } else if (!hid.child) hidSend(res, { t: 'unavailable', message: hid.message || 'Controller reader could not start.' });
  const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), 20000);
  req.on('close', () => {
    clearInterval(heartbeat);
    hid.clients.delete(res);
    if (hid.clients.size || !hid.child) return;
    // Closing stdin ends the helper; keep it briefly so reloads do not pay the start-up cost again.
    hid.stopTimer = setTimeout(() => {
      hid.stopTimer = null;
      const child = hid.child;
      if (!child) return;
      // Detach first so a page opened while this helper shuts down starts a fresh one instead of inheriting its exit.
      hid.child = null; hid.devices = null; hid.states.clear(); hid.pending.clear();
      child.stdin.end();
      setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill(); }, 5000).unref();
    }, 15000);
  });
}

async function jsonBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 12 * 1024 * 1024) throw Object.assign(new Error('File is too large (12 MB limit).'), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('Invalid JSON request.'), { status: 400 }); }
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try {
    if (req.headers.host !== `127.0.0.1:${port}` ||
        (req.headers.origin && req.headers.origin !== origin) ||
        (req.headers['sec-fetch-site'] === 'cross-site' && req.headers['sec-fetch-mode'] !== 'navigate')) {
      return send(res, 403, { error: 'Only same-origin loopback requests are allowed.' });
    }
    const url = new URL(req.url, origin);
    if (req.method === 'GET' && url.pathname === '/api/health') {
      return send(res, 200, { app: 'sc-control-assistant', version: 1 });
    }
    if (req.method === 'GET' && url.pathname === '/api/hid/stream') return hidStream(req, res);
    if (req.method === 'GET' && url.pathname === '/api/workspace') {
      return send(res, 200, { revision, workspace, exportDir });
    }
    if (req.method === 'GET' && url.pathname === '/api/viewer-preferences') {
      return send(res, 200, viewerPreferences);
    }
    if (req.method === 'PUT' && url.pathname === '/api/viewer-preferences') {
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'JSON required.' });
      const next = validViewer(await jsonBody(req));
      const write = viewerWrites.catch(() => {}).then(async () => {
        await writeFile(`${viewerFile}.tmp`, JSON.stringify(next, null, 2), 'utf8');
        await rename(`${viewerFile}.tmp`, viewerFile);
        viewerPreferences = next;
      });
      viewerWrites = write;
      await write;
      return send(res, 200, viewerPreferences);
    }
    if (req.method === 'GET' && url.pathname === '/api/inspector-preferences') {
      return send(res, 200, inspectorPreferences);
    }
    if (req.method === 'POST' && url.pathname === '/api/inspector-preferences') {
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'JSON required.' });
      const body = await jsonBody(req);
      if (!Object.hasOwn(preferencePatterns, body.list) || typeof body.hidden !== 'boolean' || !Array.isArray(body.keys) || body.keys.length > 5000 ||
          !body.keys.every(key => typeof key === 'string' && preferencePatterns[body.list].test(key))) {
        return send(res, 400, { error: 'Invalid hide/unhide request.' });
      }
      const write = preferenceWrites.catch(() => {}).then(async () => {
        const items = new Set(inspectorPreferences[body.list]);
        for (const key of body.keys) body.hidden ? items.add(key) : items.delete(key);
        const next = validPreferences({ ...inspectorPreferences, [body.list]: [...items] });
        await writeFile(`${preferencesFile}.tmp`, JSON.stringify(next, null, 2), 'utf8');
        await rename(`${preferencesFile}.tmp`, preferencesFile);
        inspectorPreferences = next;
      });
      preferenceWrites = write;
      await write;
      return send(res, 200, inspectorPreferences);
    }
    if (req.method === 'GET' && url.pathname === '/api/layouts') {
      const [mappings, exports] = await Promise.all([folderLayouts('mappings'), folderLayouts('exports')]);
      const imported = importedReferences.map(item => ({ id: `imported:${item.id}`, name: item.name, kind: 'imported', modified: item.modified }));
      return send(res, 200, { items: [...mappings, ...imported, ...exports], mappingsDir: mappingsDir(), install: install().name });
    }
    if (req.method === 'GET' && url.pathname === '/api/layouts/xml') {
      return send(res, 200, await comparableLayout(url.searchParams.get('id')));
    }
    if (req.method === 'GET' && url.pathname === '/api/reference-layouts') {
      const results = await Promise.all(referenceSources().map(async source => {
        try {
          const [xml, info] = await Promise.all([readFile(source.path, 'utf8'), stat(source.path)]);
          return { ...source, name: path.basename(source.path), modified: info.mtime.toISOString(), xml, digest: digest(xml), imported: false };
        } catch (error) {
          return { id: source.id, name: path.basename(source.path), error: error.message };
        }
      }));
      return send(res, 200, { items: [...results.filter(item => !item.error), ...importedReferences], errors: results.filter(item => item.error) });
    }
    if (req.method === 'POST' && url.pathname === '/api/reference-layouts') {
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'JSON required.' });
      const body = await jsonBody(req);
      if (typeof body.xml !== 'string' || Buffer.byteLength(body.xml) > 1024 * 1024 || !/<ActionMaps[\s>]/.test(body.xml) || /<!DOCTYPE|<!ENTITY/i.test(body.xml)) return send(res, 400, { error: 'Expected layout XML without a DTD (1 MB per reference limit).' });
      if (typeof body.name !== 'string' || !body.name.trim()) return send(res, 400, { error: 'Reference name is required.' });
      const hash = digest(body.xml);
      const existing = importedReferences.find(item => item.digest === hash);
      if (existing) return send(res, 200, existing);
      if (importedReferences.length >= 20 || importedReferences.reduce((sum, item) => sum + Buffer.byteLength(item.xml), 0) + Buffer.byteLength(body.xml) > 5 * 1024 * 1024) return send(res, 400, { error: 'Reference library limit reached (20 files / 5 MB). Remove an imported reference first.' });
      const item = { id: hash, digest: hash, name: body.name.slice(0, 180), xml: body.xml, kind: 'User-imported reference; LIVE compatibility unverified', modified: new Date().toISOString(), imported: true };
      await writeReferences([...importedReferences, item]);
      return send(res, 201, item);
    }
    if (req.method === 'DELETE' && url.pathname === '/api/reference-layouts') {
      const id = url.searchParams.get('id');
      if (!importedReferences.some(item => item.id === id)) return send(res, 404, { error: 'Only uploaded references can be removed.' });
      await writeReferences(importedReferences.filter(item => item.id !== id));
      return send(res, 200, { removed: id });
    }
    if (req.method === 'GET' && url.pathname === '/api/source') {
      const name = url.searchParams.get('name');
      if (!Object.hasOwn(sources, name)) return send(res, 400, { error: 'Unknown read-only source.' });
      const source = sources[name](), game = install();
      let xml, info;
      try { [xml, info] = await Promise.all([readFile(source, 'utf8'), stat(source)]); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        throw Object.assign(new Error(`${game.name}: ${path.basename(source)} not found at ${source}. Check Game folders.`), { status: 404 });
      }
      const build = readBuild(game) || 'Not available';
      return send(res, 200, { xml, name: path.basename(source), path: source, modified: info.mtime.toISOString(), build, install: { id: game.id, name: game.name, profile: game.profile } });
    }
    if (req.method === 'GET' && url.pathname === '/api/game-settings') return send(res, 200, gameSettingsView());
    if (req.method === 'PUT' && url.pathname === '/api/game-settings') {
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'JSON required.' });
      const next = validGameSettings(await jsonBody(req));
      const write = gameWrites.catch(() => {}).then(async () => {
        const file = settingsFile(dataDir);
        await writeFile(`${file}.tmp`, JSON.stringify(next, null, 2), 'utf8');
        await rename(`${file}.tmp`, file);
        gameSettings = next; gameSettingsSaved = true;
      });
      gameWrites = write;
      await write;
      return send(res, 200, gameSettingsView());
    }
    if (req.method === 'PUT' && url.pathname === '/api/workspace') {
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'JSON required.' });
      const body = await jsonBody(req);
      if (saving || body.revision !== revision) return send(res, 409, { error: 'Another tab saved this workspace. Download your project backup, then reload before editing further.' });
      if (!body.workspace || body.workspace.version !== 1 || typeof body.workspace.xml !== 'string' ||
          !Array.isArray(body.workspace.anchors)) return send(res, 400, { error: 'Invalid workspace.' });
      saving = true;
      try {
        if (workspace) await copyFile(stateFile, path.join(dataDir, 'workspace.previous.json'));
        const next = { revision: revision + 1, workspace: body.workspace };
        const temp = path.join(dataDir, 'workspace.tmp');
        await writeFile(temp, JSON.stringify(next, null, 2), 'utf8');
        await rename(temp, stateFile);
        revision = next.revision;
        workspace = next.workspace;
        return send(res, 200, { revision });
      } finally { saving = false; }
    }
    if (req.method === 'POST' && url.pathname === '/api/export') {
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, { error: 'JSON required.' });
      const body = await jsonBody(req);
      const withoutProlog = typeof body.xml === 'string' ? body.xml.replace(/^\s*(?:(?:<\?[\s\S]*?\?>|<!--[\s\S]*?-->)\s*)*/, '') : '';
      if (typeof body.xml !== 'string' || !/^<ActionMaps[\s>]/.test(withoutProlog) ||
          /<!DOCTYPE|<!ENTITY/i.test(body.xml)) return send(res, 400, { error: 'Expected a layout ActionMaps document without a DTD.' });
      const label = String(body.name || 'custom').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || 'custom';
      const filename = `layout_${label}_${new Date().toISOString().replace(/[:.]/g, '-')}_${randomUUID().slice(0, 8)}.xml`;
      await writeFile(path.join(exportDir, filename), body.xml, { encoding: 'utf8', flag: 'wx' });
      return send(res, 201, { filename, path: path.join(exportDir, filename), url: `/exports/${filename}` });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/exports/')) {
      const filename = url.pathname.slice('/exports/'.length);
      if (!/^layout_[a-zA-Z0-9_.-]+\.xml$/.test(filename)) return send(res, 400, { error: 'Invalid filename.' });
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      return send(res, 200, await readFile(path.join(exportDir, filename), 'utf8'), 'application/xml');
    }
    if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed.' });
    // The bindings editor moved out of the reference pages; keep old links and bookmarks working.
    if (url.pathname === '/legacy/editor.html') { res.writeHead(301, { Location: `/editor.html${url.search}` }); return res.end(); }
    if (url.pathname === '/ship') { res.writeHead(302, { Location: `http://127.0.0.1:${SHIP_PORT || 4190}/${url.searchParams.has('test') ? 'test' : ''}` }); return res.end(); }
    const relative = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = path.resolve(publicDir, `.${relative}`);
    if (!file.startsWith(publicDir + path.sep)) return send(res, 403, { error: 'Outside public directory.' });
    const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.txt': 'text/plain', '.json': 'application/json' };
    const bytes = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'text/plain' });
    res.end(bytes);
  } catch (error) {
    console.error(error.message);
    send(res, error.status || (error.code === 'ENOENT' ? 404 : 500), { error: error.message });
  }
});
server.on('error', async error => {
  if (error.code === 'EADDRINUSE' && process.argv.includes('--open')) {
    try {
      const response = await fetch(`${origin}/api/health`);
      if ((await response.json()).app === 'sc-control-assistant') {
        openBrowser();
        process.exit(0);
      }
    } catch { /* The occupied port belongs to something else; report it below. */ }
  }
  console.error(`Cannot start editor: ${error.message}. Set SC_EDITOR_PORT to use another port.`);
  process.exit(1);
});
function openBrowser() {
  const child = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', origin], { stdio: 'ignore' });
  child.on('error', error => console.error(`Open ${origin} in your browser (${error.message}).`));
}
// The live ship page (its own port, which FoxVox reads too). The MFD charts watcher starts the same service.
startShipService({ dataDir, target: () => { const paths = gamePaths(install()); return { root: paths.root, attributes: path.join(path.dirname(paths.actionmaps), 'attributes.xml') }; } });
server.listen(port, '127.0.0.1', () => {
  console.log(`Star Citizen Control Assistant: ${origin}\nGame folder: ${install().name} (${install().root})\nExports: ${exportDir}\nKeep this window open. Ctrl+C stops the server. Game files are read-only.`);
  if (process.argv.includes('--open')) openBrowser();
});
