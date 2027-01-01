// Draws live MFD pages to PNG files: one hidden Edge stays open per MFD charts window, so an update takes milliseconds
// instead of the second or so that a new Edge per image needs. Talks to Edge over a private pipe (no debugging port).
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { browserArgs, browserDir } from '../platform.mjs';

/** Splits the NUL-separated DevTools messages of the pipe. */
export function makePipeReader(onMessage) {
  let rest = Buffer.alloc(0);
  return chunk => {
    rest = Buffer.concat([rest, chunk]);
    for (let end; (end = rest.indexOf(0)) >= 0; rest = rest.subarray(end + 1)) {
      let message; try { message = JSON.parse(rest.subarray(0, end).toString('utf8')); } catch { continue; }
      onMessage(message);
    }
  };
}

/**
 * pages: { [id]: { url, png } }. The page calls window.mfdChanged('') after each visible change; the image is then written,
 * at most every minGap ms, and only while that page is active.
 * profile: Edge's own folder for this; emptied at every start.
 * @param {{ edge: string, profile: string, pages: Record<string, { url: string, png: string }>, size?: number, minGap?: number, log?: (text: string) => void }} o
 */
export function startLiveRender({ edge, profile, pages, size = 768, minGap = 250, log = _text => {} }) {
  profile = browserDir(profile);
  let child = null, stopped = false, restarts = 0, nextId = 1;
  const waiting = new Map(), tabs = {}, scripts = {}, active = {}, stats = { images: 0, ms: 0 };
  const send = (method, params = {}, sessionId = undefined) => new Promise((resolve, reject) => {
    if (!child) return reject(new Error('Edge is not running.'));
    const id = nextId++;
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error(`${method} took too long.`)); }, 15000);
    waiting.set(id, { resolve, reject, timer });
    child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
  const evaluate = (id, expression) => tabs[id] && send('Runtime.evaluate', { expression }, tabs[id].session).catch(e => log(`MFD page ${id}: ${e.message}`));

  async function shoot(id) {
    const tab = tabs[id];
    if (!tab || !active[id]) return;
    if (tab.busy) { tab.again = true; return; }
    tab.busy = true;
    const at = Date.now();
    try {
      const { data } = await send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true }, tab.session);
      if (active[id]) {
        const tmp = `${pages[id].png}.tmp`;
        fs.writeFileSync(tmp, Buffer.from(data, 'base64'));
        fs.renameSync(tmp, pages[id].png); // the display never reads a half-written image
        stats.images++; stats.ms += Date.now() - at;
      }
    } catch (e) { if (stopped) return; if (e.code !== 'EPERM' && e.code !== 'EBUSY') log(`MFD page ${id}: ${e.message}`); else tab.again = true; } // being read right now
    setTimeout(() => { tab.busy = false; if (tab.again) { tab.again = false; shoot(id); } }, Math.max(0, minGap - (Date.now() - at)));
  }

  async function open() {
    for (const [id, p] of Object.entries(pages)) {
      // Each page in its own window: a tab behind another one is hidden, and Edge puts hidden tabs to sleep, which stops the page.
      const { targetId } = await send('Target.createTarget', { url: 'about:blank', newWindow: true });
      const { sessionId: session } = await send('Target.attachToTarget', { targetId, flatten: true });
      tabs[id] = { session, busy: false, again: false };
      await send('Page.enable', {}, session);
      await send('Runtime.enable', {}, session);
      await send('Emulation.setFocusEmulationEnabled', { enabled: true }, session); // counts as the page in use
      await send('Runtime.addBinding', { name: 'mfdChanged' }, session);
      await send('Emulation.setDeviceMetricsOverride', { width: size, height: size, deviceScaleFactor: 1, mobile: false }, session);
      await send('Page.navigate', { url: p.url }, session);
    }
  }

  function start() {
    if (stopped) return;
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* still closing: Edge cleans up after itself or the next start does */ }
    fs.mkdirSync(profile, { recursive: true });
    const mine = child = spawn(edge, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--mute-audio',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-extensions', '--disable-sync', '--remote-debugging-pipe', ...browserArgs(),
      `--user-data-dir=${profile}`, `--window-size=${size},${size}`, 'about:blank'],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true });
    /** @type {any} */ (mine.stdio[4]).on('data', makePipeReader(m => {
      if (m.id) {
        const w = waiting.get(m.id); if (!w) return;
        waiting.delete(m.id); clearTimeout(w.timer);
        if (m.error) w.reject(new Error(m.error.message)); else w.resolve(m.result);
        return;
      }
      const id = Object.keys(tabs).find(k => tabs[k].session === m.sessionId);
      if (!id) return;
      if (m.method === 'Page.loadEventFired') { restarts = 0; if (scripts[id]) evaluate(id, scripts[id]); shoot(id); }
      if (m.method === 'Runtime.bindingCalled') shoot(id);
    }));
    for (const pipe of [mine.stdio[3], mine.stdio[4]]) pipe.on('error', () => {});
    mine.on('error', e => log('MFD pages: ' + e.message));
    mine.on('exit', () => {
      if (child === mine) child = null;
      for (const w of waiting.values()) { clearTimeout(w.timer); w.reject(new Error('Edge closed.')); }
      waiting.clear(); for (const k of Object.keys(tabs)) delete tabs[k];
      if (!stopped) setTimeout(start, Math.min(60000, 2000 * 2 ** restarts++)).unref();
    });
    open().catch(e => { log('MFD pages: ' + e.message); mine.kill(); });
  }
  start();
  return {
    stats,
    /** Runs a script in the page now, and again whenever the page is reloaded. */
    set(id, script) { if (scripts[id] === script) return; scripts[id] = script; evaluate(id, script); },
    activate(id, on) { const was = active[id]; active[id] = on; if (on && !was) shoot(id); },
    async stop() {
      stopped = true;
      if (!child) return;
      const mine = child, gone = new Promise(resolve => mine.once('exit', resolve));
      send('Browser.close').catch(() => {});
      await Promise.race([gone, new Promise(resolve => setTimeout(resolve, 3000))]);
      if (child === mine) mine.kill();
      try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* removed at the next start */ }
    },
  };
}
