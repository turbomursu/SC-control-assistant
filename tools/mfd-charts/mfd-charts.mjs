// Builds the MFD screen chart PNGs from the running game's configuration and keeps them current.
//   node tools/mfd-charts/mfd-charts.mjs --once     render once and exit
//   node tools/mfd-charts/mfd-charts.mjs --watch    poll the profile, Game.log and saved markers; re-render on change
// Options: --out <dir> (default data/mfd-charts)  --size <px> (default 768)  --interval <s> (default 3)
//          --sc-root <game folder> [--sc-profile <name>]  --parent-pid <pid> (exit when that process ends)
// Without --sc-root the active game folder from the app's Game folders page (data/game-settings.json) is used and followed.
// Also renders icp.png, joystick.png and throttle.png for the MFD charts window.
// Also renders hauling-l.png and hauling-r.png, the hauling planner (tools/hauling), and in --watch mode reads the MFD
// buttons assigned to it (read-only HID reader). --no-hauling turns the planner, the buttons and the ship pages off.
// The ship pages (tools/ship) are drawn live to live-l.png and live-r.png in --watch mode; --ship-test shows made-up data.
// Reads only: actionmaps.xml, Game.log (and its logbackups), data/viewer-preferences.json. Never writes to the game folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MFDS, PICTURE_CHARTS, ICP, parseSlots, parseProfileSlots, mergeSlots, parseBindings, parseMarkers, slotFor, buildPage, clampSpacing, DEFAULT_SPACING, deviceBindings, ICP_CONTROLS,
  buildIcpPage, deviceMarkers, markerCrops, buildDevicePage, layoutButtons } from './model.mjs';
import { initialAnchors } from '../../public/devices.js';
import { loadGameSettings, activeInstall, gamePaths } from '../game-paths.mjs';
import { createHauling } from '../hauling/hauling.mjs';
import { shipLabels, createShipPages } from '../ship/mfd-live.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def; };
const OUT = path.resolve(APP, arg('out', path.join('data', 'mfd-charts')));
const SIZE = +arg('size', 768);
const INTERVAL = +arg('interval', 3) * 1000;
const SC_ROOT = arg('sc-root', '');
const PARENT = +arg('parent-pid', 0);
// The game folder to read, re-resolved on every update so switching folders in the app moves the charts with it.
function gameTarget() {
  const install = SC_ROOT ? { name: path.basename(SC_ROOT), root: SC_ROOT, profile: arg('sc-profile', 'default') } : activeInstall(loadGameSettings(path.join(APP, 'data')).settings);
  const paths = gamePaths(install);
  return { name: install.name, profile: paths.actionmaps, gameLog: paths.gameLog };
}
const PREFS = path.join(APP, 'data', 'viewer-preferences.json');
const REFRESH = path.join(OUT, 'refresh.flag');
const SETTINGS = path.join(OUT, 'settings.json'); // { "osbSpacing": 0.15 } written by the MFD charts window
// App buttons that act while the button chart is shown (Show / hide hauling, Scan, ship pages), as chart labels.
const haulingChartLabels = dev => {
  if (process.argv.includes('--no-hauling')) return {};
  let assigned = {};
  try { assigned = JSON.parse(fs.readFileSync(SETTINGS, 'utf8')).haulingButtons?.[dev] || {}; } catch { /* no settings yet */ }
  return shipLabels(assigned);
};
const readSpacing = () => { try { return clampSpacing(JSON.parse(fs.readFileSync(SETTINGS, 'utf8')).osbSpacing); } catch { return DEFAULT_SPACING; } };
const ICP_IMAGE_SRC = ICP && 'data:image/png;base64,' + fs.readFileSync(path.join(APP, ICP.image)).toString('base64');
const ICP_W = 1400, ICP_H = 960;
// Joystick and throttle charts use the app's device pictures and the user's press-to-show markers (data/viewer-preferences.json).
const imageSize = b => { if (b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  for (let i = 2; i < b.length - 9;) { const m = b[i + 1], len = b.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
    i += 2 + len; }
  throw new Error('Unknown image size'); };
const CHARTS = PICTURE_CHARTS.map(c => ({ ...c, views: c.images.map(f => {
  const b = fs.readFileSync(path.join(APP, 'public', 'assets', f));
  return { src: `data:image/${f.endsWith('.png') ? 'png' : 'jpeg'};base64,${b.toString('base64')}`, ...imageSize(b) };
}) }));
const EDGE = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe']
  .find(p => fs.existsSync(p));

const stamp = p => { try { const s = fs.statSync(p); return `${s.mtimeMs}:${s.size}`; } catch { return 'missing'; } };
const gameRunning = () => new Promise(res => execFile('tasklist', ['/FI', 'IMAGENAME eq StarCitizen.exe', '/NH', '/FO', 'CSV'], { windowsHide: true },
  (e, out) => res(!e && /StarCitizen\.exe/i.test(out))));

// Edge can hand the work to another process and return before the screenshot exists (for example while an Edge update
// is pending), so wait until the file is there and its size has settled.
const settled = (file, prev) => { try { const n = fs.statSync(file).size; return n > 0 && n === prev ? true : n; } catch { return 0; } };
function waitForFileSync(file, ms = 30000) {
  const nap = new Int32Array(new SharedArrayBuffer(4));
  for (let t = 0, prev = -1; t < ms; t += 100) { const r = settled(file, prev); if (r === true) return; prev = r; Atomics.wait(nap, 0, 0, 100); }
}
async function waitForFile(file, ms = 30000) {
  for (let t = 0, prev = -1; t < ms; t += 100) { const r = settled(file, prev); if (r === true) return; prev = r; await new Promise(res => setTimeout(res, 100)); }
}
function render(html, png, w = SIZE, h = SIZE) {
  if (!EDGE) throw new Error('Microsoft Edge was not found; it is needed to render the PNG images.');
  const htmlFile = png.replace(/\.png$/, '.html'), tmp = png + '.tmp.png';
  fs.writeFileSync(htmlFile, html);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mfd-charts-edge-'));
  try {
    execFileSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--no-first-run',
      `--user-data-dir=${profile}`, `--window-size=${w},${h}`, `--screenshot=${tmp}`, pathToFileURL(htmlFile).href],
    { stdio: 'ignore', timeout: 60000, windowsHide: true });
    waitForFileSync(tmp);
  } finally { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  const b = fs.readFileSync(tmp);
  if (b.readUInt32BE(16) !== w || b.readUInt32BE(20) !== h) throw new Error(`Rendered ${b.readUInt32BE(16)}x${b.readUInt32BE(20)}, expected ${w}x${h}`);
  fs.renameSync(tmp, png); // atomic replace, so the display never reads a half-written image
}
// The same without blocking, so MFD button presses are handled while a page renders.
async function renderAsync(html, png, w = SIZE, h = SIZE) {
  if (!EDGE) throw new Error('Microsoft Edge was not found; it is needed to render the PNG images.');
  const htmlFile = png.replace(/\.png$/, '.html'), tmp = png + '.tmp.png';
  fs.writeFileSync(htmlFile, html);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mfd-charts-edge-'));
  try {
    await new Promise((res, rej) => execFile(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--no-first-run',
      `--user-data-dir=${profile}`, `--window-size=${w},${h}`, `--screenshot=${tmp}`, pathToFileURL(htmlFile).href],
    { timeout: 60000, windowsHide: true }, e => (e && !fs.existsSync(tmp) ? rej(e) : res())));
    await waitForFile(tmp);
  } finally { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  const b = fs.readFileSync(tmp);
  if (b.readUInt32BE(16) !== w || b.readUInt32BE(20) !== h) throw new Error(`Rendered ${b.readUInt32BE(16)}x${b.readUInt32BE(20)}, expected ${w}x${h}`);
  fs.renameSync(tmp, png);
}
const HAULING_DATA = path.join(APP, 'data', 'hauling');
const haulingStamps = () => ['overrides.json', 'ship-settings.json', 'scans.json'].map(f => stamp(path.join(HAULING_DATA, f))).concat(stamp(path.join(OUT, 'view.json')), stamp(path.join(OUT, 'scan.flag'))).join('|');
let hauling = null, ship = null;

let lastSig = null, lastSlots = null;
const lastHtml = {};
async function update(force = false) {
  const running = await gameRunning();
  const { name: GAME, profile: PROFILE, gameLog: GAME_LOG } = gameTarget();
  const sig = [PROFILE, stamp(PROFILE), stamp(GAME_LOG), stamp(PREFS), stamp(SETTINGS), running, SIZE, haulingStamps()].join('|');
  if (!force && sig === lastSig) return null;
  lastSig = sig;
  const status = { updated: new Date().toISOString(), gameRunning: running, game: GAME, profile: PROFILE, gameLog: GAME_LOG, mfds: {}, messages: [] };
  if (!fs.existsSync(PROFILE)) status.messages.push('Active profile not found: ' + PROFILE);
  if (!fs.existsSync(GAME_LOG)) status.messages.push('Game.log not found: ' + GAME_LOG);
  const profileText = fs.existsSync(PROFILE) ? fs.readFileSync(PROFILE, 'utf8') : '';
  const bound = profileText ? parseBindings(profileText) : {};
  const logText = fs.existsSync(GAME_LOG) ? fs.readFileSync(GAME_LOG, 'utf8') : '';
  const log = logText ? parseSlots(logText) : { slots: {} };
  // Which device is which jsN: the profile's device list first, Game.log for devices the profile does not list.
  const profileSlots = parseProfileSlots(profileText);
  let slots = mergeSlots(profileSlots, log.slots);
  status.slotSource = Object.keys(profileSlots).length ? (Object.keys(slots).length > Object.keys(profileSlots).length ? 'profile + game log' : 'profile') : 'game log';
  if (!Object.keys(slots).length && lastSlots) { // a freshly started game has not enumerated its controllers yet
    slots = lastSlots; status.messages.push('No controller list in the profile or Game.log yet; keeping the previous slots.');
  } else lastSlots = slots;
  const prefs = fs.existsSync(PREFS) ? JSON.parse(fs.readFileSync(PREFS, 'utf8')) : {};
  const markers = parseMarkers(prefs, initialAnchors());
  const spacing = readSpacing();
  Object.assign(status, { logStart: log.logStart || null, resortedAt: log.resortedAt || null, slots, osbSpacing: spacing });
  const countBindings = slot => Object.keys(bound).filter(k => k.startsWith(slot + '_')).reduce((s, k) => s + bound[k].length, 0);
  // Every controller the game reports, plus jsN slots the profile binds that the game did not report (device: null).
  const isJs = s => /^js\d+$/.test(s);
  const allSlots = new Set([...Object.keys(slots).filter(isJs), ...Object.keys(bound).map(k => k.split('_')[0]).filter(isJs)]);
  status.controllers = [...allSlots].sort((a, b) => +a.slice(2) - +b.slice(2))
    .map(slot => ({ slot, device: slots[slot] || null, bindings: countBindings(slot) }));
  for (const m of MFDS) {
    const slot = slotFor(slots, m.match);
    const note = running ? 'live game' : 'last game session';
    const html = buildPage({ title: m.title, slot, bound, markers: markers[m.dev], size: SIZE, note, spacing, extra: haulingChartLabels(m.dev) });
    const png = path.join(OUT, m.file + '.png');
    const changed = force || html !== lastHtml[m.dev] || !fs.existsSync(png);
    if (changed) render(html, png);
    lastHtml[m.dev] = html;
    const n = slot ? countBindings(slot) : 0;
    status.mfds[m.dev] = { slot, device: slot ? slots[slot] : null, bindings: n, image: png, rendered: changed };
  }
  if (ICP) {
    const icp = slotFor(slots, ICP.match);
    const icpHtml = buildIcpPage({ slot: icp, device: icp ? slots[icp] : null, bound, image: ICP_IMAGE_SRC, note: running ? 'live game' : 'last game session', width: ICP_W, height: ICP_H });
    const icpPng = path.join(OUT, ICP.file + '.png'), icpChanged = force || icpHtml !== lastHtml.icp || !fs.existsSync(icpPng);
    if (icpChanged) render(icpHtml, icpPng, ICP_W, ICP_H);
    lastHtml.icp = icpHtml;
    status.icp = { slot: icp, device: icp ? slots[icp] : null, image: icpPng, rendered: icpChanged, bindings: deviceBindings(icp, bound, ICP_CONTROLS) };
  }
  const anchors = initialAnchors();
  for (const c of CHARTS) {
    const slot = slotFor(slots, c.match), marks = deviceMarkers(prefs, anchors, c.dev), crops = markerCrops(marks, c.views.length);
    const html = buildDevicePage({ heading: c.heading, slot, device: slot ? slots[slot] : null, bound, anchors: marks, width: ICP_W, height: ICP_H,
      views: c.views.map((v, i) => ({ ...v, crop: crops[i] })), note: running ? 'live game' : 'last game session' });
    const png = path.join(OUT, c.key + '.png'), changed = force || html !== lastHtml[c.key] || !fs.existsSync(png);
    if (changed) render(html, png, ICP_W, ICP_H);
    lastHtml[c.key] = html;
    const names = Object.fromEntries(Object.entries(marks).map(([t, m]) => [t, m.name || '(marked, unnamed)']));
    status[c.key] = { slot, device: slot ? slots[slot] : null, image: png, rendered: changed, bindings: deviceBindings(slot, bound, names) };
  }
  if (hauling) {
    try { status.hauling = await hauling.update({ gameLog: GAME_LOG, logText, markers, spacing, size: SIZE }, force); }
    catch (e) { status.hauling = { error: e.message }; status.messages.push('Hauling planner: ' + e.message); }
  }
  if (ship) { ship.sync({ markers, spacing }); status.ship = ship.status(); }
  status.boundButtons = Object.fromEntries(MFDS.map(m => {
    const slot = status.mfds[m.dev]?.slot;
    return [m.dev, slot ? [...new Set(Object.keys(bound).filter(k => k.startsWith(slot + '_button')).map(k => k.slice(slot.length + 1)))] : []];
  }));
  // Which bezel spot each MFD button is (from the viewer's markers), for the window's button assignment.
  status.buttonSpots = Object.fromEntries(MFDS.map(m => [m.dev, Object.fromEntries(Object.entries(layoutButtons('js0', {}, markers[m.dev], spacing).bySpot).map(([spot, t]) => [t, spot]))]));
  fs.writeFileSync(path.join(OUT, 'status.json'), JSON.stringify(status, null, 2));
  return status;
}

fs.mkdirSync(OUT, { recursive: true });
if (!process.argv.includes('--no-hauling')) hauling = createHauling({ app: APP, out: OUT, render: renderAsync, buttons: process.argv.includes('--watch'), onView: () => ship?.sync(),
  log: text => console.log(new Date().toLocaleTimeString(), text) });
const readSettings = () => { try { return JSON.parse(fs.readFileSync(SETTINGS, 'utf8')); } catch { return {}; } };
if (hauling && process.argv.includes('--watch')) ship = createShipPages({ out: OUT, dataDir: path.join(APP, 'data'), edge: EDGE, views: hauling.views, settings: readSettings, size: SIZE,
  target: () => { const { profile, gameLog } = gameTarget(); return { root: path.dirname(gameLog), attributes: path.join(path.dirname(profile), 'attributes.xml') }; },
  onFlying: vehicle => { if (!process.argv.includes('--ship-test')) hauling.flying(vehicle); }, // never the made-up ship
  query: process.argv.includes('--ship-test') ? '?test' : '', log: text => console.log(new Date().toLocaleTimeString(), text) });
const summary = s => s && `${s.gameRunning ? 'game running' : 'game not running'}; ` +
  Object.entries(s.mfds).map(([d, v]) => `${d}=${v.slot || 'not reported'} (${v.bindings} bindings${v.rendered ? ', rendered' : ''})`).join(', ') +
  (s.hauling && !s.hauling.error ? `; hauling ${s.hauling.contracts} contracts, ${s.hauling.stops} stops${Object.values(s.hauling.rendered).some(Boolean) ? ', rendered' : ''}` : '') +
  (s.messages.length ? ' | ' + s.messages.join(' | ') : '');
for (const html of fs.readdirSync(OUT).filter(f => f.endsWith('.html') && !f.startsWith('hauling-'))) lastHtml[MFDS.find(m => m.file + '.html' === html)?.dev || html.slice(0, -5)] = fs.readFileSync(path.join(OUT, html), 'utf8');

if (!process.argv.includes('--watch')) {
  console.log(summary(await update(true)));
  hauling?.stop();
} else {
  const first = gameTarget();
  console.log(`Watching ${first.name}: ${first.profile} and ${first.gameLog}${SC_ROOT ? '' : ' (follows the active game folder)'}; images in ${OUT}`);
  let lastSummary = '';
  for (;;) {
    if (PARENT) { try { process.kill(PARENT, 0); } catch { await ship?.stop(); process.exit(0); } }
    let force = false;
    if (fs.existsSync(REFRESH)) { fs.rmSync(REFRESH, { force: true }); force = true; }
    try {
      const s = await update(force), text = s && summary(s);
      if (text && (text !== lastSummary || text.includes('rendered'))) console.log(new Date().toLocaleTimeString(), text);
      if (text) lastSummary = text;
    }
    catch (e) {
      lastSig = null;
      console.error(new Date().toLocaleTimeString(), e.message);
      try { fs.writeFileSync(path.join(OUT, 'status.json'), JSON.stringify({ updated: new Date().toISOString(), error: e.message, mfds: {}, messages: [e.message] }, null, 2)); } catch {}
    }
    // Wait for the next poll, but react at once to a spacing change, hauling edits or a refresh request.
    const quick = () => stamp(SETTINGS) + fs.existsSync(REFRESH) + haulingStamps(), q0 = quick();
    for (let t = 0; t < INTERVAL && quick() === q0; t += 250) await new Promise(r => setTimeout(r, 250));
  }
}
