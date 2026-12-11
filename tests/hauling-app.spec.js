// The desktop hauling planner (Hauling Planner.cmd → tools/hauling/app.mjs + app.html), run on a copy of test data.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { applyFix, shipSettings, saveShipSettings, parseScu } from '../tools/hauling/fixes.mjs';

const plan = {
  jobs: {
    'm1/dropoff_x_0': { mission: 'm1', tag: 'A', title: 'Haul', cargo: 'Scrap', scu: 10, pickup: 'm1/pickup_x_0', from: 'Port Tressler', to: 'Everus Harbor', pickedUp: false },
    'm1/dropoff_x_1': { mission: 'm1', tag: 'A', title: 'Haul', cargo: 'Scrap', scu: 5, pickup: 'm1/pickup_x_0', from: null, to: 'Ruin Station', pickedUp: true },
    manual_k1: { mission: null, manual: 'k1', tag: 'B', title: 'Mine', cargo: 'Stims', scu: 4, pickup: null, from: 'A', to: 'B' },
  },
  stops: [{ place: { name: 'Port Tressler' }, unload: [], load: ['m1/dropoff_x_0'] }, { place: { name: 'Everus Harbor' }, unload: ['m1/dropoff_x_0'], load: [] }],
};

test('desktop planner fixes: the same edits as the MFD charts window', () => {
  const a = applyFix({}, { type: 'edit', id: 'm1/dropoff_x_0', cargo: 'Scrap', scu: '12', from: 'Seraphim Station', to: 'Everus Harbor' }, plan);
  expect(a.amounts).toEqual({ 'm1/dropoff_x_0': { scu: 12, cargo: 'Scrap' } });
  expect(a.places).toEqual({ 'm1/pickup_x_0': 'Seraphim Station' }); // the pickup is fixed on its own objective
  // On board: the pickup can't be changed; an unchanged lot leaves no fix.
  expect(applyFix({}, { type: 'edit', id: 'm1/dropoff_x_1', cargo: 'Scrap', scu: '5', from: 'X', to: 'Ruin Station' }, plan)).toMatchObject({ amounts: {}, places: {} });
  const m = applyFix({ manual: [{ id: 'k1', title: 'Mine', cargo: 'Stims', scu: 4, from: 'A', to: 'B' }] }, { type: 'edit', id: 'manual_k1', title: '', cargo: 'Waste', scu: '', from: 'A', to: 'C' }, plan);
  expect(m.manual).toEqual([{ id: 'k1', title: 'Mine', cargo: 'Waste', scu: null, from: 'A', to: 'C' }]);
  expect(applyFix(applyFix({}, { type: 'done', id: 'x' }, plan), { type: 'done', id: 'x' }, plan).done).toEqual([]);
  expect(applyFix({}, { type: 'stopDone', stop: 0 }, plan).done).toEqual(['m1/pickup_x_0']);
  expect(applyFix({}, { type: 'hide', id: 'm1/dropoff_x_0' }, plan).hidden).toEqual(['m1']);
  const added = applyFix({}, { type: 'add', title: '', cargo: 'Gold', scu: '8', from: '', to: 'Lorville' }, plan).manual[0];
  expect(added).toMatchObject({ title: 'Manual', cargo: 'Gold', scu: 8, from: '', to: 'Lorville' });
  expect(() => applyFix({}, { type: 'add', to: '' }, plan)).toThrow('drop-off');
  expect(() => parseScu('1.5')).toThrow('whole number');
  expect(applyFix({ ship: 's', hidden: ['m'], done: ['d'], amounts: { a: {} } }, { type: 'clear' }, plan)).toMatchObject({ ship: 's', hidden: [], done: [], amounts: {}, manual: [] });
  // Ship settings: older copies in overrides.json are read (and { scu, maxBox } turned into box spots), then moved out on save.
  expect(shipSettings({}, { access: { c2: ['rear'] }, offGrid: { c2: { scu: 70, maxBox: 32 } } }, 'c2')).toEqual({ access: ['rear'], offGrid: { 32: 2, 4: 1, 2: 1 } });
  const saved = saveShipSettings({}, { access: { c2: ['rear'] }, offGrid: { c2: {} } }, 'c2', ['front, rear,bogus', ''], { 32: 2, 4: '3', 8: -1 });
  expect(saved.ships.c2).toEqual({ access: ['front,rear', ''], offGrid: { 4: 3, 32: 2 } });
  expect(saved.overrides).toMatchObject({ access: {}, offGrid: {} });
});

const DIR = path.resolve('test-results', 'hauling-app');
const now = new Date().toISOString();
const cache = data => JSON.stringify({ fetched: now, data });
let proc = null, url = '';

test.describe('desktop planner window', () => {
  test.beforeAll(async () => {
    fs.rmSync(DIR, { recursive: true, force: true });
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(path.join(DIR, 'places.json'), cache([
      { id: 'pt', name: 'Port Tressler', type: 'Station', system: 'stanton', x: 1e9, y: 0, z: 0 },
      { id: 'rs', name: 'Ruin Station', type: 'Station', system: 'pyro', x: 5e9, y: 0, z: 0 },
      { id: 'eh', name: 'Everus Harbor', type: 'Station', system: 'stanton', x: 2e9, y: 0, z: 0 },
    ]));
    fs.writeFileSync(path.join(DIR, 'cargo-ships.json'), cache([
      { name: 'Raft', slug: 'argo-raft', capacity: 192, grids: [{ w: 8, h: 2, l: 12, scu: 192, maxBox: 16, external: true }] },
      { name: 'C2 Hercules Starlifter', slug: 'crus-starlifter-c2', capacity: 696, grids: [{ w: 8, h: 4, l: 15, scu: 480, maxBox: 32, external: false }] },
    ]));
    fs.writeFileSync(path.join(DIR, 'commodities.json'), cache(['Scrap', 'Hydrogen Fuel', 'Stims']));
    fs.writeFileSync(path.join(DIR, 'boxes.json'), cache({ 1: [1, 1, 1], 2: [1, 1, 2], 4: [2, 1, 2], 8: [2, 2, 2], 16: [2, 2, 4], 24: [2, 2, 6], 32: [2, 2, 8] }));
    fs.writeFileSync(path.join(DIR, 'overrides.json'), JSON.stringify({ ship: 'argo-raft', manual: [{ id: 'k1', title: 'Mine', cargo: 'Stims', scu: 4, from: 'Everus Harbor', to: 'Port Tressler' }] }));
    proc = spawn(process.execPath, ['tools/hauling/app.mjs', '--no-window', '--data', DIR, '--game-log', 'tests/fixtures/game-log-hauling.log'], { stdio: 'pipe' });
    const lock = path.join(DIR, 'desktop', 'app.json');
    for (let i = 0; i < 100 && !fs.existsSync(lock); i++) await new Promise(r => setTimeout(r, 100));
    const { port, token } = JSON.parse(fs.readFileSync(lock, 'utf8'));
    url = `http://127.0.0.1:${port}/?t=${token}`;
  });
  test.afterAll(() => { proc?.kill(); });

  test('only the window gets in: the launch token is needed', async ({ request }) => {
    const base = url.replace(/\/\?t=.*/, '');
    expect((await request.get(base + '/')).status()).toBe(403);
    expect((await request.get(base + '/api/state')).status()).toBe(403);
    expect((await request.post(base + '/api/act', { data: { type: 'clear' } })).status()).toBe(403);
  });

  test('route and cargo side by side; contracts fixed in the window go to the shared files', async ({ page }) => {
    await page.goto(url);
    await expect(page.locator('#summary')).toContainText('contracts, ');
    await expect(page.locator('#ship')).toHaveValue('Raft (192 SCU)');
    const stops = page.frameLocator('#stopsFrame');
    await expect(stops.locator('[data-stop]').first()).toBeVisible();
    const n = await stops.locator('[data-stop]').count();
    expect(n).toBeGreaterThan(2);
    // Clicking a stop selects it; the cargo page follows.
    await stops.locator('[data-stop="1"]').click();
    await expect(page.locator('#stopInfo')).toContainText('Stop 2 of');
    await expect(stops.locator('[data-stop="1"]')).toHaveClass(/sel/);
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#stopInfo')).toContainText('Stop 3 of');
    await expect(page.frameLocator('#cargoFrame').locator('.cells').first()).toBeVisible();

    // Contracts: edit a lot's SCU; the fix lands in overrides.json and the plan follows.
    await page.getByRole('tab', { name: 'Contracts' }).click();
    const row = page.locator('#jobs tr', { hasText: 'Stims' });
    await row.dblclick();
    await expect(page.locator('#jobDialog')).toBeVisible();
    await page.locator('#f_scu').fill('x');
    await page.locator('#jobDialog button[value="ok"]').click();
    await expect(page.locator('#jobErr')).toHaveText('SCU must be a whole number.');
    await page.locator('#f_scu').fill('6');
    await page.locator('#jobDialog button[value="ok"]').click();
    await expect(page.locator('#jobDialog')).toBeHidden();
    await expect(row.locator('td').nth(2)).toHaveText('6');
    expect(JSON.parse(fs.readFileSync(path.join(DIR, 'overrides.json'), 'utf8')).manual[0]).toMatchObject({ id: 'k1', scu: 6 });

    // The Raft's grid is external: no overloading.
    await page.locator('#accessBtn').click();
    await expect(page.locator('#offNote')).toContainText('Not possible');
    await page.locator('#accessDialog button[value="cancel"]').click();

    // Changing the ship.
    await page.locator('#ship').fill('C2 Hercules Starlifter (696 SCU)');
    await page.locator('#ship').press('Enter');
    await expect.poll(() => JSON.parse(fs.readFileSync(path.join(DIR, 'overrides.json'), 'utf8')).ship).toBe('crus-starlifter-c2');
    await page.locator('#accessBtn').click();
    await page.locator('[data-off="32"]').fill('2');
    await expect(page.locator('#offNote')).toHaveText("Off grid: 64 SCU on top of the grids' 696 SCU.");
    await page.locator('#accessDialog button[value="ok"]').click();
    await expect(page.locator('#summary')).toContainText('+64 SCU off grid');
    expect(JSON.parse(fs.readFileSync(path.join(DIR, 'ship-settings.json'), 'utf8'))['crus-starlifter-c2']).toEqual({ access: ['rear'], offGrid: { 32: 2 } });
  });
});

test('desktop planner: the game folder is found in the usual place and can be changed', async ({ request }) => {
  const home = path.resolve('test-results', 'hauling-home'), lib = path.join(home, 'library'), other = path.join(home, 'D-drive', 'StarCitizen', 'LIVE');
  fs.rmSync(home, { recursive: true, force: true });
  for (const dir of [path.join(lib, 'LIVE'), other]) { fs.mkdirSync(dir, { recursive: true }); fs.copyFileSync('tests/fixtures/game-log-hauling.log', path.join(dir, 'Game.log')); }
  fs.mkdirSync(path.join(home, 'hauling'), { recursive: true });
  for (const f of ['places', 'cargo-ships', 'commodities', 'boxes']) fs.copyFileSync(path.join(DIR, f + '.json'), path.join(home, 'hauling', f + '.json'));
  const p = spawn(process.execPath, ['tools/hauling/app.mjs', '--no-window', '--home', home], { stdio: 'pipe', env: { ...process.env, SC_EDITOR_LIBRARY: lib } });
  try {
    const lock = path.join(home, 'hauling', 'desktop', 'app.json');
    for (let i = 0; i < 100 && !fs.existsSync(lock); i++) await new Promise(r => setTimeout(r, 100));
    const { port, token } = JSON.parse(fs.readFileSync(lock, 'utf8'));
    const base = `http://127.0.0.1:${port}`, headers = { 'x-token': token };
    const first = await (await request.get(base + '/api/state', { headers })).json();
    expect(first.game).toMatchObject({ name: 'LIVE', logFound: true, gameLog: path.join(lib, 'LIVE', 'Game.log') });
    expect(first.version).toBe('dev');
    const bad = await request.post(base + '/api/act', { headers, data: { type: 'gameFolder', root: home } });
    expect(bad.status()).toBe(400);
    expect((await bad.json()).error).toContain('No Star Citizen game files');
    const moved = await (await request.post(base + '/api/act', { headers, data: { type: 'gameFolder', root: other } })).json();
    expect(moved.game).toMatchObject({ logFound: true, gameLog: path.join(other, 'Game.log') });
    expect(moved.game.folders.filter(f => f.active).map(f => f.root)).toEqual([other]);
    const saved = JSON.parse(fs.readFileSync(path.join(home, 'game-settings.json'), 'utf8'));
    expect(saved.installs.find(i => i.id === saved.active).root).toBe(other);
  } finally { p.kill(); }
});
