import { test, expect } from '@playwright/test';

const orion = 'Orion {BEA84098-0000-0000-0000-504944564944}';
const fixture = `<ActionMaps version="1" optionsVersion="2" rebindVersion="2" profileName="viewer-test">
 <options type="joystick" instance="1" Product="${orion}"/>
 <options type="joystick" instance="4" Product="${orion}"/>
 <options type="joystick" instance="2" Product="WINWING Orion Throttle Base II + F15EX HANDLE L + F15EX HANDLE R {BD644098-0000-0000-0000-504944564944}"/>
 <options type="joystick" instance="3" Product="MFD1-R {BEE24098-0000-0000-0000-504944564944}"/>
 <actionmap name="spaceship_movement">
  <action name="v_master_mode_cycle_long"><rebind input="js1_button20" activationMode="delayed_press"/></action>
  <action name="v_toggle_jump_request"><rebind input="js1_button14"/></action>
  <action name="v_roll"><rebind input="js1_x"/></action>
  <action name="v_strafe_up"><rebind input="js1_hat1_up"/></action>
  <action name="v_throttle_abs"><rebind input="js2_slider1"/></action>
 </actionmap>
 <actionmap name="seat_general"><action name="v_operator_mode_cycle_forward"><rebind input="js1_button20"/></action></actionmap>
 <actionmap name="spaceship_quantum"><action name="v_toggle_qdrive_engagement"><rebind input="js1_button14"/></action></actionmap>
 <actionmap name="spaceship_weapons"><action name="v_attack1"><rebind input="js1_ "/><rebind input="js4_button1"/></action></actionmap>
 <actionmap name="spaceship_mining"><action name="v_toggle_mining_laser_fire"><rebind input="js13_button5"/></action></actionmap>
 <unknown setting="preserve"/>
</ActionMaps>`;

const pad = (index, vendor, product, name, buttons = 32) => ({
  index, connected: true, id: `${name} (Vendor: ${vendor} Product: ${product})`,
  buttons: Array.from({ length: buttons }, () => ({ pressed: false, value: 0 })),
  axes: [0, 0, 0, 0, 0, 0, -1, 0, 0, 1.2857]
});
const pads = [
  pad(0, '4098', 'bea8', 'WINWING Orion Joystick Base 2'),
  pad(1, '4098', 'bea8', 'WINWING Orion Joystick Base 2'),
  pad(2, '4098', 'bd64', 'WINWING Orion Throttle Base II', 128),
  pad(3, '4098', 'bee1', 'WINWING MFD1-L')
];

async function setPad(page, index, change) {
  await page.evaluate(([index, change]) => {
    const target = window.__pads[index];
    for (const [button, pressed] of Object.entries(change.buttons || {})) target.buttons[button] = { pressed, value: pressed ? 1 : 0 };
    for (const [axis, value] of Object.entries(change.axes || {})) target.axes[axis] = value;
  }, [index, change]);
}
async function press(page, index, button) {
  await setPad(page, index, { buttons: { [button]: true } });
  await expect(page.locator('#panel h2')).toHaveText(`Button ${button + 1}`);
  await setPad(page, index, { buttons: { [button]: false } });
}

test.beforeEach(async ({ page, request }) => {
  const { revision } = await (await request.get('/api/workspace')).json();
  expect((await request.put('/api/workspace', { data: { revision, workspace: { version: 1, xml: fixture, anchors: [], source: 'viewer-test.xml' } } })).ok()).toBe(true);
  expect((await request.put('/api/viewer-preferences', { data: { version: 1, source: 'workspace', pads: {}, inputs: {}, markers: {} } })).ok()).toBe(true);
  await page.addInitScript(pads => {
    window.__pads = pads;
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => window.__pads.map(item => item && structuredClone(item)) });
  }, pads);
  await page.goto('/');
  await expect(page.locator('#sourceInfo')).toContainText('Editor project');
  await expect(page.locator('#panel h2')).toHaveText('Press a button or move an axis');
});

test('pressing a button switches to its controller and lists every bound action by situation', async ({ page }) => {
  await page.locator('[data-device=icp]').click();
  await press(page, 0, 19);
  await expect(page.locator('[data-device=orion]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#deviceImage')).toHaveAttribute('src', /orion/);
  await expect(page.locator('.sc-input')).toHaveAttribute('data-input', 'js1_button20');
  await expect(page.locator('.slot-select option:checked')).toHaveText('Auto · js1 (likely)');
  await expect(page.locator('.sc-input code')).toHaveText('_button20');
  await expect(page.locator('.sc-input .badge')).toContainText('Likely slot');
  await expect(page.locator('.bound h3')).toHaveText('2 bound actions');
  await expect(page.locator('.group-scm li')).toHaveCount(2);
  await expect(page.locator('.group-scm')).toContainText('delayed press');
  await expect(page.locator('.slot-select optgroup').first().locator('option')).toHaveText([
    'js1 · Orion 2 / F-16 · 2 actions here', 'js4 · Orion 2 / F-16 · 0 actions here']);
  await expect(page.locator('.slot-select option[value=js6]')).toHaveText('js6 · not in profile · 0 actions here');
  await expect(page.locator('.slot-select option[value=js16]')).toHaveCount(1);
  await expect(page.locator('#padStatus')).toContainText('Orion 2 / F-16 ×2');
  await expect(page.locator('#recent .chip')).toHaveText(['Orion 2 / F-16 · Button 20']);

  // The second identical interface is a different physical key; per-token likelihood picks js4 for its bound button.
  await press(page, 1, 0);
  await expect(page.locator('.sc-input')).toHaveAttribute('data-input', 'js4_button1');
  await expect(page.locator('.group-combat li')).toHaveCount(1);
  await expect(page.locator('#panel')).toContainText('Ship combat');
});

test('the jsN dropdown re-slots every control of a controller, and unresolved slots, axes and hats resolve', async ({ page, request }) => {
  await press(page, 0, 0);
  await expect(page.locator('.sc-input')).toHaveAttribute('data-input', 'js4_button1');
  await page.locator('.slot-select').selectOption('js1');
  await expect(page.locator('.sc-input .badge')).toHaveText('Slot chosen by you');
  await expect(page.locator('.empty')).toHaveText('Nothing is explicitly bound to js1_button1 in this profile.');
  expect((await (await request.get('/api/viewer-preferences')).json()).pads).toEqual({ '4098:bea8|b32|a10|#0': 'js1' });

  // The choice covers the whole interface: another button on it follows without asking again.
  await press(page, 0, 19);
  await expect(page.locator('.sc-input')).toHaveAttribute('data-input', 'js1_button20');
  await expect(page.locator('.slot-select')).toHaveValue('js1');
  await page.locator('.slot-select').selectOption('js4');
  await expect(page.locator('.empty')).toHaveText('Nothing is explicitly bound to js4_button20 in this profile.');
  await page.reload();
  await press(page, 0, 19);
  await expect(page.locator('.sc-input')).toHaveAttribute('data-input', 'js4_button20');
  await page.locator('.slot-select').selectOption('');
  await expect(page.locator('.sc-input')).toHaveAttribute('data-input', 'js1_button20');
  expect((await (await request.get('/api/viewer-preferences')).json()).pads).toEqual({});

  // MFD1-L has no slot identity in this profile: never guess; list unidentified referenced slots.
  await press(page, 3, 4);
  await expect(page.locator('[data-device=mfd-l]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.sc-input')).toHaveAttribute('data-input', '');
  await expect(page.locator('.slot-select option:checked')).toHaveText('Choose jsN…');
  await expect(page.locator('.press-head .warn-text')).toContainText('No slot in this profile reports this controller');
  await expect(page.locator('.slot-select option[value=js13]')).toHaveText('js13 · no device identity · 1 action here');
  await page.locator('.slot-select').selectOption('js13');
  await expect(page.locator('.group-mining')).toContainText('Toggle Mining Laser Fire');

  await setPad(page, 2, { axes: { 6: 1 } });
  await expect(page.locator('#panel h2')).toHaveText('Axis SLIDER1');
  await expect(page.locator('.sc-input')).toHaveAttribute('data-input', 'js2_slider1');
  await expect(page.locator('.sc-input .badge')).toHaveText('Slot matched by product ID');
  await expect(page.locator('[data-device=orion-throttle]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.bound li')).toHaveCount(1);

  await setPad(page, 0, { axes: { 9: -1 } });
  await expect(page.locator('#panel h2')).toHaveText('Hat up');
  await expect(page.locator('.sc-input')).toHaveAttribute('data-input', 'js1_hat1_up');
  await expect(page.locator('.bound li')).toHaveCount(1);
  await setPad(page, 0, { axes: { 9: 1.2857, 0: .9 } });
  await expect(page.locator('#panel h2')).toHaveText('Axis X');
  await expect(page.locator('.sc-input')).toHaveAttribute('data-input', 'js1_x');
});

test('older input corrections give way to the dropdown; photo markers persist; the source can switch', async ({ page, request }) => {
  const key = '4098:bea8|b32|a10|#0|button|5';
  expect((await request.put('/api/viewer-preferences', { data: { version: 1, source: 'workspace', pads: {}, inputs: { [key]: 'js1_button14' }, markers: {} } })).ok()).toBe(true);
  await page.reload();
  await press(page, 0, 5);
  await expect(page.locator('.sc-input .badge')).toHaveText('SC input set by you');
  await expect(page.locator('.sc-input code')).toHaveText('js1_button14');
  await expect(page.locator('.group-nav li')).toHaveCount(2);
  await page.locator('.press-head .link', { hasText: 'Remove old input correction' }).click();
  await expect(page.locator('.slot-select')).toBeVisible();
  await expect(page.locator('.sc-input')).toHaveAttribute('data-input', '');
  await page.locator('.slot-select').selectOption('js1');
  await expect(page.locator('.sc-input')).toHaveAttribute('data-input', 'js1_button6');

  await page.locator('.tools button', { hasText: 'Mark on photo' }).click();
  await expect(page.locator('#placeHint')).toBeVisible();
  const box = await page.locator('#deviceImage').boundingBox();
  await page.mouse.click(box.x + box.width * .4, box.y + box.height * .3);
  await expect(page.locator('.marker.current')).toHaveCount(1);
  await expect(page.locator('.marker-tag')).toHaveText('Button 6 · 0 actions');
  const prefs = await (await request.get('/api/viewer-preferences')).json();
  expect(prefs.inputs).toEqual({});
  const marker = prefs.markers[key];
  expect(marker).toMatchObject({ device: 'orion', view: 0 });
  expect(Math.abs(marker.x - 40)).toBeLessThan(.3);
  expect(Math.abs(marker.y - 30)).toBeLessThan(.3);

  await page.reload();
  await page.locator('.marker').click();
  await expect(page.locator('#panel h2')).toHaveText('Button 6');
  await expect(page.locator('.sc-input')).toHaveAttribute('data-input', 'js1_button6');

  await page.locator('#source').selectOption({ index: 0 });
  await expect(page.locator('#sourceInfo')).not.toContainText('Editor project');
  expect((await (await request.get('/api/viewer-preferences')).json()).source).toBe('active');

  const { workspace } = await (await request.get('/api/workspace')).json();
  expect(workspace.xml).toBe(fixture);
});

test('controls calibrated in the old editor are highlighted on the photo without extra setup', async ({ page, request }) => {
  const { revision } = await (await request.get('/api/workspace')).json();
  const anchors = [{ id: 'orion-thumb', device: 'orion', view: 1, name: 'Thumb button', x: 50, y: 20, kind: 'button', input: 'js1_button20', evidence: 'test' }];
  expect((await request.put('/api/workspace', { data: { revision, workspace: { version: 1, xml: fixture, anchors, source: 'viewer-test.xml' } } })).ok()).toBe(true);
  await page.reload();
  await expect(page.locator('#sourceInfo')).toContainText('Editor project');
  await press(page, 0, 19);
  await expect(page.locator('.view-tab').nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.marker.calibrated .marker-tag')).toHaveText('Thumb button · 2 actions');
  await expect(page.locator('.tools')).toContainText('old-editor calibration (Thumb button)');
  await press(page, 1, 0);
  await expect(page.locator('.marker.calibrated')).toHaveCount(0);
});

test('a pressed control is shown on the photo: link it to a spot once, then it lights up while held', async ({ page, request }) => {
  await press(page, 0, 2);
  await expect(page.locator('.press-banner')).toContainText('Pressed Button 3');
  await expect(page.locator('.tools')).toContainText('Not on the photo yet');
  await expect(page.locator('.spot[data-spot="orion-0"]')).toHaveAttribute('title', 'Weapon release: this is Button 3');
  await expect(page.locator('.spot', { hasText: 'Stick lateral travel' })).toHaveCount(0);
  await page.locator('.spot[data-spot="orion-0"]').click();
  await expect(page.locator('.press-banner')).toHaveCount(0);
  await expect(page.locator('.marker.current .marker-tag')).toHaveText('Weapon release · Button 3 · 0 actions');
  const key = '4098:bea8|b32|a10|#0|button|2';
  expect((await (await request.get('/api/viewer-preferences')).json()).markers[key]).toEqual({ device: 'orion', view: 0, x: 48, y: 5, spot: 'orion-0' });

  await page.reload();
  await setPad(page, 0, { buttons: { 2: true } });
  await expect(page.locator(`.marker.current.held[data-key="${key}"]`)).toHaveCount(1);
  await setPad(page, 0, { buttons: { 2: false } });
  await expect(page.locator('.marker.held')).toHaveCount(0);

  await press(page, 1, 2);
  await expect(page.locator('.spot[data-spot="orion-0"]')).toHaveCount(0);
  await setPad(page, 2, { axes: { 0: 1 } });
  await expect(page.locator('#panel h2')).toHaveText('Axis X');
  await expect(page.locator('.device-tab[data-device="orion-throttle"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#deviceImage')).toHaveAttribute('src', '/assets/orion-throttle-1.png');
  await expect(page.locator('.spot', { hasText: 'Left throttle lever' })).toHaveCount(1);
  await expect(page.locator('.spot', { hasText: 'JETT' })).toHaveCount(0);
  await page.locator('.spot', { hasText: 'Left throttle lever' }).click();
  await expect(page.locator('.marker.current .marker-tag')).toContainText('Left throttle lever');
  expect((await (await request.get('/api/viewer-preferences')).json()).markers['4098:bd64|b128|a10|#0|axis|0'])
    .toMatchObject({ device: 'orion-throttle', view: 0, spot: 'orion-throttle-left-lever' });

  // The grip views have no named spots: click where the control is.
  await press(page, 2, 70);
  await page.locator('.view-tab').nth(1).click();
  await expect(page.locator('#deviceImage')).toHaveAttribute('src', '/assets/orion-throttle-2.png');
  await expect(page.locator('.spot')).toHaveCount(0);
  const box = await page.locator('#deviceImage').boundingBox();
  await page.mouse.click(box.x + box.width * .3, box.y + box.height * .4);
  await expect(page.locator('.marker.current')).toHaveCount(1);
  expect((await (await request.get('/api/viewer-preferences')).json()).markers['4098:bd64|b128|a10|#0|button|70']).toMatchObject({ device: 'orion-throttle', view: 1 });
  expect((await request.put('/api/viewer-preferences', { data: { version: 1, source: 'active', pads: {}, inputs: {}, markers: { [key]: { device: 'orion', view: 0, x: 1, y: 1, spot: 'x"/>' } } } })).status()).toBe(400);
});

test('controllers beyond the browser limit are read directly from HID: the throttle and every interface of the MFDs', async ({ page }) => {
  const device = (i, name, vid, pid, collection, axes = [], hat = false) => ({ i, name, vid, pid, usage: 4, buttons: pid === 'bd64' ? 128 : 32, axes, hat, collection });
  const list = [
    device(0, 'WINWING Orion Joystick Base 2 + ZAXIS + JGRIP-F16', '4098', 'bea8', 1, [0, 1, 2, 3, 4, 5, 6], true),
    ...[1, 2, 3, 4].map(n => device(n, 'WINWING MFD1-L', '4098', 'bee1', n, n === 1 ? [6] : [])),
    ...[1, 2, 3, 4].map(n => device(4 + n, 'WINWING MFD1-R', '4098', 'bee2', n)),
    device(9, 'WINWING Orion Throttle Base II + F15EX HANDLE L + F15EX HANDLE R', '4098', 'bd64', 0, [0, 1, 2, 3, 4, 5, 6, 7])
  ];
  const rest = [0, 0, 0, 0, 0, 0, 0, 0];
  const state = (i, b = [], h = -1) => ({ t: 's', i, b, a: rest, h });
  const steps = [
    [{ t: 'devices', list }, state(0, [2]), state(1), state(2), state(5, [15]), state(9)],
    [state(2, [5])],
    [state(9, [100])]
  ];
  let request = 0;
  await page.route('**/api/hid/stream', route => {
    const messages = steps[Math.min(request++, steps.length - 1)];
    route.fulfill({ status: 200, headers: { 'Content-Type': 'text/event-stream' }, body: `retry: 300\n\n${messages.map(message => `data: ${JSON.stringify(message)}\n\n`).join('')}` });
  });
  await page.reload();
  await expect(page.locator('#padStatus')).toContainText('Reading directly (all interfaces)');
  await expect(page.locator('#padStatus')).toContainText('MFD1-L ×4');
  await expect(page.locator('#padStatus')).toContainText('MFD1-R ×4');
  await expect(page.locator('#padStatus')).toContainText('Orion 2 Throttle / StrikeAce EX II');
  for (const id of ['orion-throttle', 'mfd-l', 'mfd-r', 'orion']) await expect(page.locator(`.device-tab[data-device="${id}"]`)).toHaveClass(/connected/);

  // MFD1-L interface 2, button 5 (HID button usage 5 = SC button5), then throttle button 100. A switch already on at load is not a press.
  await expect(page.locator('#recent .chip')).toHaveText(['Orion 2 Throttle / StrikeAce EX II · Button 100', 'MFD1-L · Button 5']);
  await expect(page.locator('.device-tab[data-device="orion-throttle"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#recent .chip', { hasText: 'MFD1-L · Button 5' }).click();
  await expect(page.locator('#panel h2')).toHaveText('Button 5');
  await expect(page.locator('#panel .eyebrow').first()).toHaveText('MFD1-L · interface 2 of 4');
  await expect(page.locator('.device-tab[data-device="mfd-l"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.sc-input code')).toHaveText('_button5');
});

test('invalid viewer preferences are rejected and legacy reference pages still open', async ({ page, request }) => {
  expect((await request.put('/api/viewer-preferences', { data: { version: 1, source: 'active', pads: { x: 'js1' }, inputs: {}, markers: {} } })).status()).toBe(400);
  expect((await request.put('/api/viewer-preferences', { data: { version: 1, source: 'active', pads: {}, inputs: { '4098:bea8|b32|a10|#0|button|5': 'js1_button1"/>' }, markers: {} } })).status()).toBe(400);
  await page.locator('.menu summary').click();
  await page.locator('.menu a', { hasText: 'Old control inspector' }).click();
  await expect(page).toHaveURL(/\/legacy\/controls\.html$/);
  await expect(page.locator('h1')).toBeVisible();
  // The bindings editor moved out of the reference pages; the old address forwards to it.
  await page.goto('/legacy/editor.html');
  await expect(page).toHaveURL(/:\d+\/editor\.html$/);
  await expect(page.locator('h1')).toHaveText('Bindings editor');
  await expect(page.locator('#saveStatus')).not.toContainText('Starting');
});

test('exported layouts can be imported and compared with the bindings source for the pressed control', async ({ page, request }) => {
  const header = products => products.map(([instance, product]) => `<options type="joystick" instance="${instance}" Product="${product}"/>`).join('');
  const layoutA = `<ActionMaps version="1" optionsVersion="2" rebindVersion="2" profileName="old">${header([[1, orion], [4, orion]])}
 <actionmap name="seat_general"><action name="v_operator_mode_cycle_forward"><rebind input="js1_button20"/></action></actionmap>
 <actionmap name="spaceship_targeting"><action name="v_target_cycle_all_fwd"><rebind input="js1_button20"/></action></actionmap>
</ActionMaps>`;
  // Friend's export numbers the Orion as js5; the comparison follows the product, not the jsN.
  const layoutB = `<ActionMaps version="1" optionsVersion="2" rebindVersion="2" profileName="friend">${header([[5, orion], [2, 'WINWING Orion Throttle Base II + F15EX HANDLE L + F15EX HANDLE R {BD644098-0000-0000-0000-504944564944}']])}
 <actionmap name="spaceship_movement"><action name="v_master_mode_cycle_long"><rebind input="js5_button20" activationMode="double_tap"/></action></actionmap>
 <actionmap name="seat_general"><action name="v_operator_mode_cycle_forward"><rebind input="js5_button20"/></action></actionmap>
 <actionmap name="spaceship_weapons"><action name="v_attack1"><rebind input="js1_button20"/></action></actionmap>
</ActionMaps>`;
  const { mkdir, writeFile } = await import('node:fs/promises');
  const mappings = (await import('node:path')).resolve('test-results', 'mappings');
  await mkdir(mappings, { recursive: true });
  await writeFile(`${mappings}/layout_old_exported.xml`, layoutA);
  await page.reload();
  await expect(page.locator('#compareA option[value="mappings:layout_old_exported.xml"]')).toHaveText(/^A: old · /);
  await page.locator('#compareA').selectOption('mappings:layout_old_exported.xml');
  await page.locator('#importFile').setInputFiles({ name: 'layout_friend_exported.xml', mimeType: 'text/xml', buffer: Buffer.from(layoutB) });
  await expect(page.locator('#compareB option:checked')).toHaveText(/^B: friend · /);
  await expect(page.locator('#compareB optgroup[label="Imported into this tool"] option', { hasText: 'friend' })).toHaveCount(1);

  await press(page, 0, 19);
  const head = page.locator('.compare thead th');
  await expect(head.nth(1)).toContainText('Project');
  await expect(head.nth(1).locator('code')).toHaveText('js1_button20');
  await expect(head.nth(2)).toContainText('A · old');
  await expect(head.nth(2).locator('code')).toHaveText('js1_button20');
  await expect(head.nth(3)).toContainText('B · friend');
  await expect(head.nth(3).locator('code')).toHaveText('js5_button20');
  await expect(head.nth(3)).toContainText('js5 here: the only slot with this product');
  await expect(page.locator('.compare h3')).toHaveText('3 actions across 3 layouts · 2 differ');
  const row = name => page.locator(`.compare tr[data-action="${name}"] td`);
  await expect(row('spaceship_movement/v_master_mode_cycle_long')).toHaveText(['Master Mode Cycle Long' + 'Spaceship movement', '✓ delayed press', '—', '✓ double tap']);
  await expect(row('seat_general/v_operator_mode_cycle_forward')).toHaveText(['Operator Mode Cycle Forward' + 'Seat general', '✓', '✓', '✓']);
  await expect(row('spaceship_targeting/v_target_cycle_all_fwd')).toHaveText(['Target Cycle All Fwd' + 'Spaceship targeting', '—', '✓', '—']);
  await expect(page.locator('.compare tr.differs')).toHaveCount(2);
  await expect(page.locator('.compare tr[data-action="spaceship_weapons/v_attack1"]')).toHaveCount(0);

  // Choices persist; clearing A leaves the two-way comparison.
  await page.reload();
  await expect(page.locator('#compareA')).toHaveValue('mappings:layout_old_exported.xml');
  await page.locator('#compareA').selectOption('');
  await press(page, 0, 19);
  await expect(page.locator('.compare thead th')).toHaveCount(3);
  await expect(page.locator('.compare h3')).toHaveText('2 actions across 2 layouts · 1 differs');

  // Only listed folder files and imported references can be read; nothing outside those folders.
  expect((await request.get('/api/layouts/xml?id=' + encodeURIComponent('mappings:..\\..\\workspace.json.xml'))).status()).toBe(400);
  expect((await request.get('/api/layouts/xml?id=mappings:layout_missing.xml')).status()).toBe(404);
  expect((await request.put('/api/viewer-preferences', { data: { version: 1, source: 'active', pads: {}, inputs: {}, markers: {}, compare: ['mappings:../x.xml', ''] } })).status()).toBe(400);
});

test('the main window only shows bindings; the bindings editor opens in its own window', async ({ page, request }) => {
  await press(page, 0, 19);
  await expect(page.locator('.bound h3')).toHaveText('2 bound actions');
  await expect(page.locator('.resort, .resort-select')).toHaveCount(0);
  await expect(page.getByText('Save project as new layout XML')).toHaveCount(0);

  const [editor] = await Promise.all([page.waitForEvent('popup'), page.locator('#openEditor').click()]);
  await expect(editor).toHaveURL(/\/editor\.html$/);
  await expect(editor.locator('h1')).toHaveText('Bindings editor');
  await expect(editor.locator('#saveStatus')).not.toContainText('Starting');
  // A second click brings the same window back instead of opening another.
  let extra = false;
  page.once('popup', () => { extra = true; });
  await page.locator('#openEditor').click();
  expect(extra).toBe(false);

  // A project change made in the editor shows when the main window is focused again.
  const { revision, workspace } = await (await request.get('/api/workspace')).json();
  const changed = workspace.xml.replace('<rebind input="js1_button20" activationMode="delayed_press"/>', '');
  expect((await request.put('/api/workspace', { data: { revision, workspace: { ...workspace, xml: changed } } })).ok()).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await press(page, 0, 19);
  await expect(page.locator('.bound h3')).toHaveText('1 bound action');
  await editor.close();
});

test('the bindings editor resorts two jsN slots like pp_resortdevices, with undo', async ({ page, request }) => {
  const xml = fixture.replace(`<options type="joystick" instance="1" Product="${orion}"/>`,
    `<options type="joystick" instance="1" Product="${orion}"><flight_move_roll invert="1"/></options>`);
  const { revision } = await (await request.get('/api/workspace')).json();
  expect((await request.put('/api/workspace', { data: { revision, workspace: { version: 1, xml, anchors: [], source: 'viewer-test.xml' } } })).ok()).toBe(true);
  await page.goto('/editor.html');
  await expect(page.locator('#saveStatus')).not.toContainText('Starting');
  await page.locator('#slotsButton').click();
  const js1 = page.locator('#slotList .slot').filter({ has: page.locator('strong', { hasText: /^js1 · / }) });
  await js1.getByLabel('Swap js1 with').selectOption('4');
  await expect(js1.locator('.resort-command')).toHaveText('pp_resortdevices joystick 1 4');
  await js1.getByRole('button', { name: 'Swap', exact: true }).click();
  await expect(page.locator('#message')).toContainText('Swapped js1 ⇄ js4 in the project: 7 inputs js1→js4, 1 js4→js1, 1 axis settings');
  await expect(page.locator('#resortHistory')).toContainText('Swaps in this project, in order: pp_resortdevices joystick 1 4');
  await page.locator('#slotsDialog [data-close]').click();
  await page.locator('#save').click();
  await expect(page.locator('#saveStatus')).toContainText('Saved locally');

  // The device stays js1 and now does what js4 did; js1's old bindings, blank included, are on js4.
  const saved = (await (await request.get('/api/workspace')).json()).workspace;
  expect(saved.resorts).toEqual([[1, 4]]);
  for (const text of ['js4_button20', 'js4_hat1_up', '<rebind input="js4_ "/>', '<rebind input="js1_button1"/>', 'js13_button5', 'js2_slider1', '<unknown setting="preserve"/>',
    `<options type="joystick" instance="4" Product="${orion}"><flight_move_roll invert="1"/></options>`]) expect(saved.xml).toContain(text);
  expect(saved.xml).toMatch(new RegExp(`<options type="joystick" instance="1" Product="${orion.replace(/[{}]/g, '\$&')}"\s*/>`));
  expect(saved.xml).not.toContain('js1_button20');

  // Undo restores every input and the axis settings.
  await page.locator('#undo').click();
  await page.locator('#save').click();
  await expect(page.locator('#saveStatus')).toContainText('Saved locally');
  const back = (await (await request.get('/api/workspace')).json()).workspace;
  const inputs = source => [...source.matchAll(/input="([^"]*)"/g)].map(match => match[1]);
  expect(inputs(back.xml)).toEqual(inputs(xml));
  expect(back.xml).toContain(`<options type="joystick" instance="1" Product="${orion}"><flight_move_roll invert="1"/></options>`);
  expect(back.resorts ?? []).toEqual([]);
});

test('action search lists bindings with their controller and lights them up on the photos', async ({ page, request }) => {
  const { revision } = await (await request.get('/api/workspace')).json();
  const anchors = [{ id: 'old-lever', device: 'orion-throttle', view: 0, name: 'Left lever', x: 30, y: 60, kind: 'axis', input: 'js2_slider1', evidence: 'test' }];
  expect((await request.put('/api/workspace', { data: { revision, workspace: { version: 1, xml: fixture, anchors, source: 'viewer-test.xml' } } })).ok()).toBe(true);
  const key = '4098:bea8|b32|a10|#0|button|13';
  expect((await request.put('/api/viewer-preferences', { data: { version: 1, source: 'workspace', pads: {}, inputs: {}, markers: { [key]: { device: 'orion', view: 0, x: 40, y: 40 } } } })).ok()).toBe(true);
  await page.reload();
  await expect(page.locator('#sourceInfo')).toContainText('Editor project');
  await page.locator('[data-device=icp]').click();

  await page.keyboard.press('/');
  await expect(page.locator('#actionSearch')).toBeFocused();
  await page.keyboard.type('quantum');
  await expect(page.locator('#panel h2')).toHaveText('1 action matches “quantum”');
  await expect(page.locator('.result-bind')).toHaveText(/Orion 2 \/ F-16\s*js1_button14/);
  await expect(page.locator('.result-bind')).toHaveClass(/located/);
  await expect(page.locator('[data-device=orion] .hit-count')).toHaveText('1');
  await expect(page.locator('[data-device=orion-throttle] .hit-count')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-device=orion]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator(`.marker.found.focus[data-key="${key}"] .marker-tag`)).toHaveText('Toggle Qdrive Engagement · js1_button14');

  // Old-editor calibrations count as places on the photo too.
  await page.locator('#actionSearch').fill('throttle abs');
  await expect(page.locator('.result-bind')).toHaveText(/Orion 2 Throttle \/ StrikeAce EX II\s*js2_slider1/);
  await page.locator('.result-bind').click();
  await expect(page.locator('[data-device=orion-throttle]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.marker.found.calibrated.focus .marker-tag')).toHaveText('Throttle Abs · js2_slider1');

  // Inputs with no place on a photo or no known controller are still listed.
  await page.locator('#actionSearch').fill('mining');
  await expect(page.locator('.result-bind')).toHaveText(/js13 \(no device identity\)\s*js13_button5/);
  await expect(page.locator('.result-bind')).not.toHaveClass(/located/);
  await page.locator('#actionSearch').fill('attack');
  await expect(page.locator('.result-bind')).toHaveCount(1);
  await page.locator('#actionSearch').fill('zzz nothing');
  await expect(page.locator('#panel h2')).toHaveText('No action matches “zzz nothing”');

  await page.keyboard.press('Escape');
  await expect(page.locator('#actionSearch')).toHaveValue('');
  await expect(page.locator('#panel h2')).toHaveText('Press a button or move an axis');
  await page.locator('#actionSearch').fill('quantum');
  await press(page, 0, 19);
  await expect(page.locator('#actionSearch')).toHaveValue('');
  await expect(page.locator('.marker.found')).toHaveCount(0);
});
