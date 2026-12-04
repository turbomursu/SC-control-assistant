import { test, expect } from '@playwright/test';
import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const fixture = `<?xml version="1.0"?>
<!-- document-level note -->
<ActionMaps outerFlag="kept">
 <ActionProfiles version="1" optionsVersion="2" rebindVersion="2" profileName="fixture" future="yes">
  <!-- retain unknown settings and ordering -->
  <deviceoptions name="Orion"><option input="x" deadzone="0.049499996" custom="keep"/></deviceoptions>
  <options type="joystick" instance="1" Product="Orion {same}"><flight_move_strafe_vertical invert="1" exponent="1.7"/><futureSetting foo="bar"/></options>
  <options type="joystick" instance="4" Product="Orion {same}"/>
  <options type="joystick" instance="8" Product="ICP {icp}"/>
  <futureThing enabled="true"><nested>Keep &amp; preserve</nested></futureThing>
  <actionmap name="spaceship_movement" custom="keep">
    <action name="v_alpha" custom="yes"><rebind input="kb1_z"/><rebind input="js1_ " activationMode="hold"/><rebind input="js4_ "/><futureAction flag="keep"/></action>
    <action name="v_beta"><rebind input="js13_button1" multiTap="2"/><rebind input="js14_ "/></action>
    <action name="v_axis"><rebind input="js1_x"/><rebind input="kb1_ "/></action>
  </actionmap>
  <actionmap name="seat_general"><action name="v_alpha"><rebind input="js8_button7"/></action></actionmap>
 </ActionProfiles>
</ActionMaps>`;
const exportFixture = `<ActionMaps version="1" optionsVersion="2" rebindVersion="2" profileName="export">
 <CustomisationUIHeader label="export" description="retain me" image=""><devices><joystick instance="17"/></devices><categories><category label="@ui_CCSpaceFlight"/></categories><futureHeader value="keep"/></CustomisationUIHeader>
 <actionmap name="spaceship_movement"><action name="v_alpha"><rebind input="js1_button1"/></action></actionmap>
</ActionMaps>`;
const situationsFixture = `<ActionMaps version="1" profileName="situations">
 <options type="joystick" instance="1" Product="Orion"><flight_move_strafe_vertical invert="1" exponent="1.7"/></options>
 <actionmap name="spaceship_movement">
  <action name="v_roll"><rebind input="js1_x"/></action>
  <action name="v_master_mode_cycle_long"><rebind input="js1_button20"/></action>
  <action name="v_toggle_jump_request"><rebind input="js1_button14"/></action>
 </actionmap>
 <actionmap name="spaceship_quantum"><action name="v_toggle_qdrive_engagement"><rebind input="js1_button14"/></action></actionmap>
 <actionmap name="spaceship_mining"><action name="v_mining_throttle"><rebind input="js8_x"/></action><action name="v_mining_use_consumable1"><rebind input="js3_ "/></action></actionmap>
 <actionmap name="spaceship_salvage"><action name="v_salvage_focus_fracture"><rebind input="js4_button1"/></action></actionmap>
 <actionmap name="spaceship_weapons"><action name="v_weapon_preset_attack"><rebind input="js1_button4"/></action></actionmap>
 <actionmap name="player"><action name="attack1"><rebind input="kb1_mouse1"/></action></actionmap>
 <actionmap name="future_map"><action name="unclassified_control"><rebind input="kb1_k"/></action></actionmap>
</ActionMaps>`;
const activePath = String.raw`C:\Program Files\Roberts Space Industries\StarCitizen\LIVE\user\client\0\Profiles\default\actionmaps.xml`;
const exportPath = String.raw`C:\Program Files\Roberts Space Industries\StarCitizen\LIVE\user\client\0\controls\mappings\layout_290806_exported.xml`;

test.beforeEach(async ({ page }) => {
  await page.goto('/editor.html');
  await expect(page.locator('#saveStatus')).not.toContainText('Starting');
  page.on('dialog', dialog => dialog.accept());
});

test('XML model preserves unknown data, per-device blanks and multi-interface identities', async ({ page }) => {
  const result = await page.evaluate(async ({ fixture, exportFixture }) => {
    const { Layout, parseInput } = await import('/model.js');
    const layout = new Layout(fixture);
    const settings = layout.settings();
    const otherMap = new XMLSerializer().serializeToString(layout.action('1:0').node);
    layout.bind('0:0', 'js1_button20');
    const binds = layout.action('0:0').binds.map(binding => ({ input: binding.input, mode: binding.node.getAttribute('activationMode') }));
    layout.bind('0:2', 'js4_rotz', 0);
    const exported = layout.export('New & safe', exportFixture);
    const imported = new Layout(exported);
    return {
      binds, xml: exported, root: imported.doc.documentElement.tagName, wrapped: imported.wrapped,
      settingsEqual: settings === imported.settings(),
      otherMapEqual: otherMap === new XMLSerializer().serializeToString(imported.action('1:0').node),
      slots: imported.slots(), name: imported.profile.getAttribute('profileName'),
      axis: imported.action('0:2').binds.map(binding => binding.input), keyboard: parseInput('kb1_z')
    };
  }, { fixture, exportFixture });
  expect(result.root).toBe('ActionMaps');
  expect(result.wrapped).toBe(false);
  expect(result.settingsEqual).toBe(true);
  expect(result.otherMapEqual).toBe(true);
  expect(result.binds).toEqual([{ input: 'kb1_z', mode: null }, { input: 'js1_button20', mode: 'hold' }, { input: 'js4_ ', mode: null }]);
  expect(result.axis).toEqual(['js4_rotz', 'kb1_ ']);
  expect(result.name).toBe('New & safe');
  expect(result.xml).toContain('<futureThing enabled="true"><nested>Keep &amp; preserve</nested></futureThing>');
  expect(result.xml).toContain('<!-- retain unknown settings and ordering -->');
  expect(result.xml).toContain('<!-- document-level note -->');
  expect(result.xml).toContain('<futureHeader value="keep"/>');
  expect(result.xml).toContain('outerFlag="kept"');
  expect(result.xml).toContain('future="yes"');
  expect(result.slots.find(slot => slot.id === 'js1').products).toEqual(['Orion {same}']);
  expect(result.slots.find(slot => slot.id === 'js4').products).toEqual(['Orion {same}']);
  expect(result.slots.find(slot => slot.id === 'js13').products).toEqual([]);
  expect(result.slots.find(slot => slot.id === 'js14').products).toEqual([]);
  expect(result.slots.some(slot => slot.id === 'js17')).toBe(true);
  expect(result.keyboard).toEqual({ device: 'kb1', control: 'z', blank: false });
});

test('unbind and removal are distinct; ambiguous or unsafe XML is rejected', async ({ page }) => {
  const result = await page.evaluate(async fixture => {
    const { Layout } = await import('/model.js');
    const layout = new Layout(fixture);
    layout.bind('0:0', 'js1_button1');
    layout.bind('0:0', 'js1_button2');
    layout.unbind('0:0', 'js1');
    const unbound = layout.action('0:0').binds.map(binding => binding.input);
    layout.remove('0:0', 1);
    const removed = layout.action('0:0').binds.map(binding => binding.input);
    const failures = [];
    for (const xml of ['<broken>', '<other/>', '<!DOCTYPE ActionMaps><ActionMaps/>', '<ActionMaps><ActionProfiles/><ActionProfiles/></ActionMaps>']) {
      try { new Layout(xml); failures.push(false); } catch { failures.push(true); }
    }
    const { parseInput } = await import('/model.js');
    return { unbound, removed, failures, mouseBlank: parseInput('mo1_ '), roundTrip: new Layout(layout.export('test')).action('0:0').binds.map(binding => binding.input) };
  }, fixture);
  expect(result.unbound).toEqual(['kb1_z', 'js1_ ', 'js4_ ']);
  expect(result.removed).toEqual(['kb1_z', 'js4_ ']);
  expect(result.roundTrip).toEqual(result.removed);
  expect(result.failures).toEqual([true, true, true, true]);
  expect(result.mouseBlank).toEqual({ device: 'mo1', control: ' ', blank: true });
});

test('real LIVE import-edit-export-reimport retains every unrelated node and source files', async ({ page }) => {
  let active, exported;
  try { [active, exported] = await Promise.all([readFile(activePath, 'utf8'), readFile(exportPath, 'utf8')]); }
  catch (error) { if (error.code === 'ENOENT') test.skip(true, 'Local LIVE installation unavailable'); else throw error; }
  const beforeHash = createHash('sha256').update(active).digest('hex');
  const beforeStat = await stat(activePath);
  const result = await page.evaluate(async ({ active, exported }) => {
    const { Layout, parseInput } = await import('/model.js');
    const layout = new Layout(active);
    const before = layout.actions();
    const counts = { blank: before.flatMap(action => action.binds).filter(binding => parseInput(binding.input)?.blank).length,
      explicit: before.flatMap(action => action.binds).filter(binding => !parseInput(binding.input)?.blank && binding.input).length };
    const settings = layout.settings();
    const snapshot = before.map(action => new XMLSerializer().serializeToString(action.node));
    const id = before.find(action => action.name === 'v_flightready').id;
    layout.bind(id, 'kb1_ralt+f12', 0);
    const next = new Layout(layout.export('roundtrip', exported));
    const unrelatedEqual = next.actions().every((action, index) => action.id === id || new XMLSerializer().serializeToString(action.node) === snapshot[index]);
    return { counts, settingsEqual: next.settings() === settings, unrelatedEqual, wrapped: next.wrapped,
      changed: next.action(id).binds[0].input, slots: next.slots() };
  }, { active, exported });
  // The game rewrites this file when the user changes controls, so derive the expectation from the raw text.
  const rawInputs = [...active.matchAll(/<rebind\b[^>]*?\binput="([^"]*)"/g)].map(match => match[1]);
  const rawBlank = rawInputs.filter(input => /^[a-z]+\d+_ $/.test(input)).length;
  expect(rawBlank).toBeGreaterThan(0);
  expect(result.counts).toEqual({ blank: rawBlank, explicit: rawInputs.filter(input => input.trim() && !/_ $/.test(input)).length });
  expect(result.settingsEqual).toBe(true);
  expect(result.unrelatedEqual).toBe(true);
  expect(result.wrapped).toBe(false);
  expect(result.changed).toBe('kb1_ralt+f12');
  expect(result.slots.find(slot => slot.id === 'js13').products).toEqual([]);
  expect(result.slots.find(slot => slot.id === 'js14').products).toEqual([]);
  expect(createHash('sha256').update(await readFile(activePath)).digest('hex')).toBe(beforeHash);
  expect((await stat(activePath)).mtimeMs).toBe(beforeStat.mtimeMs);
});

test('graphical calibration, drag connection, keys, axes, movement, durable save and export', async ({ page, request }) => {
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.locator('#importXml').setInputFiles({ name: 'fixture.xml', mimeType: 'application/xml', buffer: Buffer.from(fixture) });
  await expect(page.locator('#sourceName')).toHaveText('fixture.xml');
  await page.locator('#search').fill('v_alpha');
  await page.locator('.action').first().click();
  const anchor = page.locator('.anchor').first();
  await anchor.dblclick();
  await expect(page.locator('#mappingDialog')).toBeVisible();
  await page.locator('#anchorInput').fill('js1_button20');
  await page.locator('#anchorEvidence').fill('Test-only mapping, verified in fixture');
  await page.locator('#anchorConfirmed').check();
  await page.locator('#mappingForm button[type=submit]').click();
  await expect(page.locator('#mappingDialog')).not.toBeVisible();
  const from = await page.locator('.action .connector').first().boundingBox();
  const to = await page.locator('.anchor').first().boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await expect(page.locator('#wires .preview')).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator('#selectedAction input[aria-label="Binding 2"]')).toHaveValue('js1_button20');
  await expect(page.locator('#selectedAction input[aria-label="Binding 3"]')).toHaveValue('js4_ ');
  await expect(page.locator('#wires path:not(.preview)')).toHaveCount(1);
  await page.getByRole('button', { name: 'Capture keyboard', exact: true }).click();
  await page.keyboard.press('z');
  await expect(page.locator('#bindingInput')).toHaveValue('kb1_z');
  await page.locator('#bindingInput').fill('kb1_ralt+r');
  await page.getByRole('button', { name: 'Add binding', exact: true }).click();
  await expect(page.locator('#selectedAction input[aria-label="Binding 4"]')).toHaveValue('kb1_ralt+r');

  await page.locator('#settingsButton').click();
  const exponent = page.locator('#settingFields label').filter({ hasText: 'exponent' }).locator('input').first();
  await exponent.fill('2.1');
  await page.locator('#settingsForm button[type=submit]').click();
  await page.locator('#settingsButton').click();
  await expect(page.locator('#settingFields label').filter({ hasText: 'exponent' }).locator('input').first()).toHaveValue('2.1');
  await page.locator('#settingsDialog [data-close]').click();

  await page.locator('#calibrateMode').check();
  const moveFrom = await page.locator('.anchor').first().boundingBox();
  await page.mouse.move(moveFrom.x + moveFrom.width / 2, moveFrom.y + moveFrom.height / 2);
  await page.mouse.down(); await page.mouse.move(moveFrom.x + 40, moveFrom.y + 35, { steps: 5 }); await page.mouse.up();
  await page.locator('#calibrateMode').uncheck();
  const movedX = await page.locator('.anchor').first().evaluate(node => node.style.left);
  expect(movedX).not.toBe('48%');
  await page.locator('#save').click();
  await expect(page.locator('#saveStatus')).toContainText('Saved locally');
  await page.reload();
  await expect(page.locator('#sourceName')).toHaveText('fixture.xml');
  await expect(page.locator('.anchor').first()).toHaveClass(/mapped/);
  expect(await page.locator('.anchor').first().evaluate(node => node.style.left)).toBe(movedX);
  await page.locator('#search').fill('v_alpha');
  await page.locator('.action').first().click();
  await expect(page.locator('#selectedAction input[aria-label="Binding 2"]')).toHaveValue('js1_button20');
  await page.locator('#export').click();
  await page.locator('#layoutName').fill('test-output');
  await page.locator('#exportForm button[type=submit]').click();
  await expect(page.locator('#message a')).toHaveText('Download XML');
  const url = await page.locator('#message a').getAttribute('href');
  const xml = await (await request.get(url)).text();
  expect(xml).toContain('exponent="2.1"');
  expect(xml).toContain('input="js1_button20" activationMode="hold"');
  expect(xml).toContain('input="js4_ "');
  expect(xml).toContain('input="kb1_ralt+r"');
  expect(xml).toContain('futureSetting foo="bar"');
  expect(xml).not.toContain('<ActionProfiles');
  await page.locator('#importXml').setInputFiles({ name: 'roundtrip.xml', mimeType: 'application/xml', buffer: Buffer.from(xml) });
  await expect(page.locator('#sourceName')).toHaveText('roundtrip.xml');
  await expect(page.locator('.anchor.mapped')).toHaveCount(0);
  await page.locator('#search').fill('v_alpha');
  await page.locator('.action').first().click();
  await expect(page.locator('#selectedAction input[aria-label="Binding 2"]')).toHaveValue('js1_button20');
  await page.locator('#slotsButton').click();
  const slots = page.locator('#slotList');
  await expect(slots).toContainText('js13');
  await expect(slots).toContainText('js14');
  await expect(slots).toContainText('UNRESOLVED');
  await expect(slots).toContainText('Keep interfaces separate');
  await page.locator('#slotsDialog [data-close]').click();
  expect(pageErrors).toEqual([]);
});

test('axis drop calibrates before editing, rejects guessed button-as-axis, supports undo and backup restore', async ({ page }) => {
  await page.locator('#importXml').setInputFiles({ name: 'axis-fixture.xml', mimeType: 'application/xml', buffer: Buffer.from(fixture) });
  await page.locator('#search').fill('v_axis');
  await page.locator('.action').click();
  const axis = page.locator('.anchor.axis').first();
  const from = await page.locator('.connector').boundingBox();
  const to = await axis.boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down(); await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 6 }); await page.mouse.up();
  await expect(page.locator('#mappingDialog')).toBeVisible();
  await expect(page.locator('#selectedAction input[aria-label="Binding 1"]')).toHaveValue('js1_x');
  await page.locator('#anchorInput').fill('js4_button2');
  await page.locator('#anchorEvidence').fill('Synthetic axis test');
  await page.locator('#anchorConfirmed').check();
  await page.locator('#mappingForm button[type=submit]').click();
  await expect(page.locator('#mappingDialog [role=alert]')).toContainText('For an axis');
  await expect(page.locator('#mappingDialog')).toBeVisible();
  await page.locator('#anchorInput').fill('js4_rotz');
  await page.locator('#mappingForm button[type=submit]').click();
  await expect(page.locator('#selectedAction input[aria-label="Binding 3"]')).toHaveValue('js4_rotz');
  await expect(page.locator('#selectedAction input[aria-label="Binding 2"]')).toHaveValue('kb1_ ');
  await expect(page.locator('#wires path')).toHaveCount(1);
  await page.locator('#undo').click();
  await expect(page.locator('#selectedAction input[aria-label="Binding 3"]')).toHaveCount(0);
  await expect(page.locator('.anchor.mapped')).toHaveCount(0);
  await page.locator('#redo').click();
  await expect(page.locator('#selectedAction input[aria-label="Binding 3"]')).toHaveValue('js4_rotz');
  await expect(page.locator('.anchor.mapped')).toHaveCount(1);
  await page.locator('#helpButton').click();
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#backup').click();
  const download = await downloadPromise;
  const backup = JSON.parse(await readFile(await download.path(), 'utf8'));
  expect(backup.anchors.some(anchor => anchor.input === 'js4_rotz')).toBe(true);
  await page.locator('#helpDialog [data-close]').click();
  await page.locator('#importXml').setInputFiles({ name: 'reset.xml', mimeType: 'application/xml', buffer: Buffer.from(fixture) });
  await expect(page.locator('.anchor.mapped')).toHaveCount(0);
  await page.locator('#helpButton').click();
  await page.locator('#restore').setInputFiles({ name: 'project.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  await expect(page.locator('#helpDialog')).not.toBeVisible();
  await expect(page.locator('.anchor.mapped')).toHaveCount(1);
  await page.locator('#search').fill('v_axis'); await page.locator('.action').click();
  await expect(page.locator('#selectedAction input[aria-label="Binding 3"]')).toHaveValue('js4_rotz');
  await page.locator('#importXml').setInputFiles({ name: 'broken.xml', mimeType: 'application/xml', buffer: Buffer.from('<broken>') });
  await expect(page.locator('#message')).toContainText('Invalid XML');
  await expect(page.locator('#sourceName')).toHaveText('axis-fixture.xml');
  await expect(page.locator('#selectedAction input[aria-label="Binding 3"]')).toHaveValue('js4_rotz');
});

test('all five photo tabs load real images, and cross-origin writes/concurrent saves are rejected', async ({ page, request }) => {
  for (const id of ['orion', 'orion-throttle', 'mfd-l', 'mfd-r', 'icp']) {
    await page.locator(`#deviceTabs [data-device="${id}"]`).click();
    await expect.poll(() => page.locator('#deviceImage').evaluate(img => img.complete && img.naturalWidth > 300)).toBe(true);
    await expect(page.locator('.anchor').first()).toBeVisible();
  }
  const blocked = await request.put('/api/workspace', { headers: { Origin: 'https://example.com' }, data: {} });
  expect(blocked.status()).toBe(403);
  const state = await (await request.get('/api/workspace')).json();
  const stale = await request.put('/api/workspace', { data: { revision: -1, workspace: state.workspace } });
  expect(stale.status()).toBe(409);
  const first = await request.post('/api/export', { data: { name: '../active', xml: exportFixture } });
  const second = await request.post('/api/export', { data: { name: '../active', xml: exportFixture } });
  expect(first.status()).toBe(201); expect(second.status()).toBe(201);
  const one = await first.json(), two = await second.json();
  expect(one.filename).not.toBe(two.filename);
  expect(one.path).toContain('exports');
  expect(one.filename).not.toContain('/');
});

test('shaker upgrade preserves saved work, removes only adapter anchor and connects left thumb hat', async ({ page, request }) => {
  const legacyAnchors = await page.evaluate(async () => {
    const { initialAnchors } = await import('/devices.js');
    // A version-1 project: no shaker or Orion throttle spots yet, but a calibrated TWCS throttle.
    const anchors = initialAnchors().filter(anchor => (anchor.device !== 'orion' || /^orion-\d+$/.test(anchor.id)) && anchor.device !== 'orion-throttle');
    Object.assign(anchors.find(anchor => anchor.id === 'orion-0'), { x: 75, name: 'My release', input: 'js1_button20', evidence: 'Saved calibration' });
    anchors.push({ id: 'orion-23', device: 'orion', view: 0, name: 'ZAXIS (not pictured)', x: 80, y: 65, kind: 'axis', input: 'js4_rotz', evidence: 'Old adapter calibration' });
    anchors.push({ id: 'twcs-24', device: 'twcs', view: 0, name: 'Mini-stick up', x: 23, y: 23.5, kind: 'button', input: 'js2_button5', evidence: 'Old throttle calibration' },
      { id: 'twcs-49', device: 'twcs', view: 1, name: 'Orange side button', x: 59, y: 49, kind: 'button', input: '', evidence: '' });
    return anchors;
  });
  const saved = await (await request.get('/api/workspace')).json();
  const legacy = { version: 1, xml: fixture, anchors: legacyAnchors, slotNotes: { js13: { device: 'icp', note: 'User interface note' } }, source: { name: 'legacy-project.xml' }, headerXml: exportFixture };
  const response = await request.put('/api/workspace', { data: { revision: saved.revision, workspace: legacy } });
  expect(response.ok()).toBe(true);
  await page.reload();
  await expect(page.locator('#message')).toContainText('Orion updated to shaker-kit photos');
  await expect(page.locator('#message')).toContainText('TWCS throttle replaced by the Orion 2 throttle / StrikeAce EX II (2 anchors removed)');
  await expect(page.locator('#deviceImage')).toHaveAttribute('src', '/assets/orion-shaker-2.jpg');
  await expect.poll(() => page.locator('#deviceImage').evaluate(img => img.complete && img.naturalWidth === 1600)).toBe(true);
  await expect(page.locator('[data-anchor="orion-23"]')).toHaveCount(0);
  await expect(page.locator('[data-anchor^="orion-left-thumb-"]')).toHaveCount(5);
  const upgraded = (await (await request.get('/api/workspace')).json()).workspace;
  expect(upgraded.xml.replace(/\r/g, '')).toContain('input="js1_x"');
  expect(upgraded.slotNotes).toEqual(legacy.slotNotes);
  expect(upgraded.anchors.find(anchor => anchor.id === 'orion-0')).toEqual(legacyAnchors.find(anchor => anchor.id === 'orion-0'));
  const unchanged = anchor => !['orion', 'orion-throttle', 'twcs'].includes(anchor.device);
  expect(upgraded.anchors.filter(unchanged)).toEqual(legacyAnchors.filter(unchanged));
  expect(upgraded.anchors.filter(anchor => anchor.device === 'twcs')).toEqual([]);
  expect(upgraded.anchors.filter(anchor => anchor.device === 'orion-throttle').length).toBeGreaterThan(40);
  expect(upgraded.orionTemplateVersion).toBe(3);
  const xmlPreserved = await page.evaluate(async ({ before, after }) => {
    const { Layout } = await import('/model.js');
    return new Layout(before).xml() === new Layout(after).xml();
  }, { before: fixture, after: upgraded.xml });
  expect(xmlPreserved).toBe(true);
  await page.locator('#search').fill('v_alpha');
  await page.locator('.action').first().click();
  const thumb = page.locator('[data-anchor="orion-left-thumb-left"]');
  await thumb.dblclick();
  await page.locator('#anchorInput').fill('js4_hat1_left');
  await page.locator('#anchorEvidence').fill('Synthetic left thumb calibration');
  await page.locator('#anchorConfirmed').check();
  await page.locator('#mappingForm button[type=submit]').click();
  await page.getByRole('button', { name: 'Connect selected action', exact: true }).click();
  await expect(page.locator('#selectedAction input[aria-label="Binding 3"]')).toHaveValue('js4_hat1_left');
  await expect(page.locator('#wires path')).toHaveCount(1);
  await page.locator('#save').click();
  await expect(page.locator('#saveStatus')).toContainText('Saved locally');
  await page.reload();
  await expect(page.locator('[data-anchor^="orion-left-thumb-"]')).toHaveCount(5);
  await expect(page.locator('[data-anchor="orion-left-thumb-left"]')).toHaveClass(/mapped/);
  await expect(page.locator('[data-anchor="orion-23"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'View 2', exact: true }).click();
  await expect(page.locator('#deviceImage')).toHaveAttribute('src', '/assets/orion-shaker-1.jpg');
  await expect(page.locator('[data-anchor="orion-shaker-trigger"]')).toBeVisible();
});

test('situation suggestions distinguish work, travel, ship weapons and FPS despite reused inputs', async ({ page }) => {
  const result = await page.evaluate(async xml => {
    const { Layout } = await import('/model.js');
    const { situations, matchesSituation, actionSituations, situationKey } = await import('/situations.js');
    const actions = new Layout(xml).actions();
    const specific = Object.fromEntries(situations.map(s => [s.id, actions.filter(a => matchesSituation(a, s.id, false)).map(a => a.name)]));
    const roll = actions.find(action => action.name === 'v_roll');
    const override = { [situationKey(roll)]: ['fps', 'combat'] };
    const fpsStarmap = ['player', 'spaceship_hud', 'vehicle_general'].map(map => matchesSituation({ map, name: 'v_starmap' }, 'fps', true));
    return { specific, sharedMiningRoll: matchesSituation(roll, 'mining', true), fpsStarmap, custom: actionSituations(roll, override), original: actionSituations(roll), total: actions.length };
  }, situationsFixture);
  expect(result.specific).toEqual({
    scm: ['v_roll', 'v_master_mode_cycle_long'],
    nav: ['v_master_mode_cycle_long', 'v_toggle_jump_request', 'v_toggle_qdrive_engagement'],
    salvage: ['v_salvage_focus_fracture'],
    mining: ['v_mining_throttle', 'v_mining_use_consumable1'],
    combat: ['v_weapon_preset_attack'],
    fps: ['attack1']
  });
  expect(result.sharedMiningRoll).toBe(true);
  expect(result.fpsStarmap).toEqual([true, false, false]);
  expect(result.original.specific).toEqual(['scm']);
  expect(result.custom).toEqual({ specific: ['fps', 'combat'], shared: [], customized: true });
  expect(result.total).toBe(10);
});

test('situation tabs compose with filters and persist custom groups without changing exported XML', async ({ page, request }) => {
  await page.locator('#importXml').setInputFiles({ name: 'situations.xml', mimeType: 'application/xml', buffer: Buffer.from(situationsFixture) });
  await page.locator('#bindFilter').selectOption('all');
  await expect(page.locator('.action')).toHaveCount(10);
  await page.locator('[data-situation="mining"]').click();
  await page.locator('#includeShared').uncheck();
  await expect(page.locator('.action')).toHaveCount(2);
  await expect(page.locator('#actions')).toContainText('Mining Throttle');
  await expect(page.locator('#actions')).not.toContainText('Fracture');
  await page.locator('#bindFilter').selectOption('blank');
  await expect(page.locator('.action')).toHaveCount(1);
  await expect(page.locator('#actions')).toContainText('Mining Use Consumable1');
  await page.locator('#bindFilter').selectOption('all');
  await page.locator('#includeShared').check();
  await expect(page.locator('#actions')).toContainText('Roll');
  await expect(page.locator('#actions')).toContainText('Shared control');
  await page.locator('#includeShared').uncheck();
  for (const [id, expected] of [['scm', 2], ['nav', 3], ['salvage', 1], ['combat', 1], ['fps', 1]]) {
    await page.locator(`[data-situation="${id}"]`).click();
    await expect(page.locator('.action')).toHaveCount(expected);
    await expect(page.locator(`[data-situation="${id}"]`)).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(page.locator('#selectedAction h2')).toHaveText('Attack1');
  await page.locator('[data-situation=""]').click();
  await page.locator('#search').fill('unclassified_control');
  await expect(page.locator('.action')).toHaveCount(1);
  await page.locator('.action').click();
  await page.locator('.situation-editor summary').click();
  await page.locator('.situation-choices input[value="mining"]').check();
  await page.locator('.situation-choices input[value="fps"]').check();
  await page.getByRole('button', { name: 'Save situation groups', exact: true }).click();
  await page.locator('#search').fill('');
  await page.locator('[data-situation="mining"]').click();
  await expect(page.locator('.action')).toHaveCount(3);
  await expect(page.locator('#actions')).toContainText('Unclassified Control');
  await page.locator('#save').click();
  await expect(page.locator('#saveStatus')).toContainText('Saved locally');
  const saved = (await (await request.get('/api/workspace')).json()).workspace;
  expect(saved.situationOverrides['["future_map","unclassified_control"]']).toEqual(['mining', 'fps']);
  const unchanged = await page.evaluate(async ({ before, after }) => {
    const { Layout } = await import('/model.js');
    return new Layout(before).xml() === new Layout(after).xml();
  }, { before: situationsFixture, after: saved.xml });
  expect(unchanged).toBe(true);
  await page.reload();
  await page.locator('[data-situation="fps"]').click();
  await page.locator('#includeShared').uncheck();
  await expect(page.locator('.action')).toHaveCount(2);
  await expect(page.locator('#actions')).toContainText('Unclassified Control');
  await page.locator('#export').click();
  await page.locator('#layoutName').fill('filtered-view-full-export');
  await page.locator('#exportForm button[type=submit]').click();
  await expect(page.locator('#message a')).toBeVisible();
  const xml = await (await request.get(await page.locator('#message a').getAttribute('href'))).text();
  expect(xml).toContain('v_mining_throttle');
  expect(xml).toContain('v_salvage_focus_fracture');
  expect(xml).toContain('input="js3_ "');
  expect(xml).toContain('exponent="1.7"');
  expect(xml).not.toContain('situationOverrides');
  const count = await page.evaluate(async xml => { const { Layout } = await import('/model.js'); return new Layout(xml).actions().length; }, xml);
  expect(count).toBe(10);
  await page.locator('#search').fill('unclassified_control'); await page.locator('.action').click();
  await page.locator('.situation-editor summary').click();
  await page.getByRole('button', { name: 'Use suggested groups', exact: true }).click();
  await expect(page.locator('.action')).toHaveCount(0);
  await page.locator('[data-situation=""]').click();
  await expect(page.locator('.action')).toHaveCount(1);
});

test('action-group options follow situation and shared controls, clearing incompatible selections', async ({ page }) => {
  await page.locator('#importXml').setInputFiles({ name: 'groups.xml', mimeType: 'application/xml', buffer: Buffer.from(situationsFixture) });
  await page.locator('#bindFilter').selectOption('all');
  await page.locator('#mapFilter').selectOption('spaceship_weapons');
  await page.locator('[data-situation="mining"]').click();
  await expect(page.locator('#mapFilter')).toHaveValue('');
  expect(await page.locator('#mapFilter option').evaluateAll(nodes => nodes.map(node => node.value))).toEqual(['', 'spaceship_movement', 'spaceship_mining']);
  await expect(page.locator('.action-name').first()).toHaveText('Mining Throttle');
  await page.locator('#mapFilter').selectOption('spaceship_movement');
  await page.locator('#includeShared').uncheck();
  await expect(page.locator('#mapFilter')).toHaveValue('');
  expect(await page.locator('#mapFilter option').evaluateAll(nodes => nodes.map(node => node.value))).toEqual(['', 'spaceship_mining']);
  await page.locator('#mapFilter').selectOption('spaceship_mining');
  await page.locator('[data-situation="fps"]').click();
  await expect(page.locator('#mapFilter')).toHaveValue('');
  expect(await page.locator('#mapFilter option').evaluateAll(nodes => nodes.map(node => node.value))).toEqual(['', 'player']);
  await page.locator('#mapFilter').selectOption('player');
  await page.locator('[data-situation=""]').click();
  await expect(page.locator('#mapFilter')).toHaveValue('player');
  expect(await page.locator('#mapFilter option').evaluateAll(nodes => nodes.map(node => node.value))).toContain('spaceship_weapons');
});

test('FPS restricts inputs to keyboard/mouse, supports graphical assignment and preserves controller XML', async ({ page, request }) => {
  const fpsFixture = situationsFixture.replace(
    '<actionmap name="player"><action name="attack1"><rebind input="kb1_mouse1"/></action></actionmap>',
    `<actionmap name="player">
      <action name="attack1"><rebind input="js1_button1" custom="preserve"/><rebind input="kb1_mouse1" multiTap="2"/><rebind input="mo1_maxis_z"/><rebind input="gp1_button2"/></action>
      <action name="reload"><rebind input="js2_button5"/><rebind input="kb1_ "/></action>
      <action name="controller_only"><rebind input="js3_x"/></action>
    </actionmap>`
  );
  await page.locator('#importXml').setInputFiles({ name: 'fps.xml', mimeType: 'application/xml', buffer: Buffer.from(fpsFixture) });
  await page.locator('#calibrateMode').check();
  await page.locator('#bindFilter').selectOption('device');
  await page.locator('[data-situation="fps"]').click();
  await expect(page.locator('#bindFilter')).toHaveValue('explicit');
  await expect(page.locator('#fpsSurface')).toBeVisible();
  await expect(page.locator('#imageScroll')).not.toBeVisible();
  await expect(page.locator('#slotsButton')).not.toBeVisible();
  await expect(page.locator('#settingsButton')).not.toBeVisible();
  await expect(page.locator('#anchorInspector')).not.toBeVisible();
  await expect(page.locator('#deviceTabs')).toHaveText('Keyboard & mouse only');
  await expect(page.locator('#anchors [data-anchor]')).toHaveCount(0);
  await expect(page.locator('.action')).toHaveCount(1);
  await expect(page.locator('#actions')).not.toContainText('js1_');
  await expect(page.locator('#actions')).not.toContainText('gp1_');
  await expect(page.locator('#selectedAction .binding-row')).toHaveCount(2);
  await expect(page.locator('#selectedAction input[aria-label="Binding 1"]')).toHaveCount(0);
  await expect(page.locator('#selectedAction input[aria-label="Binding 2"]')).toHaveValue('kb1_mouse1');
  await expect(page.locator('#selectedAction input[aria-label="Binding 3"]')).toHaveValue('mo1_maxis_z');
  expect(await page.locator('#knownInputs option').evaluateAll(nodes => nodes.every(node => /^(kb|mo)\d+_/.test(node.value)))).toBe(true);

  await page.locator('#bindingInput').fill('js1_button99');
  await page.getByRole('button', { name: 'Add binding', exact: true }).click();
  await expect(page.locator('#message')).toContainText('FPS accepts keyboard and mouse inputs only');
  const bindingRow = page.locator('#selectedAction .binding-row').first();
  await bindingRow.locator('input').fill('gp1_button99');
  await bindingRow.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(page.locator('#message')).toContainText('FPS accepts keyboard and mouse inputs only');
  await page.getByRole('textbox', { name: 'Device to unbind', exact: true }).fill('js1');
  await page.getByRole('button', { name: 'Unbind device', exact: true }).click();
  await expect(page.locator('#message')).toContainText('FPS accepts keyboard and mouse inputs only');
  await bindingRow.locator('input').fill('kb1_lshift+r');
  await bindingRow.getByRole('button', { name: 'Update', exact: true }).click();
  await page.locator('[data-input="kb1_mouse2"]').click();
  const from = await page.locator('.connector').boundingBox();
  const to = await page.locator('[data-input="kb1_w"]').boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down(); await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 }); await page.mouse.up();
  await expect(page.locator('#selectedAction input[aria-label="Binding 6"]')).toHaveValue('kb1_w');
  await expect(page.locator('#wires path')).toHaveCount(2);
  await page.locator('#bindingInput').fill('mo1_maxis_x');
  await page.getByRole('button', { name: 'Add binding', exact: true }).click();
  await expect(page.locator('#selectedAction input[aria-label="Binding 7"]')).toHaveValue('mo1_maxis_x');
  await page.locator('#bindFilter').selectOption('blank');
  await expect(page.locator('.action')).toHaveCount(1);
  await expect(page.locator('#actions')).toContainText('Reload');
  await page.locator('#bindFilter').selectOption('all');
  await expect(page.locator('.action')).toHaveCount(3);
  await expect(page.locator('#actions')).toContainText('No explicit keyboard/mouse input');
  await page.locator('#search').fill('js3_x');
  await expect(page.locator('.action')).toHaveCount(0);
  await page.locator('#search').fill('');
  await page.locator('#export').click();
  await page.locator('#layoutName').fill('fps-preservation');
  await page.locator('#exportForm button[type=submit]').click();
  await expect(page.locator('#message a')).toBeVisible();
  const xml = await (await request.get(await page.locator('#message a').getAttribute('href'))).text();
  expect(xml).toContain('input="js1_button1" custom="preserve"');
  expect(xml).toContain('input="gp1_button2"');
  expect(xml).toContain('input="kb1_lshift+r" multiTap="2"');
  expect(xml).toContain('input="kb1_mouse2"');
  expect(xml).toContain('input="kb1_w"');
  expect(xml).toContain('input="mo1_maxis_x"');
  expect(xml).toContain('input="js2_button5"');
  expect(xml).not.toContain('button99');
  await page.locator('[data-situation=""]').click();
  await expect(page.locator('#imageScroll')).toBeVisible();
  await expect(page.locator('#fpsSurface')).not.toBeVisible();
  await expect(page.locator('#slotsButton')).toBeVisible();
  await expect(page.locator('#selectedAction input[aria-label="Binding 1"]')).toHaveValue('js1_button1');
});

test('controller pictures show bound actions per anchor, follow situation filters and live edits', async ({ page }) => {
  await page.evaluate(() => localStorage.removeItem('sc-show-bound'));
  await page.reload();
  // The file input exists before the editor module (which awaits its device profiles) attaches its listeners.
  await expect(page.locator('#saveStatus')).not.toContainText('Starting');
  await page.locator('#importXml').setInputFiles({ name: 'situations.xml', mimeType: 'application/xml', buffer: Buffer.from(situationsFixture) });
  await expect(page.locator('#sourceName')).toHaveText('situations.xml');
  await expect(page.locator('#showBound')).toBeChecked();
  const anchor = page.locator('.anchor').first();
  await anchor.dblclick();
  await page.locator('#anchorInput').fill('js1_button14');
  await page.locator('#anchorEvidence').fill('Test-only mapping');
  await page.locator('#anchorConfirmed').check();
  await page.locator('#mappingForm button[type=submit]').click();
  const anchorId = await anchor.getAttribute('data-anchor');
  const callout = page.locator(`#callouts .callout[data-callout="${anchorId}"]`);
  await expect(callout).toBeVisible();
  await expect(callout).toContainText(/jump request/i);
  await expect(callout).toContainText(/qdrive engagement/i);
  await expect(anchor).toHaveAttribute('title', /bound actions:[\s\S]*Jump Request/i);
  await page.locator('[data-situation="scm"]').click();
  await page.locator('#includeShared').uncheck();
  await expect(callout).toHaveCount(0);
  await expect(anchor).toHaveAttribute('title', /No explicit SCM/i);
  await page.locator('[data-situation="nav"]').click();
  await expect(callout.locator('.callout-action')).toHaveCount(2);
  await page.locator('[data-situation=""]').click();
  await page.locator('#bindFilter').selectOption('all');
  await page.locator('#search').fill('v_weapon_preset_attack');
  await page.locator('.action').first().click();
  const from = await page.locator('.action .connector').first().boundingBox();
  const to = await anchor.boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(callout.locator('.callout-action')).toHaveCount(3);
  await expect(callout.locator('.callout-action.active')).toContainText(/preset attack/i);
  await page.locator('#showBound').uncheck();
  await expect(callout).toBeHidden();
  await page.locator('#save').click();
  await expect(page.locator('#saveStatus')).toContainText('Saved locally');
  await page.reload();
  await expect(page.locator('#showBound')).not.toBeChecked();
  await expect(page.locator('#callouts .callout').first()).toBeHidden();
  await page.locator('#showBound').check();
  await expect(page.locator('#callouts .callout').first()).toBeVisible();
});
