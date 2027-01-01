// What differs between Windows and Linux: the browser that draws pages and opens windows, the controller reader and
// whether the game runs. On Linux any Chromium-based browser does what Microsoft Edge does on Windows.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn, spawnSync } from 'node:child_process';

export const WIN = process.platform === 'win32';
const EDGE = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'];
const NAMES = ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable', 'brave-browser', 'brave', 'microsoft-edge', 'microsoft-edge-stable', 'vivaldi'];
const isFile = p => { try { return fs.statSync(p).isFile(); } catch { return false; } };
export const onPath = name => (process.env.PATH || '').split(path.delimiter).filter(Boolean).map(dir => path.join(dir, name)).find(p => {
  try { fs.accessSync(p, fs.constants.X_OK); return isFile(p); } catch { return false; }
});
// A snap browser (Ubuntu's chromium) cannot read /tmp or hidden folders: its files go to its own folder (browserDir).
function snapName(p) {
  const direct = /^\/snap\/bin\/([\w-]+)/.exec(p);
  if (direct) return direct[1];
  try { return fs.statSync(p).size > 65536 ? '' : /\/snap\/bin\/([\w-]+)/.exec(fs.readFileSync(p, 'latin1'))?.[1] || ''; } catch { return ''; }
}
function playwrightBrowser() {
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(os.homedir(), '.cache', 'ms-playwright');
  let dirs = []; try { dirs = fs.readdirSync(root); } catch { return undefined; }
  return dirs.filter(d => /^chromium-\d+$/.test(d)).sort((a, b) => +b.slice(9) - +a.slice(9)).map(d => path.join(root, d, 'chrome-linux64', 'chrome')).find(isFile);
}

let browser;
/** The browser's program, or null. SC_BROWSER (a path) overrides it. */
export function findBrowser() {
  if (browser !== undefined) return browser;
  if (process.env.SC_BROWSER && isFile(process.env.SC_BROWSER)) return browser = process.env.SC_BROWSER;
  if (WIN) return browser = EDGE.find(isFile) || null;
  const found = NAMES.map(onPath).filter(Boolean);
  return browser = found.find(p => !snapName(p)) || playwrightBrowser() || found[0] || null;
}
export const NO_BROWSER = WIN ? 'Microsoft Edge was not found; it is needed to draw the MFD pages.'
  : 'No Chromium-based browser was found; one is needed to draw the MFD pages. Install Chromium or Google Chrome, or set SC_BROWSER to the path of one.';

/** A folder the browser can use: `dir`, or one in the snap's own folder. */
export function browserDir(dir) {
  const snap = WIN ? '' : snapName(findBrowser() || '');
  return snap ? path.join(os.homedir(), 'snap', snap, 'common', 'sc-control-assistant', dir.replace(/[^\w-]+/g, '_').slice(-80)) : dir;
}

let extra;
/**
 * More arguments for the browser. Ubuntu 23.10 and newer stop a browser without an AppArmor profile from making its
 * sandbox, and it then does not start at all. Only when that is seen it runs without one; it opens only this app's own pages.
 */
export function browserArgs() {
  if (extra) return extra;
  const read = f => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };
  if (WIN || !findBrowser() || (read('/proc/sys/kernel/apparmor_restrict_unprivileged_userns') !== '1' && read('/proc/sys/kernel/unprivileged_userns_clone') !== '0')) return extra = [];
  const profile = browserDir(path.join(os.tmpdir(), `sc-browser-check-${process.pid}`));
  const run = spawnSync(findBrowser(), ['--headless=new', '--disable-gpu', '--no-first-run', `--user-data-dir=${profile}`, '--dump-dom', 'about:blank'], { encoding: 'utf8', timeout: 20000, killSignal: 'SIGKILL' });
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  return extra = /No usable sandbox/i.test(run.stderr || '') ? ['--no-sandbox'] : [];
}

/** Opens an address in the default browser. */
export function openUrl(url, onError = _error => {}) {
  const child = WIN ? spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { stdio: 'ignore' }) : spawn('xdg-open', [url], { stdio: 'ignore', detached: true });
  child.on('error', onError); child.unref();
}

/** An app window with its own browser profile; null when there is no browser for it. */
export function openAppWindow(url, profile, args = []) {
  if (!findBrowser()) return null;
  // Windows can only be placed through X11, so a Wayland desktop shows them through XWayland when it has that.
  const x11 = !WIN && process.env.WAYLAND_DISPLAY && process.env.DISPLAY ? ['--ozone-platform=x11'] : [];
  return spawn(findBrowser(), [`--app=${url}`, `--user-data-dir=${browserDir(profile)}`, '--no-first-run', '--no-default-browser-check', ...x11, ...browserArgs(), ...args],
    { stdio: 'ignore', windowsHide: false });
}

/** Starts the read-only controller reader: one JSON line per change, until its input is closed. */
export function spawnHidReader(appDir) {
  return WIN
    ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(appDir, 'tools', 'hid-reader.ps1')], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    : spawn('python3', ['-I', path.join(appDir, 'tools', 'linux', 'hid-reader.py')], { stdio: ['pipe', 'pipe', 'pipe'] });
}

/** Is StarCitizen.exe running (on Linux: under Wine)? */
export function gameRunning() {
  if (WIN) return new Promise(res => execFile('tasklist', ['/FI', 'IMAGENAME eq StarCitizen.exe', '/NH', '/FO', 'CSV'], { windowsHide: true }, (e, out) => res(!e && /StarCitizen\.exe/i.test(out))));
  let pids = []; try { pids = fs.readdirSync('/proc').filter(n => /^\d+$/.test(n)); } catch { /* no /proc */ }
  // comm holds the first 15 characters of the program's name.
  return Promise.resolve(pids.some(pid => { try { return /^StarCitizen\.ex/i.test(fs.readFileSync(`/proc/${pid}/comm`, 'utf8')); } catch { return false; } }));
}
