import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import { toggleViews, pageAction, aboardViews, modeViews, modeDevs, pageLabels, currentButton, SHIP_PAGES } from '../tools/ship/views.mjs';
import { pageHtml, shieldSquare, FACE_ORDER } from '../tools/ship/web/mfd.js';
import { frame, log, LOOP } from '../tools/ship/testdata.mjs';
import { values } from '../tools/ship/values.mjs';
import { shipLabels, validShieldOrder } from '../tools/ship/mfd-live.mjs';
import { makePipeReader, startLiveRender } from '../tools/ship/live-render.mjs';
import { startShipService, serviceRunning } from '../tools/ship/service.mjs';
import { bezel } from '../tools/hauling/page.mjs';

const NAV = 'VEHICLE_MASTER_MODE_NAVIGATION', SCM = 'VEHICLE_MASTER_MODE_SCM', PORT = 4192;
const scene = n => frame(n * LOOP / 6 + 15);
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('chart and hauling buttons change both MFDs, page buttons only their own', () => {
  const views = { 'mfd-l': { page: 'nav', last: 'cargo' }, 'mfd-r': { page: 'pilot' } };
  const hauling = toggleViews(views, 'mfd-r');
  expect([hauling['mfd-l'].page, hauling['mfd-r'].page]).toEqual(['cargo', 'stops']);
  const off = toggleViews(hauling, 'mfd-l');
  expect([off['mfd-l'].page, off['mfd-r'].page]).toEqual(['chart', 'chart']);
  expect(off['mfd-l'].last).toBe('cargo');
  const chart = pageAction(hauling, 'mfd-r', 'show:chart');
  expect([chart['mfd-l'].page, chart['mfd-r'].page, chart['mfd-l'].last]).toEqual(['chart', 'chart', 'cargo']);
  const ship = pageAction(views, 'mfd-r', 'show:ship');
  expect([ship['mfd-l'].page, ship['mfd-r'].page]).toEqual(['nav', 'ship']);
});

test('next and previous step through the chart and every ship page, and wrap', () => {
  let v = { 'mfd-l': { page: 'chart' } };
  const seen = [];
  for (let i = 0; i < 8; i++) { v = pageAction(v, 'mfd-l', 'pageNext'); seen.push(v['mfd-l'].page); }
  expect(seen).toEqual([...Object.keys(SHIP_PAGES), 'chart']);
  expect(pageAction(v, 'mfd-l', 'pagePrev')['mfd-l'].page).toBe('server');
});

test('NAV shows Navigation and SCM shows Combat, on the chosen MFD, never over hauling', () => {
  const views = { 'mfd-l': { page: 'ship' }, 'mfd-r': { page: 'stops' } }, both = modeDevs('both');
  expect(modeViews(views, SCM, NAV, modeDevs(undefined))['mfd-l'].page).toBe('nav');
  expect(modeViews(views, NAV, SCM, both)).toMatchObject({ 'mfd-l': { page: 'combat' }, 'mfd-r': { page: 'stops' } });
  expect(modeViews(views, null, SCM, both)).toBe(views); // getting into a ship is not a switch
  expect(modeViews(views, SCM, null, both)).toBe(views);
  expect(modeViews(views, SCM, NAV, modeDevs('off'))['mfd-l'].page).toBe('ship');
});

test('out of the ship the Pilot page replaces pages that need a ship, and they come back', () => {
  const views = { 'mfd-l': { page: 'combat' }, 'mfd-r': { page: 'mission' }, c: { page: 'stops' }, d: { page: 'chart' }, e: { page: 'pilot' } };
  const pages = v => Object.values(v).map(x => x.page);
  const out = aboardViews(views, false);
  expect(pages(out)).toEqual(['pilot', 'mission', 'stops', 'chart', 'pilot']);
  expect(pages(aboardViews(out, true))).toEqual(['combat', 'mission', 'stops', 'chart', 'pilot']);
  expect(aboardViews(pageAction(out, 'mfd-l', 'show:server'), true)['mfd-l'].page).toBe('server');
  expect(aboardViews(pageAction(out, 'mfd-l', 'show:pilot'), true)['mfd-l'].page).toBe('pilot'); // chosen by hand: stays
});

test('labels: page buttons on every page, the current one highlighted', () => {
  const assigned = { toggle: 'button42', next: 'button14', 'show:pilot': 'button38' };
  expect(pageLabels(assigned)).toEqual({ button38: 'PILOT' });
  expect(shipLabels(assigned)).toEqual({ button42: 'HAULING', button38: 'PILOT' });
  const html = bezel(768, shipLabels(assigned), [{ token: 'button42', spot: 'Top 1' }, { token: 'button38', spot: 'Top 3' }], 0.15, currentButton(assigned, 'pilot')).html;
  expect(html).toContain('bz top on" style="left:50.00%">PILOT');
  expect(html).toContain('bz top" style="left:20.00%">HAULING');
});

test('every page draws every scene without broken values', () => {
  for (let n = 0; n < 6; n++) for (const page of Object.keys(SHIP_PAGES)) {
    expect(pageHtml(page, scene(n), log(n * 20 + 15, Date.now())), `${page} in scene ${n}`).not.toMatch(/undefined|NaN|\[object/);
  }
  for (const page of Object.keys(SHIP_PAGES)) expect(pageHtml(page, null, null, { status: 'Game off' })).not.toMatch(/undefined|NaN/);
  expect(text(pageHtml('ship', scene(5)))).toContain('Not in a ship');
});

test('a gunner sees no false zero fuel; the pilot page shows the balance; names are escaped', () => {
  expect(text(pageHtml('ship', scene(4)))).toMatch(/HYDROGEN FUEL – QUANTUM FUEL – DECOYS \/ NOISE – \/ –/);
  const pilotZero = scene(0); pilotZero.vehicle.state.flight.instruments.hydrogen_fuel = 0; pilotZero.vehicle.state.power.engines = true;
  expect(text(pageHtml('ship', pilotZero))).toContain('HYDROGEN FUEL 0%');
  expect(text(pageHtml('pilot', scene(0)))).toContain('aUEC balance 123,456');
  const evil = scene(0); evil.vehicle.state.name = '<img src=x onerror=1>'; evil.actor.state.tracked_contract.details.title = '<b>x';
  expect(pageHtml('ship', evil) + pageHtml('mission', evil)).not.toMatch(/<img|<b>x/);
});

test('shield faces stand in a square, in the chosen order', () => {
  const html = shieldSquare([0.1, 0.4, 0.8, 1], 0.9, ['left', 'front', 'right', 'rear']);
  expect(html).toContain('f le x"><small>1</small>10%');
  expect(html).toContain('f fr w"><small>2</small>40%');
  expect(html).toContain('f re "><small>4</small>100%');
  expect(shieldSquare([0.6], 1)).toContain('f all "');
  expect(validShieldOrder(['front', 'front', 'left', 'right'])).toBe(FACE_ORDER);
});

test('shields are grey in NAV mode, where the game drains them, and red when low in SCM mode', () => {
  const f = scene(3); f.vehicle.state.shields.faces = [0, 0, 0, 0];
  for (const page of ['ship', 'combat']) {
    f.vehicle.state.master_mode.mode = SCM; expect(pageHtml(page, f)).toMatch(/SHIELDS<\/div><div class="v x">0%/);
    f.vehicle.state.master_mode.mode = NAV; expect(pageHtml(page, f)).toMatch(/SHIELDS<\/div><div class="v m">0%/);
  }
  expect(pageHtml('combat', f)).toContain('f fr m"');
});

test('Combat shows staggered fire and gimbals; Systems shows every power state and weapon setting the game sends', () => {
  const f = scene(3); Object.assign(f.weapons.settings, { staggered_fire: true, gimbals_locked: false });
  const combat = pageHtml('combat', f), systems = pageHtml('systems', f);
  expect(combat).toContain('<span class="c ">STAGGERED FIRE'); expect(combat).toContain('<span class="c o">GIMBALS LOCKED');
  for (const k of [...Object.keys(f.vehicle.state.power), ...Object.keys(f.weapons.settings)]) expect(systems).toContain('>' + k.replace(/_/g, ' ').toUpperCase() + '<');
  f.weapons.settings = null;
  expect(pageHtml('combat', f)).not.toContain('GIMBALS');
});

test('the ship data service is found on ports that fetch refuses, such as the standard 4190', async ({}, info) => {
  const port = 10080; // refused by fetch like 4190, which a running app may be using
  await expect(fetch(`http://127.0.0.1:${port}/health`)).rejects.toThrow();
  expect(await serviceRunning(port)).toBe(false);
  const service = startShipService({ target: () => { throw new Error('no game'); }, dataDir: info.outputPath('data'), port });
  try { await expect.poll(() => serviceRunning(port)).toBe(true); } finally { service.stop(); }
});

test('fuel is unknown while the engines are off, as the game then sends 0; a real 0 still shows', () => {
  const f = scene(3), v = f.vehicle.state;
  Object.assign(v.flight.instruments, { hydrogen_fuel: 0, quantum_fuel: null });
  v.power.engines = false;
  expect(values(f, null)).toContain('SC_HydrogenFuel=-1\nSC_QuantumFuel=-1'); expect(pageHtml('ship', f)).not.toContain('>0%<');
  v.power.engines = true;
  expect(values(f, null)).toContain('SC_HydrogenFuel=0\n'); expect(pageHtml('ship', f)).toContain('>0%<');
});

test('values for FoxVox leave the balance out and mark unknown fuel', () => {
  const list = values(scene(4), log(95, Date.now()));
  expect(list).not.toContain('123456');
  expect(list).toMatch(/SC_HydrogenFuel=-1/);
  expect(values(null, null)).toContain('SC_InShip=False');
});

test('the pipe reader joins split messages', () => {
  const got = [], read = makePipeReader(m => got.push(m.id)), bytes = Buffer.from('{"id":1}\0{"id":2}\0{"id":3}');
  read(bytes.subarray(0, 5)); read(bytes.subarray(5)); expect(got).toEqual([1, 2]);
  read(Buffer.from('\0')); expect(got).toEqual([1, 2, 3]);
});

test('ship data service: pages, FoxVox values without the game, local only, and takeover of the port', async ({ page }) => {
  const root = test.info().outputPath('game'); fs.mkdirSync(root, { recursive: true });
  const options = { target: () => ({ root, attributes: root + '/attributes.xml' }), dataDir: root, port: PORT };
  const first = startShipService(options);
  await expect.poll(() => serviceRunning(PORT)).toBe(true);
  const second = startShipService(options);
  try {
    const at = `http://127.0.0.1:${PORT}`;
    expect(await (await fetch(at + '/values')).text()).toContain('SC_InShip=False');
    expect((await fetch(at + '/nothing')).status).toBe(404);
    const foreign = await new Promise(resolve => http.get({ host: '127.0.0.1', port: PORT, path: '/values', headers: { host: 'evil.example' } }, r => { r.resume(); resolve(r.statusCode); }));
    expect(foreign).toBe(403);
    const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => m.type() === 'error' && errors.push(m.text()));
    await page.goto(at + '/test');
    await expect(page.locator('#ship')).toHaveText('Test Ship');
    await page.setViewportSize({ width: 768, height: 768 });
    for (const name of Object.keys(SHIP_PAGES)) for (const n of [0, 3, 5]) {
      await page.goto(`${at}/mfd?page=${name}&test=${n}`);
      await expect(page.locator('.hd b')).toBeVisible();
      if (name !== 'server') await expect(page.locator('#main')).not.toContainText('No ship data');
      // Everything fits, also with labels at the sides.
      for (const sides of [false, true]) {
        await page.evaluate(s => /** @type {any} */ (window).mfdView({ sides: s }), sides);
        expect(await page.evaluate(() => { const m = document.getElementById('main'), b = m.getBoundingClientRect(); return [...m.querySelectorAll('*')].filter(e => { const r = e.getBoundingClientRect(); return r.bottom > b.bottom + 1 || r.right > b.right + 1; }).length; }), `${name}, scene ${n}, sides ${sides}`).toBe(0);
      }
    }
    // A ship with many weapons and every warning light on still fits, also with labels at the sides.
    const many = scene(3); many.weapons.weapons = Array.from({ length: 16 }, (_, i) => ({ ...many.weapons.weapons[0], name: `Long_Weapon_Name_S${i}_100000000` }));
    for (const k of Object.keys(many.vehicle.state.annunciators)) many.vehicle.state.annunciators[k] = 'ANNUNCIATOR_STATE_MAJOR_ON';
    many.vehicle.state.shields.faces = [1, 1, 1, 1];
    await page.goto(at + '/mfd?page=combat&test=3');
    for (const sides of [false, true]) {
      const over = await page.evaluate(([html, s]) => {
        document.body.className = s ? 'sides' : ''; const m = document.getElementById('main'); m.innerHTML = html;
        return [m.scrollHeight - m.clientHeight, ...[...m.querySelectorAll('.f')].map(f => f.scrollWidth - f.clientWidth)];
      }, /** @type {[string, boolean]} */ ([pageHtml('combat', many), sides]));
      expect(Math.max(...over), `sides ${sides}: ${over}`).toBeLessThanOrEqual(0);
    }
    expect(errors).toEqual([]);
    expect(second.hosting()).toBe(false);
    await page.goto('about:blank');
    first.stop();
    await expect.poll(() => second.hosting(), { timeout: 8000 }).toBe(true);
  } finally { first.stop(); second.stop(); }
});

test('the app links to the ship page', async ({ page, request }) => {
  await page.goto('/');
  await expect(page.locator('#shipPage')).toHaveAttribute('href', '/ship');
  const r = await request.get('/ship', { maxRedirects: 0 });
  expect([r.status(), r.headers().location]).toEqual([302, 'http://127.0.0.1:4191/']);
});

// A hidden page is put to sleep by Edge after some minutes, and its MFD then stands still.
test('both MFD pages are drawn as visible pages, so neither is put to sleep', async ({}, info) => {
  const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].map(d => d + '/Microsoft/Edge/Application/msedge.exe').find(f => fs.existsSync(f));
  test.skip(!edge, 'needs Microsoft Edge');
  const seen = {}, server = http.createServer((req, res) => {
    const { searchParams: q, pathname } = new URL(req.url, 'http://x');
    if (pathname === '/seen') { seen[q.get('dev')] = q.get('state'); return res.end(); }
    res.setHeader('Content-Type', 'text/html');
    // Asked after both pages are open: the second one must not hide the first.
    res.end(`<script>setInterval(() => fetch('/seen?dev=${q.get('dev')}&state=' + document.visibilityState), 200)</script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(null)));
  const at = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`;
  const render = startLiveRender({ edge, profile: info.outputPath('edge'), pages: Object.fromEntries(['mfd-l', 'mfd-r'].map(dev => [dev, { url: `${at}/?dev=${dev}`, png: info.outputPath(dev + '.png') }])) });
  try {
    await expect.poll(() => Object.keys(seen).length, { timeout: 20000 }).toBe(2);
    await new Promise(resolve => setTimeout(resolve, 1000));
    expect(seen).toEqual({ 'mfd-l': 'visible', 'mfd-r': 'visible' });
  } finally { await render.stop(); server.close(); server.closeAllConnections(); }
});
