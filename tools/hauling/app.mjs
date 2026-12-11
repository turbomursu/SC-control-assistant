// The hauling planner on its own, in one desktop window (no MFDs needed): Hauling Planner.cmd.
//   node tools/hauling/app.mjs [--home <dir>] [--no-window] [--port <n>]
// --home: the data folder (default: the app's data folder, shared with the MFD charts window and the editor). The
// installed planner uses its own (%LOCALAPPDATA%\SC Hauling Planner). Game folders are in <home>/game-settings.json,
// the planner's files in <home>/hauling.
// For tests: --data <dir> (instead of <home>/hauling) and --game-log <file> (instead of the active game folder's).
// Keeps the plan current from the active game folder's Game.log like the MFD charts watcher, and serves the window
// (tools/hauling/app.html) on 127.0.0.1 only. The window is a Microsoft Edge app window with its own profile in
// data/hauling/window; the program ends when the window is closed. Reads and writes the same files as the MFD charts
// window (data/hauling/overrides.json, ship-settings.json, scans.json), so both can run at once. Never writes to the game.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createHauling } from './hauling.mjs';
import { buildHaulingPage } from './page.mjs';
import { applyFix, shipSettings, saveShipSettings } from './fixes.mjs';
import { loadGameSettings, activeInstall, gamePaths, defaultSettings, detectInstalls, looksLikeGame, validGameSettings, samePath, slug, settingsFile } from '../game-paths.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def; };
const HOME = path.resolve(arg('home', path.join(APP, 'data')));
const DATA = path.resolve(arg('data', path.join(HOME, 'hauling')));
const GAME_LOG = arg('game-log', '');
const OUT = path.join(DATA, 'desktop'); // this window's own scan flag and view; the MFDs' files stay theirs
const F = { overrides: path.join(DATA, 'overrides.json'), ships: path.join(DATA, 'ship-settings.json'), lock: path.join(OUT, 'app.json'), log: path.join(OUT, 'app.log') };
const NO_WINDOW = process.argv.includes('--no-window');
const VERSION = (() => { try { return JSON.parse(fs.readFileSync(path.join(APP, 'version.json'), 'utf8')).version; } catch { return 'dev'; } })(); // version.json: in releases
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, 1)); fs.renameSync(file + '.tmp', file); };
fs.mkdirSync(OUT, { recursive: true });
const log = text => { const line = `${new Date().toLocaleTimeString()} ${text}`; console.log(line); try { fs.appendFileSync(F.log, line + '\n'); } catch { } };
try { if (fs.statSync(F.log).size > 1 << 20) fs.rmSync(F.log); } catch { }

const EDGE = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
function openWindow(url) {
  if (NO_WINDOW) return null;
  if (!EDGE) { spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); return null; }
  return spawn(EDGE, [`--app=${url}`, `--user-data-dir=${path.join(DATA, 'window')}`, '--no-first-run', '--no-default-browser-check', '--window-size=1500,920'],
    { stdio: 'ignore', windowsHide: false });
}

// One planner at a time: a second start opens another window on the running one.
const running = readJson(F.lock, null);
if (running && !NO_WINDOW) {
  let alive = false;
  try { process.kill(running.pid, 0); alive = true; } catch { }
  if (alive) {
    const ok = await fetch(`http://127.0.0.1:${running.port}/ping`, { headers: { 'x-token': running.token } }).then(r => r.ok, () => false);
    if (ok) { openWindow(`http://127.0.0.1:${running.port}/?t=${running.token}`)?.unref(); process.exit(0); }
  }
}

// The game folder: the active one of <home>/game-settings.json, or the detected LIVE folder.
const gameSettings = () => { try { return loadGameSettings(HOME).settings; } catch (e) { log(e.message); return defaultSettings(); } };
const gameLog = () => GAME_LOG ? path.resolve(GAME_LOG) : gamePaths(activeInstall(gameSettings())).gameLog;
function gameState() {
  const settings = gameSettings(), active = activeInstall(settings);
  const folders = [...settings.installs, ...detectInstalls().filter(d => !settings.installs.some(i => samePath(i.root, d.root)))]
    .map(i => ({ name: i.name, root: i.root, active: !GAME_LOG && samePath(i.root, active.root), found: looksLikeGame(i.root) }));
  const log_ = gameLog();
  return { gameLog: log_, logFound: fs.existsSync(log_), name: GAME_LOG ? path.basename(path.dirname(log_)) : active.name, folders };
}
// Makes a folder the active game folder (adding it to the list when new); keeps the others for the editor.
function chooseGameFolder(root) {
  root = String(root || '').trim().replace(/^"|"$/g, '');
  if (!root || !path.isAbsolute(root)) throw new Error('Give the full path of the game folder, such as C:\\Program Files\\Roberts Space Industries\\StarCitizen\\LIVE.');
  if (!looksLikeGame(root)) throw new Error(`No Star Citizen game files in ${root}. Choose the channel folder (LIVE, PTU…) that holds Game.log.`);
  let saved = null;
  try { saved = loadGameSettings(HOME); } catch { }
  const settings = saved?.saved ? saved.settings : { version: 1, active: '', installs: [] };
  let hit = settings.installs.find(i => samePath(i.root, root));
  if (!hit) {
    let id = slug(path.basename(root)), n = 2;
    while (settings.installs.some(i => i.id === id)) id = `${slug(path.basename(root)).slice(0, 36)}-${n++}`;
    let name = path.basename(root) || root; const base = name;
    for (n = 2; settings.installs.some(i => i.name.toLowerCase() === name.toLowerCase()); n++) name = `${base} (${n})`;
    hit = { id, name, root: path.normalize(root), profile: 'default' };
    settings.installs = [...settings.installs, hit].slice(-20);
  }
  writeJson(settingsFile(HOME), validGameSettings({ ...settings, active: hit.id }));
}
const hauling = createHauling({ app: APP, data: DATA, out: OUT, render: async () => {}, buttons: false, devs: {}, log });
const ctx = () => ({ gameLog: gameLog(), markers: {}, spacing: 0, size: 768 });
let rev = 0, lastKey = '';
async function refresh(force = false) {
  await hauling.update(ctx(), force);
  const p = hauling.plan, key = `${p?.updated}|${hauling.message?.at}|${hauling.scanning}`;
  if (key !== lastKey) { lastKey = key; rev++; }
}

function state() {
  const plan = hauling.plan, wiki = hauling.wiki, o = readJson(F.overrides, {});
  const ships = (wiki?.ships || []).map(s => ({ slug: s.slug, name: s.name, capacity: s.capacity, grids: s.grids }));
  return {
    rev, version: VERSION, plan, ship: o.ship || null, game: gameState(), message: hauling.message, scanning: hauling.scanning, scanAt,
    shipSettings: o.ship ? shipSettings(readJson(F.ships, {}), o, o.ship) : null, ships,
    hidden: (o.hidden || []).length,
  };
}
function names() {
  const wiki = hauling.wiki;
  return { places: [...new Set((wiki?.places || []).filter(p => p.type !== 'Star').map(p => p.name))].sort(), cargo: wiki?.commodities || [] };
}

let scanAt = null, scanTimer = null;
function startScan(delay) {
  clearTimeout(scanTimer);
  scanAt = Date.now() + delay * 1000; rev++;
  scanTimer = setTimeout(async () => {
    scanAt = null;
    try { await hauling.scan(null); } catch (e) { log('Scan: ' + e.message); }
    await refresh(true).catch(e => log(e.message));
  }, delay * 1000);
}

async function act(a) {
  if (a.type === 'scan') { startScan(Math.max(0, Math.min(30, +a.delay || 0))); return; }
  if (a.type === 'scanCancel') { clearTimeout(scanTimer); scanAt = null; rev++; return; }
  if (a.type === 'gameFolder') { if (GAME_LOG) throw new Error('Started with --game-log; the game folder is fixed.'); chooseGameFolder(a.root); rev++; await refresh(true); return; }
  if (a.type === 'shipSettings') {
    const o = readJson(F.overrides, {});
    if (!o.ship) throw new Error('Choose your ship first.');
    const r = saveShipSettings(readJson(F.ships, {}), o, o.ship, a.access, a.offGrid);
    writeJson(F.ships, r.ships); writeJson(F.overrides, r.overrides);
  } else writeJson(F.overrides, applyFix(readJson(F.overrides, {}), a, hauling.plan));
  await refresh(true);
}

const TOKEN = randomBytes(16).toString('hex');
let port = +arg('port', 0), lastSeen = Date.now(), byeAt = 0;
const send = (res, code, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    // Only this window: the local address, and the launch token on every request but the page itself.
    if (req.headers.host !== `127.0.0.1:${port}`) return send(res, 403, { error: 'Forbidden' });
    if (url.pathname === '/' && req.method === 'GET') {
      if (url.searchParams.get('t') !== TOKEN) return send(res, 403, 'Open SC Hauling Planner from its shortcut (or Hauling Planner.cmd).', 'text/plain; charset=utf-8');
      return send(res, 200, fs.readFileSync(path.join(APP, 'tools', 'hauling', 'app.html'), 'utf8'), 'text/html; charset=utf-8');
    }
    // The window closing (or reloading): sent as a beacon, which carries no headers, so the token is in the query.
    if (url.pathname === '/bye' && req.method === 'POST' && url.searchParams.get('t') === TOKEN) { byeAt = Date.now(); return send(res, 204, ''); }
    if (req.headers['x-token'] !== TOKEN) return send(res, 403, { error: 'Forbidden' });
    lastSeen = Date.now();
    if (url.pathname === '/ping') return send(res, 200, { ok: true });
    if (url.pathname === '/api/state' && req.method === 'GET') {
      if (url.searchParams.has('rev') && +url.searchParams.get('rev') === rev) return send(res, 200, { rev, same: true });
      return send(res, 200, state());
    }
    if (url.pathname === '/api/names' && req.method === 'GET') return send(res, 200, names());
    if (url.pathname === '/api/page' && req.method === 'GET') {
      if (!hauling.plan) return send(res, 200, '<!doctype html><body style="background:#000"></body>', 'text/html; charset=utf-8');
      const q = k => Math.max(0, Math.floor(+url.searchParams.get(k) || 0));
      const size = Math.max(320, Math.min(2400, q('w'))), height = Math.max(240, Math.min(2400, q('h')));
      const html = buildHaulingPage({ plan: { ...hauling.plan, errors: hauling.wiki?.errors || [] }, view: { page: url.searchParams.get('page') === 'cargo' ? 'cargo' : 'stops', stop: q('stop'), layer: q('layer') },
        size, height, frame: false, title: url.searchParams.get('page') === 'cargo' ? 'CARGO' : 'ROUTE', note: hauling.message && Date.now() - Date.parse(hauling.message.at) < 20000 ? hauling.message.text : '' });
      return send(res, 200, html, 'text/html; charset=utf-8');
    }
    if (url.pathname === '/api/act' && req.method === 'POST') {
      if (!/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 415, { error: 'JSON only' });
      let body = '';
      for await (const chunk of req) { body += chunk; if (body.length > 1e5) return send(res, 413, { error: 'Too large' }); }
      try { await act(JSON.parse(body)); } catch (e) { return send(res, 400, { error: e.message }); }
      return send(res, 200, state());
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) { log(e.stack || e.message); send(res, 500, { error: e.message }); }
});
await new Promise(res => server.listen(port, '127.0.0.1', () => res(undefined)));
port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
writeJson(F.lock, { pid: process.pid, port, token: TOKEN, started: new Date().toISOString() });
const quit = () => { try { if (readJson(F.lock, {}).pid === process.pid) fs.rmSync(F.lock, { force: true }); } catch { } process.exit(0); };
process.on('SIGINT', quit); process.on('SIGTERM', quit);

const url = `http://127.0.0.1:${port}/?t=${TOKEN}`;
log(`Hauling planner: ${url}${NO_WINDOW ? '' : ' (opening the window)'}; Game.log ${gameLog()}`);
const edge = openWindow(url), opened = Date.now();
// 'closed' when the window is closed; 'handed' when Edge passed the window to an Edge already running on this profile
// and returned at once. Then (and with no Edge at all) the window's polls are the only sign of life.
let edgeExit = null;
edge?.on('exit', () => { edgeExit = Date.now() - opened < 5000 ? 'handed' : 'closed'; });
edge?.on('error', e => { edgeExit = 'handed'; log('Edge: ' + e.message); });

// Keep the plan current; end when the window has gone (Edge closed and no requests for a while).
await refresh(true).catch(e => log(e.message));
for (;;) {
  await new Promise(r => setTimeout(r, 1500));
  await refresh().catch(e => log(e.message));
  if (NO_WINDOW) continue;
  if (edgeExit === 'closed') { log('Window closed.'); quit(); }
  // The page said goodbye and no page has asked for anything since (a reload asks again at once).
  if (byeAt && lastSeen < byeAt && Date.now() - byeAt > 4000) { log('Window closed.'); quit(); }
  // A minimised window may poll only about once a minute.
  if ((!edge || edgeExit === 'handed') && Date.now() - lastSeen > 180000) { log('No window for 3 minutes.'); quit(); }
}
