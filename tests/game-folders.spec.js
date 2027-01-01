import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { detectInstalls, defaultSettings, validGameSettings, gamePaths, listProfiles, describeInstall, activeInstall, slug } from '../tools/game-paths.mjs';

const games = path.resolve('test-results', 'games');
const profileXml = name => `<ActionMaps version="1" optionsVersion="2" rebindVersion="2" profileName="${name}">
 <actionmap name="spaceship_movement"><action name="v_roll"><rebind input="js1_x"/></action></actionmap>
</ActionMaps>`;
// A fake launcher library: LIVE and PTU channels, a folder that is not a game, and an extra SC profile in PTU.
function makeLibrary() {
  fs.rmSync(games, { recursive: true, force: true });
  const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  write(path.join(games, 'PTU', 'user', 'client', '0', 'Profiles', 'default', 'actionmaps.xml'), profileXml('ptu-default'));
  write(path.join(games, 'PTU', 'user', 'client', '0', 'Profiles', 'alt', 'actionmaps.xml'), profileXml('ptu-alt'));
  write(path.join(games, 'PTU', 'Game.log'), '<2026-12-04T10:00:00.000Z> Log started on Fri Dec  4 10:00:00 2026\n');
  write(path.join(games, 'LIVE', 'user', 'client', '0', 'Profiles', 'default', 'actionmaps.xml'), profileXml('live-default'));
  write(path.join(games, 'LIVE', 'user', 'client', '0', 'controls', 'mappings', 'layout_a_exported.xml'), profileXml('export'));
  write(path.join(games, 'LIVE', 'build_manifest.id'), JSON.stringify({ Data: { Branch: 'sc-alpha-4.5.0' } }));
  write(path.join(games, 'Screenshots', 'shot.txt'), 'not a game');
}

test('channel folders are detected (LIVE first) and their files described', () => {
  makeLibrary();
  expect(detectInstalls(games)).toEqual([
    { id: 'live', name: 'LIVE', root: path.join(games, 'LIVE'), profile: 'default' },
    { id: 'ptu', name: 'PTU', root: path.join(games, 'PTU'), profile: 'default' }
  ]);
  expect(defaultSettings(games).active).toBe('live');
  expect(defaultSettings(path.join(games, 'missing'))).toEqual({ version: 1, active: 'live',
    installs: [{ id: 'live', name: 'LIVE', root: path.join(games, 'missing', 'LIVE'), profile: 'default' }] });

  const ptu = { id: 'ptu', name: 'PTU', root: path.join(games, 'PTU'), profile: 'alt' };
  expect(gamePaths(ptu).actionmaps).toBe(path.join(games, 'PTU', 'user', 'client', '0', 'Profiles', 'alt', 'actionmaps.xml'));
  expect(gamePaths(ptu, { mappings: 'X:\\elsewhere' }).mappingsDir).toBe('X:\\elsewhere');
  expect(listProfiles(ptu)).toEqual(['alt', 'default']);
  expect(describeInstall(ptu)).toMatchObject({ build: null, layouts: 0, found: { root: true, actionmaps: { exists: true }, gameLog: { exists: true }, mappings: false } });
  const live = describeInstall({ id: 'live', name: 'LIVE', root: path.join(games, 'LIVE'), profile: 'default' });
  expect(live).toMatchObject({ build: 'sc-alpha-4.5.0', layouts: 1, found: { gameLog: { exists: false }, mappings: true } });
  expect(slug('4.0_PREVIEW')).toBe('4-0-preview');
});

test('game folder settings are validated', () => {
  const drive = (...parts) => path.join(path.parse(process.cwd()).root, ...parts);
  const ok = { version: 1, active: 'b', installs: [
    { id: 'a', name: ' LIVE ', root: drive('Games', 'StarCitizen', 'LIVE') + path.sep, profile: 'default' },
    { id: 'b', name: 'PTU', root: drive('SC', 'PTU'), profile: 'my profile' }] };
  const valid = validGameSettings(ok);
  expect(valid.installs[0].name).toBe('LIVE');
  expect(activeInstall(valid).id).toBe('b');
  const bad = (change, message) => expect(() => validGameSettings({ ...ok, ...change })).toThrow(message);
  const install = (patch, index = 0) => ({ installs: ok.installs.map((item, i) => i === index ? { ...item, ...patch } : item) });
  bad({ version: 2 }, 'expected');
  bad({ installs: [] }, 'between 1 and 20');
  bad({ active: 'c' }, 'active game folder');
  bad(install({ root: 'relative\\LIVE' }), 'full path');
  bad(install({ root: drive('Games', '"LIVE"') }), 'full path');
  bad(install({ profile: '..' }), 'profile');
  bad(install({ profile: 'a\\b' }), 'profile');
  bad(install({ name: 'ptu' }), 'different name');
  bad(install({ id: 'b' }), 'share an id');
  bad(install({ id: 'Bad Id' }), 'invalid id');
  bad(install({ name: '' }), 'needs a name');
});

test.describe('in the app', () => {
  let original;
  test.beforeEach(async ({ request }) => {
    makeLibrary();
    original = (await (await request.get('/api/game-settings')).json()).settings;
    const settings = { version: 1, active: 'test-live', installs: [
      { id: 'test-live', name: 'Test LIVE', root: path.join(games, 'LIVE'), profile: 'default' },
      { id: 'test-ptu', name: 'Test PTU', root: path.join(games, 'PTU'), profile: 'default' }] };
    expect((await request.put('/api/game-settings', { data: settings })).ok()).toBe(true);
    expect((await request.put('/api/viewer-preferences', { data: { version: 1, source: 'active', pads: {}, inputs: {}, markers: {} } })).ok()).toBe(true);
  });
  test.afterEach(async ({ request }) => {
    expect((await request.put('/api/game-settings', { data: original })).ok()).toBe(true);
  });

  test('the viewer reads the active game folder and switches folders from "Bindings from"', async ({ page, request }) => {
    const source = await (await request.get('/api/source?name=active')).json();
    expect(source).toMatchObject({ name: 'actionmaps.xml', build: 'sc-alpha-4.5.0', install: { id: 'test-live', name: 'Test LIVE', profile: 'default' } });
    expect(source.xml).toContain('live-default');
    expect((await (await request.get('/api/source?name=exported')).json()).error).toContain('Test LIVE: layout_290806_exported.xml not found');

    await page.goto('/');
    await expect(page.locator('#sourceInfo')).toContainText('Test LIVE · actionmaps.xml');
    await expect(page.locator('#source option')).toHaveText(['Test LIVE profile', 'Test PTU profile', 'Editor project']);
    await expect(page.locator('#source')).toHaveValue('game:test-live');
    await page.locator('#source').selectOption('game:test-ptu');
    await expect(page.locator('#sourceInfo')).toContainText('Test PTU · actionmaps.xml');
    expect((await (await request.get('/api/game-settings')).json()).settings.active).toBe('test-ptu');
    expect((await (await request.get('/api/source?name=active')).json()).xml).toContain('ptu-default');
    await expect(page.locator('#gameFolders')).toHaveAttribute('href', '/settings.html');

    // A folder without the profile is reported instead of showing stale bindings.
    const settings = (await (await request.get('/api/game-settings')).json()).settings;
    settings.installs[1].profile = 'missing';
    expect((await request.put('/api/game-settings', { data: settings })).ok()).toBe(true);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.locator('#panel .error')).toContainText('Test PTU: actionmaps.xml not found');
  });

  test('the Game folders page edits folders and profiles, and rejects invalid paths', async ({ page, request }) => {
    await page.goto('/settings.html');
    await expect(page.locator('.install')).toHaveCount(2);
    await expect(page.locator('.install.active .name')).toHaveValue('Test LIVE');
    await expect(page.locator('#status')).toHaveText('Saved');
    const live = page.locator('.install').nth(0), ptu = page.locator('.install').nth(1);
    await expect(live.locator('.checks')).toContainText('Profile "default" actionmaps.xml');
    await expect(live.locator('.checks')).toContainText('Build: sc-alpha-4.5.0');
    await expect(live.locator('.checks .missing')).toHaveText('Game.log');
    await expect(ptu.locator('.checks')).toContainText('0 exported layouts');

    await ptu.locator('.profile').fill('alt');
    await ptu.locator('.name').fill('Test PTU alt');
    await ptu.locator('input[type=radio]').check();
    await expect(page.locator('#status')).toHaveText('Unsaved changes');
    await expect(ptu.locator('.checks')).toHaveText('Save to check this folder.');
    await page.locator('#save').click();
    await expect(page.locator('#status')).toHaveText('Saved');
    await expect(ptu.locator('.checks')).toContainText('Profile "alt" actionmaps.xml');
    const saved = (await (await request.get('/api/game-settings')).json()).settings;
    expect(saved).toMatchObject({ active: 'test-ptu', installs: [{ name: 'Test LIVE' }, { name: 'Test PTU alt', profile: 'alt' }] });
    expect((await (await request.get('/api/source?name=active')).json()).xml).toContain('ptu-alt');

    await page.locator('#add').click();
    await expect(page.locator('.install')).toHaveCount(3);
    await page.locator('.install').nth(2).locator('.root').fill('not\\a\\full\\path');
    await page.locator('#save').click();
    await expect(page.locator('#toast')).toContainText('must be a full path');
    await page.locator('.install').nth(2).locator('.remove').click();
    await expect(page.locator('#save')).toBeDisabled();

    expect((await request.put('/api/game-settings', { data: { version: 1, active: 'x', installs: [] } })).status()).toBe(400);
    expect((await request.put('/api/game-settings', { data: { ...saved, installs: [{ ...saved.installs[0], profile: '../../x' }, saved.installs[1]] } })).status()).toBe(400);
  });
});
