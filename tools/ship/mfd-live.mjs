// The ship pages inside the MFD charts watcher: starts the ship data service, draws live-l.png and live-r.png while an
// MFD shows a ship page, and changes the page when the ship switches between NAV and SCM or you leave the ship.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { startLiveRender } from './live-render.mjs';
import { startShipService, serviceRunning, SHIP_PORT } from './service.mjs';
import { isShip, aboardViews, modeViews, modeDevs, pageLabels, currentButton } from './views.mjs';
import { FACE_ORDER } from './web/mfd.js';
import { CHART_ACTIONS, bezel } from '../hauling/page.mjs';

export const LIVE_FILES = { 'mfd-l': 'live-l.png', 'mfd-r': 'live-r.png' };
export const validShieldOrder = o => (Array.isArray(o) && o.length === 4 && FACE_ORDER.every(side => o.includes(side)) ? o : FACE_ORDER);
/** Labels for a ship page: the page buttons, and the hauling buttons that work outside the hauling pages. */
export const shipLabels = (assigned = {}) => ({ ...Object.fromEntries(Object.entries(CHART_ACTIONS).filter(([a]) => assigned[a]).map(([a, text]) => [assigned[a], text])), ...pageLabels(assigned) });

/** Calls onEvent(event, data) for a server-sent event stream; reconnects until stopped. */
function listen(url, onEvent) {
  let req = null, stopped = false, timer = null;
  const again = () => { if (!stopped && !timer) timer = setTimeout(() => { timer = null; open(); }, 2000); };
  const open = () => {
    req = http.get(url, res => {
      let rest = '';
      res.setEncoding('utf8');
      res.on('data', chunk => {
        const parts = (rest + chunk).split('\n\n');
        rest = parts.pop();
        for (const p of parts) { const m = /^event: (\w+)\ndata: (.*)$/s.exec(p); if (m) { try { onEvent(m[1], JSON.parse(m[2])); } catch { /* skip */ } } }
      });
      res.on('close', again); res.on('error', again);
    });
    req.on('error', again);
  };
  open();
  return () => { stopped = true; clearTimeout(timer); req?.destroy(); };
}

/**
 * views: { get(): views, set(views) } of the hauling planner, which owns view.json. settings(): the window's settings.json.
 * @param {{ out: string, dataDir: string, edge: string, target: () => any, views: any, settings: () => any, size?: number, port?: number, log?: (text: string) => void, query?: string, onFlying?: (vehicle: any) => void }} o
 */
export function createShipPages({ out, dataDir, edge, target, views, settings, size = 768, port = SHIP_PORT, log = _text => {}, query = '', onFlying = _vehicle => {} }) {
  const service = startShipService({ target, dataDir, port, log });
  let render = null, stopListening = null, stopped = false, context = { markers: {}, spacing: undefined }, mode = null, aboard = null, error = '', told = 0;

  function sync(next = null) {
    if (next) context = next;
    if (!render) return;
    const now = views.get(), set = settings();
    for (const dev of Object.keys(LIVE_FILES)) {
      const page = now[dev]?.page, on = isShip(page);
      if (on) {
        const assigned = set.haulingButtons?.[dev] || {}, labels = shipLabels(assigned), side = context.markers[dev] || [];
        const spots = Object.fromEntries(side.filter(m => m.spot).map(m => [m.token, m.spot]));
        const html = bezel(size, labels, side, context.spacing, currentButton(assigned, page)).html;
        render.set(dev, `window.mfdView(${JSON.stringify({ page, bezel: html, sides: Object.keys(labels).some(t => /^(Left|Right) /.test(spots[t] || '')), shieldOrder: validShieldOrder(set.shieldOrder) })})`);
      }
      render.activate(dev, on);
    }
  }

  // The pages are opened once the service answers, from this program or from the bindings editor.
  async function begin() {
    while (!stopped && port) {
      if (await serviceRunning(port)) break;
      error = service.hosting() ? '' : `Port ${port} is used by another program. Close the old ship page (Start Ship Page.cmd).`;
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    if (stopped || !port) return;
    error = '';
    render = startLiveRender({ edge, profile: path.join(out, 'live-edge'), size, log, pages: Object.fromEntries(Object.entries(LIVE_FILES).map(([dev, name]) => [dev, { url: `http://127.0.0.1:${port}/mfd${query}`, png: path.join(out, name) }])) });
    stopListening = listen(`http://127.0.0.1:${port}/${query ? 'test-stream' : 'stream'}`, (event, data) => {
      if (event !== 'frame') return;
      if (data.frame.vehicle?.state && data.frame.actor?.state?.crew_role === 'ACTOR_CREW_ROLE_PILOT' && data.at - told >= 1000) { told = data.at; onFlying(data.frame.vehicle.state); }
      const now = data.frame.vehicle?.state?.master_mode?.mode || null;
      // No player data either (menus, loading): not known, so nothing changes.
      const inShip = data.frame.vehicle?.state ? true : data.frame.actor?.state ? false : aboard;
      if (now === mode && inShip === aboard) return;
      const before = views.get(), moved = inShip === aboard ? before : aboardViews(before, inShip);
      const after = modeViews(moved, mode, now, modeDevs(settings().modePages));
      mode = now; aboard = inShip;
      if (after !== before && JSON.stringify(after) !== JSON.stringify(before)) { views.set(after); sync(); }
    });
    sync();
  }
  if (edge) begin(); else error = 'Microsoft Edge was not found; it is needed to draw the ship pages.';

  // Start page chosen in the window, else what the MFD showed last.
  const start = settings().startPages || {}, first = views.get();
  if (Object.values(start).some(Boolean)) views.set(Object.fromEntries(Object.entries(first).map(([dev, v]) => [dev, start[dev] === 'chart' || isShip(start[dev]) ? { ...v, page: start[dev] } : v])));

  return {
    sync,
    status: () => ({ port, hosting: service.hosting(), error, images: render?.stats.images || 0 }),
    async stop() { stopped = true; stopListening?.(); await render?.stop(); service.stop(); for (const name of Object.values(LIVE_FILES)) fs.rmSync(path.join(out, name), { force: true }); },
  };
}
