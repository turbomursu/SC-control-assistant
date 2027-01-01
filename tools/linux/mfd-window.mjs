// MFD Charts on Linux, where the Windows window (tools/mfd-charts/mfd-display.ps1) cannot run:
//   node tools/linux/mfd-window.mjs [--no-window] [--no-watcher] [--out <dir>] [--ship-test]
// Runs the same watcher (tools/mfd-charts/mfd-charts.mjs), which draws the pages and reads the MFD buttons, and serves
//   /        the window: what each MFD shows, its buttons and the options (the same files as on Windows)
//   /screen?mfd=L   one MFD's page, for a window on that MFD's screen (and R)
// on http://127.0.0.1:4180 (SC_MFD_PORT). It ends about 15 seconds after the last of its windows is closed.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openAppWindow, openUrl } from '../platform.mjs';
import { clampSpacing } from '../mfd-charts/model.mjs';
import { ACTIONS } from '../hauling/page.mjs';
import { SHIP_PAGES, isHauling, isPageAction, isShip } from '../ship/views.mjs';
import { validShieldOrder } from '../ship/mfd-live.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), APP = path.resolve(HERE, '..', '..');
const has = name => process.argv.includes('--' + name);
const OUT = path.resolve(has('out') ? process.argv[process.argv.indexOf('--out') + 1] : path.join(APP, 'data', 'mfd-charts'));
const PORT = Number(process.env.SC_MFD_PORT || 4180), ORIGIN = `http://127.0.0.1:${PORT}`;
const F = Object.fromEntries(['settings', 'status', 'view', 'assign'].map(n => [n, path.join(OUT, n + '.json')]));
export const DEVS = { L: 'mfd-l', R: 'mfd-r' };

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
const writeJson = (file, value) => { fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, 1)); fs.renameSync(file + '.tmp', file); };
const save = (name, value) => writeJson(F.settings, { ...readJson(F.settings, {}), [name]: value });
const stamp = f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };

/** The image an MFD shows now: a live ship page, a hauling page or its button chart. */
export function imageFor(role, page, exists = f => fs.existsSync(path.join(OUT, f))) {
  const side = role.toLowerCase();
  return isShip(page) && exists(`live-${side}.png`) ? `live-${side}.png` : isHauling(page) ? `hauling-${side}.png` : `mfd-${side}.png`;
}
/** The same button does one thing per MFD: it is taken from the action that had it. */
export function setButton(buttons, dev, action, token) {
  const mine = Object.fromEntries(Object.entries(buttons[dev] || {}).filter(([a, t]) => a !== action && t !== token));
  return { ...buttons, [dev]: token ? { ...mine, [action]: token } : mine };
}
const SUGGESTED = {
  'mfd-l': { 'Top 1': 'show:chart', 'Top 2': 'show:ship', 'Top 3': 'show:nav', 'Top 4': 'show:combat', 'Top 5': 'show:systems' },
  'mfd-r': { 'Top 1': 'toggle', 'Top 3': 'show:pilot', 'Top 4': 'show:mission', 'Top 5': 'show:server' },
};
/** Pages on the top row; buttons in use here or bound in the game are left alone. */
export function suggest(buttons, status) {
  let next = buttons, set = 0, skipped = 0;
  for (const [dev, want] of Object.entries(SUGGESTED)) for (const [spot, action] of Object.entries(want)) {
    if (next[dev]?.[action]) continue;
    const token = Object.entries(status.buttonSpots?.[dev] || {}).find(([, s]) => s === spot)?.[0];
    if (!token || status.boundButtons?.[dev]?.includes(token) || Object.values(next[dev] || {}).includes(token)) { skipped++; continue; }
    next = setButton(next, dev, action, token); set++;
  }
  return { buttons: next, set, skipped };
}

const pageOf = dev => readJson(F.view, {})[dev]?.page || 'chart';
function show(dev, page) {
  const views = readJson(F.view, {}), v = { page: 'chart', stop: 0, layer: 0, last: 'stops', ...views[dev] };
  const last = isHauling(v.page) ? v.page : v.last;
  if (page === 'hauling') { if (!isHauling(v.page)) v.page = isHauling(last) ? last : 'stops'; } else Object.assign(v, { page, last, aboard: null });
  writeJson(F.view, { ...views, [dev]: v });
}

// Waiting for an MFD button: the watcher writes the one pressed into assign.json.
let until = 0;
function assigned() {
  const a = readJson(F.assign, null);
  if (!a) return null;
  if (a.button) save('haulingButtons', setButton(readJson(F.settings, {}).haulingButtons || {}, a.dev, a.action, a.button));
  else if (Date.now() < until) return a;
  fs.rmSync(F.assign, { force: true });
  return null;
}

const windows = {}, running = w => w && w.exitCode === null && w.signalCode === null;
function openWindow(name) {
  if (has('no-window')) return;
  const at = readJson(F.settings, {}).linuxScreens?.[name], url = name === 'main' ? ORIGIN + '/' : `${ORIGIN}/screen?mfd=${name}${at ? '&placed' : ''}`;
  const args = name === 'main' ? ['--window-size=1100,860'] : at ? [`--window-position=${at.x},${at.y}`, '--start-fullscreen'] : ['--window-size=600,640'];
  const old = windows[name], opened = openAppWindow(url, path.join(OUT, 'window-' + name.toLowerCase()), args);
  if (!opened) return openUrl(url, () => console.log(`Open ${url} in your browser.`));
  opened.on('error', e => console.error('Window: ' + e.message));
  if (!running(old)) windows[name] = opened; // else the browser that is open shows one more window
}

const known = action => action in ACTIONS || isPageAction(action);
const check = (ok, text = 'Invalid request.') => { if (!ok) throw new Error(text); };
const pageChoice = page => page === '' || page === 'chart' || isShip(page);
const OPTIONS = {
  modePages: v => ['mfd-l', 'mfd-r', 'both', 'off'].includes(v),
  startPages: v => v && Object.keys(v).every(k => Object.values(DEVS).includes(k) && pageChoice(v[k])),
  shieldOrder: v => Array.isArray(v) && v.length === 4 && validShieldOrder(v) === v,
  osbSpacing: v => typeof v === 'number' && v === clampSpacing(v),
  followShip: v => typeof v === 'boolean',
};
const ACTS = {
  show(a) { check(Object.values(DEVS).includes(a.dev) && (a.page === 'hauling' || (a.page && pageChoice(a.page)))); show(a.dev, a.page); },
  assign(a) { check(Object.values(DEVS).includes(a.dev) && known(a.action)); until = Date.now() + 30000; writeJson(F.assign, { dev: a.dev, action: a.action }); },
  cancel() { fs.rmSync(F.assign, { force: true }); },
  clear(a) { check(Object.values(DEVS).includes(a.dev) && known(a.action)); save('haulingButtons', setButton(readJson(F.settings, {}).haulingButtons || {}, a.dev, a.action, null)); },
  suggest() {
    const status = readJson(F.status, null);
    check(status?.buttonSpots, 'Waiting for the first update. Try again in a moment.');
    const r = suggest(readJson(F.settings, {}).haulingButtons || {}, status);
    save('haulingButtons', r.buttons);
    return `${r.set} buttons set.` + (r.skipped ? ` ${r.skipped} left out: that button is in use or not marked in the viewer.` : '');
  },
  option(a) { check(Object.hasOwn(OPTIONS, a.name) && OPTIONS[a.name](a.value)); save(a.name, a.value); },
  scan() { fs.writeFileSync(path.join(OUT, 'scan.flag'), ''); return 'Reading the screen…'; },
  redraw() { fs.writeFileSync(path.join(OUT, 'refresh.flag'), ''); },
  open(a) {
    if (a.mfd === undefined) return void openWindow('main');
    check(Object.hasOwn(DEVS, a.mfd)); check(!running(windows[a.mfd]), `The MFD-${a.mfd} window is already open.`);
    openWindow(a.mfd);
  },
  // A screen window went full screen: it opens there from now on.
  placed(a) { check(Object.hasOwn(DEVS, a.mfd) && Number.isInteger(a.x) && Number.isInteger(a.y)); save('linuxScreens', { ...readJson(F.settings, {}).linuxScreens, [a.mfd]: { x: a.x, y: a.y } }); },
  forget(a) { check(Object.hasOwn(DEVS, a.mfd)); const { [a.mfd]: _old, ...rest } = readJson(F.settings, {}).linuxScreens || {}; save('linuxScreens', rest); },
};

let watcherError = '';
function state() {
  const waiting = assigned(), settings = readJson(F.settings, {}), status = readJson(F.status, null);
  return { waiting, watcherError, status, pages: Object.fromEntries(Object.values(DEVS).map(d => [d, pageOf(d)])), shipPages: SHIP_PAGES,
    settings: { haulingButtons: {}, modePages: 'mfd-l', startPages: {}, osbSpacing: null, followShip: true, linuxScreens: {}, ...settings, shieldOrder: validShieldOrder(settings.shieldOrder) } };
}

const clients = new Set();
let lastSeen = Date.now(), seen = false;
const send = (res, code, body, type) => { res.writeHead(code, { 'Content-Type': type + '; charset=utf-8' }); res.end(body); };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, ORIGIN), role = url.searchParams.get('mfd') === 'R' ? 'R' : 'L';
  res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY');
  // Only this computer, and never another web page in its browser.
  if (req.headers.host !== `127.0.0.1:${PORT}` || (req.headers.origin && req.headers.origin !== ORIGIN) || (req.headers['sec-fetch-site'] === 'cross-site' && req.headers['sec-fetch-mode'] !== 'navigate')) return send(res, 403, 'Forbidden', 'text/plain');
  try {
    if (req.method === 'POST' && url.pathname === '/act') {
      if (!/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 415, 'JSON only', 'text/plain');
      let body = '';
      for await (const chunk of req) { body += chunk; if (body.length > 1e4) return send(res, 413, 'Too large', 'text/plain'); }
      try { const a = JSON.parse(body); check(Object.hasOwn(ACTS, a?.type)); const note = ACTS[a.type](a); return send(res, 200, JSON.stringify({ ...state(), note }), 'application/json'); }
      catch (e) { return send(res, 400, JSON.stringify({ error: e.message }), 'application/json'); }
    }
    if (req.method !== 'GET') return send(res, 405, 'Method not allowed', 'text/plain');
    if (url.pathname === '/') return send(res, 200, fs.readFileSync(path.join(HERE, 'mfd-window.html'), 'utf8'), 'text/html');
    if (url.pathname === '/screen') return send(res, 200, fs.readFileSync(path.join(HERE, 'mfd-screen.html'), 'utf8'), 'text/html');
    if (url.pathname === '/health') return send(res, 200, JSON.stringify({ app: 'sc-mfd-charts' }), 'application/json');
    if (url.pathname === '/state') return send(res, 200, JSON.stringify(state()), 'application/json');
    if (url.pathname === '/image') {
      const file = path.join(OUT, imageFor(role, pageOf(DEVS[role])));
      if (!fs.existsSync(file)) return send(res, 404, 'No image yet', 'text/plain');
      res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(fs.readFileSync(file));
    }
    if (url.pathname === '/events') { // tells a window when an MFD's image changed
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' }); res.write('retry: 1000\n\n');
      const client = { res, sent: {} }; clients.add(client); seen = true; tell(client);
      req.on('close', () => { clients.delete(client); lastSeen = Date.now(); });
      return;
    }
    send(res, 404, 'Not found', 'text/plain');
  } catch (e) { console.error(e.message); if (!res.headersSent) send(res, 500, 'Something went wrong', 'text/plain'); else res.end(); }
});
function tell(client) {
  for (const role of Object.keys(DEVS)) {
    const file = imageFor(role, pageOf(DEVS[role])), now = file + '|' + stamp(path.join(OUT, file));
    if (client.sent[role] !== now) { client.sent[role] = now; client.res.write(`data: ${JSON.stringify({ mfd: role, stamp: now })}\n\n`); }
  }
}

function startWatcher() {
  const child = spawn(process.execPath, [path.join(APP, 'tools', 'mfd-charts', 'mfd-charts.mjs'), '--watch', '--parent-pid', String(process.pid), ...(has('ship-test') ? ['--ship-test'] : [])], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = fs.createWriteStream(path.join(OUT, 'watcher.log'));
  let last = '';
  child.stdout.pipe(log, { end: false });
  child.stderr.on('data', d => { log.write(d); last = String(d).trim().split('\n').pop() || last; });
  child.on('exit', code => { log.end(); if (!ending) { watcherError = `The chart drawing stopped (${last || code}); starting it again.`; setTimeout(() => { if (!ending) { watcherError = ''; watcher = startWatcher(); } }, 5000); } });
  return child;
}
let watcher = null, ending = false;
function end() {
  if (ending) return;
  ending = true;
  for (const w of Object.values(windows)) w?.kill();
  // The watcher also ends by itself when this program is gone, and closes its browser.
  process.exit(0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.mkdirSync(OUT, { recursive: true });
  server.on('error', async e => {
    if (/** @type {any} */ (e).code === 'EADDRINUSE') {
      const mine = await fetch(ORIGIN + '/health').then(r => r.json(), () => null);
      if (mine?.app === 'sc-mfd-charts') { await fetch(ORIGIN + '/act', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"type":"open"}' }); console.log('MFD Charts is already running; opened its window.'); process.exit(0); }
    }
    console.error(`Cannot start MFD Charts: ${e.message}. Set SC_MFD_PORT to use another port.`); process.exit(1);
  });
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`MFD Charts: ${ORIGIN}`);
    fs.rmSync(F.assign, { force: true });
    if (!has('no-watcher')) watcher = startWatcher();
    openWindow('main');
    for (const role of Object.keys(readJson(F.settings, {}).linuxScreens || {})) if (Object.hasOwn(DEVS, role)) openWindow(role);
    setInterval(() => {
      for (const c of clients) tell(c);
      if (!has('no-window') && seen && !clients.size && Date.now() - lastSeen > 15000) { console.log('All windows are closed.'); end(); }
    }, 200);
  });
  process.on('SIGINT', end); process.on('SIGTERM', end); process.on('SIGHUP', end);
}
