// Watches the MFDs' buttons for the hauling planner through the app's read-only HID reader (tools/hid-reader.ps1).
// Only button presses of the two MFDs (matched by USB VID:PID from public/devices/mfd-*.json) are reported.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

// HID button usage N is the game's buttonN.
export function makeHidParser(usbByDev, onPress, onDevices = (_list) => {}) {
  const devOf = new Map(), down = new Map();
  let listedAt = 0;
  return (line, now = Date.now()) => {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (m.t === 'devices' && Array.isArray(m.list)) {
      devOf.clear(); down.clear(); listedAt = now;
      for (const d of m.list) {
        const usb = `${d.vid}:${d.pid}`.toLowerCase();
        const dev = Object.keys(usbByDev).find(k => usbByDev[k] === usb);
        if (dev) devOf.set(d.i, dev);
      }
      onDevices([...new Set(devOf.values())]);
    } else if (m.t === 's' && devOf.has(m.i)) {
      const pressed = new Set(m.b || []), before = down.get(m.i);
      down.set(m.i, pressed);
      // Interfaces report their state when opened; a quiet one first reports on its first press (like the viewer).
      if (!before && now - listedAt < 1500) return;
      for (const b of pressed) if (!before?.has(b)) onPress(devOf.get(m.i), 'button' + b);
    }
  };
}

export function startButtons(appDir, onPress, { onDevices = (_list) => {}, onError = (_message) => {} } = {}) {
  if (process.platform !== 'win32') { onError('MFD buttons need Windows.'); return { stop() {} }; }
  const usbByDev = {};
  for (const dev of ['mfd-l', 'mfd-r']) {
    try { usbByDev[dev] = JSON.parse(fs.readFileSync(path.join(appDir, 'public', 'devices', dev + '.json'), 'utf8')).usb.toLowerCase(); } catch {}
  }
  const parse = makeHidParser(usbByDev, onPress, onDevices);
  let child = null, stopped = false, restarts = 0;
  const start = () => {
    if (stopped) return;
    child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(appDir, 'tools', 'hid-reader.ps1')],
      { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let buffer = '', stderr = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      const lines = (buffer + chunk).split(/\r?\n/);
      buffer = lines.pop();
      if (buffer.length > 1e6) buffer = '';
      for (const line of lines) parse(line);
    });
    child.stderr.on('data', c => { stderr = (stderr + c).slice(-2000); });
    child.stdin.on('error', () => {});
    child.on('error', e => onError(e.message));
    child.on('exit', code => {
      child = null;
      if (stopped) return;
      onError(stderr.trim().split(/\r?\n/)[0] || `MFD button reader exited (${code}).`);
      // Restart with a growing pause (a device change can end the reader).
      setTimeout(start, Math.min(60000, 2000 * 2 ** restarts++)).unref();
    });
  };
  start();
  return { stop() { stopped = true; if (child) { child.stdin.end(); setTimeout(() => child?.kill(), 3000).unref(); } } };
}
