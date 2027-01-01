import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { inGame, linuxLibraries, detectInstalls } from '../tools/game-paths.mjs';
import { installsIn, withInstalls } from '../tools/linux/gamefolder.mjs';
import { imageFor, setButton, suggest } from '../tools/linux/mfd-window.mjs';
import { makeHidParser } from '../tools/hauling/buttons.mjs';

const LINUX = process.platform === 'linux';
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sc-linux-'));
const put = file => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, ''); };

test('game folders are found in Wine prefixes, whatever the case of their names', () => {
  test.skip(!LINUX, 'file names have no case on Windows');
  const home = temp(), lib = p => path.join(home, p, 'drive_c', 'Program Files', 'Roberts Space Industries', 'StarCitizen');
  try {
    put(path.join(lib('.local/share/bottles/bottles/Game'), 'PTU', 'game.LOG'));
    put(path.join(lib('.steam/steam/steamapps/compatdata/123/pfx'), 'LIVE', 'Bin64', 'starcitizen.exe'));
    fs.symlinkSync(path.join(home, '.local/share/bottles/bottles/Game'), path.join(home, '.wine'));
    expect(linuxLibraries(home).length).toBe(2); // the linked one counts once
    const ptu = path.join(lib('.local/share/bottles/bottles/Game'), 'PTU');
    expect(inGame(ptu, 'Game.log')).toBe(path.join(ptu, 'game.LOG'));
    expect(inGame(ptu, 'user', 'client')).toBe(path.join(ptu, 'user', 'client'));
    expect(linuxLibraries(home).flatMap(l => detectInstalls(l)).map(i => i.name).sort()).toEqual(['LIVE', 'PTU']);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('the installer takes LIVE, the folder above it or the Wine prefix, and keeps saved folders', () => {
  const home = temp(), lib = path.join(home, 'drive_c', 'Program Files', 'Roberts Space Industries', 'StarCitizen'), live = path.join(lib, 'LIVE');
  try {
    put(path.join(live, 'Game.log')); put(path.join(lib, 'PTU', 'Game.log'));
    expect(installsIn(live).map(i => i.root)).toEqual([live]);
    for (const folder of [home, lib, path.join(home, 'drive_c', 'Program Files')]) expect(installsIn(folder).map(i => i.name)).toEqual(['LIVE', 'PTU']);
    expect(installsIn(path.join(home, 'nothing'))).toEqual([]);
    const other = { id: 'live', name: 'LIVE', root: path.join(home, 'old', 'LIVE'), profile: 'mine' };
    const next = withInstalls({ version: 1, active: 'live', installs: [other] }, installsIn(live));
    expect(next.installs).toEqual([other, { id: 'live-2', name: 'LIVE (2)', root: live, profile: 'default' }]);
    expect(next.active).toBe('live-2');
    expect(withInstalls(next, installsIn(live))).toEqual(next);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('MFD window: the image shown, one action per button, and the suggested buttons', () => {
  expect(imageFor('L', 'combat', () => true)).toBe('live-l.png');
  expect(imageFor('L', 'combat', () => false)).toBe('mfd-l.png');
  expect(imageFor('R', 'cargo', () => true)).toBe('hauling-r.png');
  expect(imageFor('R', 'chart', () => true)).toBe('mfd-r.png');
  expect(setButton({ 'mfd-l': { next: 'button1', prev: 'button2' }, 'mfd-r': { next: 'button1' } }, 'mfd-l', 'page', 'button1'))
    .toEqual({ 'mfd-l': { prev: 'button2', page: 'button1' }, 'mfd-r': { next: 'button1' } });
  expect(setButton({}, 'mfd-l', 'page', null)).toEqual({ 'mfd-l': {} });
  const r = suggest({ 'mfd-l': { next: 'button2' } }, { buttonSpots: { 'mfd-l': { button1: 'Top 1', button2: 'Top 2', button3: 'Top 3' } }, boundButtons: { 'mfd-l': ['button3'] } });
  expect(r.buttons['mfd-l']).toEqual({ next: 'button2', 'show:chart': 'button1' });
  expect(r.set).toBe(1); expect(r.skipped).toBe(8);
});

test('the controller reader numbers buttons like the game and maps axes in its order', () => {
  test.skip(!LINUX, 'the reader is for Linux');
  const script = `
import importlib.util, json
spec = importlib.util.spec_from_file_location('reader', 'tools/linux/hid-reader.py'); r = importlib.util.module_from_spec(spec); spec.loader.exec_module(r)
print(json.dumps([[r.button_of(c) for c in (0x120, 0x12f, 0x2c0, 0x2ff, 30)], r.is_controller({30, 0x110}), r.is_controller({0x120}),
  sorted(r.axis_slots({0, 1, 5, 6, 7, 8, 0x10, 0x11}).items()), [r.scaled(v, 0, 65535) for v in (0, 32768, 65535)], r.HAT[(1, 0)], sorted(r.bits(bytes([5, 128])))]))`;
  expect(JSON.parse(execFileSync('python3', ['-c', script], { encoding: 'utf8' }))).toEqual([[1, 16, 17, 80, null], false, true,
    [[0, 0], [1, 1], [5, 5], [6, 6], [7, 7]], [-1, 0, 1], 2, [0, 2, 15]]);
});

test('the controller reader turns kernel events into the states the app reads', () => {
  test.skip(!LINUX, 'the reader is for Linux');
  // A pipe stands in for the device, and its answers to the kernel's questions are made up.
  const script = `
import importlib.util, os, struct, tempfile
spec = importlib.util.spec_from_file_location('reader', 'tools/linux/hid-reader.py'); r = importlib.util.module_from_spec(spec); spec.loader.exec_module(r)
mask = lambda codes, size: sum(1 << c for c in codes).to_bytes(size, 'little')
def ask(self, number, size):
    if number == 0x21: return mask([0x120, 0x121, 0x2c0], size)
    if number == 0x23: return mask([0, 1, 0x10, 0x11], size)
    if number == 0x02: return struct.pack('HHHH', 3, 0x4098, 0xbf05, 1)
    if number == 0x06: return b'Test MFD' + bytes(size - 8)
    if number == 0x18: return bytes(size)
    return struct.pack('6i', 0, *((-1, 1) if number in (0x50, 0x51) else (0, 1000)), 0, 0, 0)
r.Device.ask = ask
fifo = os.path.join(tempfile.mkdtemp(), 'event0'); os.mkfifo(fifo)
d = r.Device(fifo); w = os.open(fifo, os.O_WRONLY)
r.emit({'t': 'devices', 'list': [dict(d.describe(), path='event0')]}); d.report()
def send(*events): os.write(w, b''.join(r.EVENT.pack(0, 0, *e) for e in events) + r.EVENT.pack(0, 0, 0, 0, 0)); d.read()
send((1, 0x121, 1)); send((1, 0x2c0, 1), (3, 0, 1000)); send((1, 0x121, 0), (3, 0x10, 1)); send((3, 0x10, 1))`;
  const lines = execFileSync('python3', ['-c', script], { encoding: 'utf8' }).trim().split('\n'), rest = [0, 0, 0, 0, 0, 0];
  expect(lines.map(l => JSON.parse(l))).toEqual([
    { t: 'devices', list: [{ i: 0, name: 'Test MFD', vid: '4098', pid: 'bf05', usage: 4, buttons: 17, axes: [0, 1], hat: true, path: 'event0' }] },
    { t: 's', i: 0, b: [], a: [-1, -1, ...rest], h: -1 }, { t: 's', i: 0, b: [2], a: [-1, -1, ...rest], h: -1 },
    { t: 's', i: 0, b: [2, 17], a: [1, -1, ...rest], h: -1 }, { t: 's', i: 0, b: [17], a: [1, -1, ...rest], h: 2 }]);
  const pressed = [], parse = makeHidParser({ 'mfd-l': '4098:bf05' }, (dev, button) => pressed.push(dev + ' ' + button));
  for (const l of lines) parse(l);
  expect(pressed).toEqual(['mfd-l button2', 'mfd-l button17']);
});

test('a controller that may not be read is reported', () => {
  const errors = [];
  makeHidParser({}, () => {}, () => {}, e => errors.push(e))('{"t":"error","message":"No permission"}');
  expect(errors).toEqual(['No permission']);
});

test.describe('MFD window', () => {
  const PORT = 4192, url = `http://127.0.0.1:${PORT}`, dir = path.resolve('test-results', 'mfd-window'), file = name => path.join(dir, name);
  const json = name => JSON.parse(fs.readFileSync(file(name), 'utf8'));
  let proc;
  test.beforeAll(async ({ request }) => {
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync('tools/mfd-charts/icp-panel.png', file('mfd-l.png')); fs.copyFileSync('tools/mfd-charts/icp-panel.png', file('hauling-l.png'));
    fs.writeFileSync(file('status.json'), JSON.stringify({ game: 'LIVE', gameRunning: false, mfds: {}, messages: [], osbSpacing: 0.15, buttonSpots: { 'mfd-l': { button1: 'Top 1' }, 'mfd-r': {} }, boundButtons: { 'mfd-l': ['button1'], 'mfd-r': [] } }));
    proc = spawn(process.execPath, ['tools/linux/mfd-window.mjs', '--no-window', '--no-watcher', '--out', dir], { stdio: 'ignore', env: { ...process.env, SC_MFD_PORT: String(PORT) } });
    await expect.poll(() => request.get(url + '/health').then(r => r.ok(), () => false)).toBe(true);
  });
  test.afterAll(() => { proc?.kill(); });

  test('assigns an MFD button, changes options and what an MFD shows', async ({ page }) => {
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto(url);
    await expect(page.locator('#status')).toContainText('LIVE: game not running');
    const row = page.locator('tr', { hasText: 'Next stop' });
    await row.getByRole('button').first().click();
    await expect(row).toContainText('Press an MFD button');
    expect(json('assign.json')).toEqual({ dev: 'mfd-l', action: 'next' });
    fs.writeFileSync(file('assign.json'), JSON.stringify({ dev: 'mfd-l', action: 'next', button: 'button1' })); // what the watcher does
    await expect(row).toContainText('button1 (Top 1) – bound in game!');
    await page.getByRole('button', { name: 'Remove the MFD-L button for Next stop' }).click();
    await expect(row).not.toContainText('button1');
    await page.getByLabel('MFD-L shows').selectOption('hauling');
    await expect.poll(() => json('view.json')['mfd-l'].page).toBe('stops');
    await page.getByLabel('Shield face front').selectOption('2');
    await expect.poll(() => json('settings.json').shieldOrder).toEqual(['rear', 'front', 'left', 'right']);
    await page.getByLabel('MFD-R starts with').selectOption('server');
    await expect.poll(() => json('settings.json').startPages).toEqual({ 'mfd-r': 'server' });
    expect(errors).toEqual([]);
  });

  test('a screen window shows its MFD; other sites and wrong values are refused', async ({ page, request }) => {
    await page.goto(url + '/screen?mfd=L');
    await expect(page.locator('#page')).toBeVisible();
    await expect(page).toHaveTitle('MFD LEFT');
    const act = (data, headers = {}) => request.post(url + '/act', { data, headers }).then(r => r.status());
    expect(await act({ type: 'redraw' }, { origin: 'http://example.com' })).toBe(403);
    for (const bad of [{ type: 'nope' }, { type: 'constructor' }, { type: 'option', name: 'osbSpacing', value: 9 }, { type: 'show', dev: 'mfd-x', page: 'chart' }, { type: 'assign', dev: 'mfd-l', action: 'x' }, { type: 'placed', mfd: '__proto__', x: 1, y: 1 }]) expect(await act(bad), JSON.stringify(bad)).toBe(400);
    expect(await act({ type: 'placed', mfd: 'L', x: 1920, y: 0 })).toBe(200);
    expect(json('settings.json').linuxScreens).toEqual({ L: { x: 1920, y: 0 } });
  });
});
