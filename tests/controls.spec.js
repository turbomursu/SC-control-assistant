import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const stick = 'Stick {BEA84098-0000-0000-0000-504944564944}';
const throttle = 'WINWING Orion Throttle Base II + F15EX HANDLE L + F15EX HANDLE R {BD644098-0000-0000-0000-504944564944}';
const current = `<ActionMaps version="1" profileName="control-test">
 <options type="joystick" instance="1" Product="${stick}"><pitch invert="1" exponent="1.7"/></options>
 <options type="joystick" instance="4" Product="${stick}"/>
 <options type="joystick" instance="2" Product="${throttle}"/>
 <actionmap name="spaceship_movement">
  <action name="v_test_master_mode"><rebind input="js1_button20"/></action>
  <action name="v_test_target"><rebind input="js1_ " custom="keep"/><rebind input="js4_ "/></action>
  <action name="v_test_other_button"><rebind input="js4_ "/></action>
  <action name="v_test_roll"><rebind input="js1_x"/></action>
  <action name="v_test_yaw"><rebind input="js4_ "/></action>
  <action name="v_test_throttle"><rebind input="js2_slider1"/></action>
  <action name="v_test_limiter"><rebind input="js4_ "/></action>
  <action name="v_test_unknown_slot"><rebind input="js13_button1"/><rebind input="js14_ "/></action>
 </actionmap>
 <actionmap name="seat_general"><action name="v_test_operator_mode"><rebind input="js1_button20"/></action></actionmap>
 <actionmap name="player"><action name="test_fps"><rebind input="kb1_z"/></action><action name="test_fps_candidate"><rebind input="kb1_ "/></action></actionmap>
 <unknown setting="preserve"/>
</ActionMaps>`;
const reference = `<ActionMaps version="1" profileName="reference">
 <options type="joystick" instance="1" Product="Different stick {11111111-0000-0000-0000-504944564944}"/>
 <options type="joystick" instance="7" Product="${stick}"/>
 <options type="joystick" instance="8" Product="${stick}"/>
 <options type="joystick" instance="9" Product="${throttle}"/>
 <actionmap name="spaceship_movement">
  <action name="v_test_target"><rebind input="js7_button20"/></action>
  <action name="v_test_other_button"><rebind input="js1_button20"/></action>
  <action name="v_test_yaw"><rebind input="js7_x"/></action>
  <action name="v_test_limiter"><rebind input="js9_slider1"/></action>
  <action name="v_test_master_mode"><rebind input="js7_button20"/></action>
  <action name="removed_from_live"><rebind input="js7_button20"/></action>
 </actionmap>
 <actionmap name="player"><action name="test_fps_candidate"><rebind input="kb1_z"/><rebind input="js7_button20"/></action></actionmap>
</ActionMaps>`;

test.beforeEach(async ({ page }) => {
  page.on('dialog', dialog => dialog.accept());
  await page.goto('/legacy/editor.html');
  await expect(page.locator('#saveStatus')).not.toContainText('Starting');
  await page.locator('#importXml').setInputFiles({ name: 'control-test.xml', mimeType: 'application/xml', buffer: Buffer.from(current) });
  await page.locator('#save').click();
  await expect(page.locator('#saveStatus')).toContainText('Saved locally');
});

test('control index and suggestions retain multi-interface uncertainty and cite real compatible evidence', async ({ page }) => {
  const result = await page.evaluate(async ({ current, reference }) => {
    const { Layout } = await import('/model.js');
    const { controlIndex, suggestBindings, slotIdentities } = await import('/controls-model.js');
    const layout = new Layout(current);
    const controls = controlIndex(layout, [{ name: 'Calibrated thumb', device: 'orion', input: 'js1_button20', evidence: 'User test' }]);
    const refs = [{ id: 'ref', digest: 'same-content', name: 'reference.xml', layout: new Layout(reference) }];
    const button = controls.find(control => control.input === 'js1_button20');
    const suggestions = suggestBindings(layout, button, [...refs, { ...refs[0], id: 'duplicate-copy' }]);
    return {
      controls: controls.map(control => ({ input: control.input, kind: control.kind, actions: control.actions.map(action => action.name), anchors: control.anchors.length })),
      slots: slotIdentities(layout),
      suggestions: suggestions.map(candidate => ({ name: candidate.action.name, rank: candidate.rank, evidence: candidate.evidence })),
      axes: suggestBindings(layout, controls.find(control => control.input === 'js1_x'), refs).map(candidate => candidate.action.name),
      throttle: suggestBindings(layout, controls.find(control => control.input === 'js2_slider1'), refs).map(candidate => ({ name: candidate.action.name, rank: candidate.rank })),
      fps: suggestBindings(layout, controls.find(control => control.input === 'kb1_z'), refs, 'fps').flatMap(candidate => candidate.evidence.map(item => item.input))
    };
  }, { current, reference });
  expect(result.controls.find(control => control.input === 'js1_button20')).toEqual({
    input: 'js1_button20', kind: 'button', actions: ['v_test_master_mode', 'v_test_operator_mode'], anchors: 1
  });
  expect(result.controls.some(control => /_ $/.test(control.input))).toBe(false);
  expect(result.controls.find(control => control.input === 'kb1_z').kind).toBe('key');
  expect(result.slots.find(slot => slot.id === 'js1').ambiguous).toBe(true);
  expect(result.slots.find(slot => slot.id === 'js4').ambiguous).toBe(true);
  expect(result.slots.find(slot => slot.id === 'js13').products).toEqual([]);
  expect(result.slots.find(slot => slot.id === 'js14').products).toEqual([]);
  const candidate = result.suggestions.find(item => item.name === 'v_test_target');
  expect(candidate.rank).toBe(3);
  expect(candidate.evidence).toHaveLength(1);
  expect(candidate.evidence[0].input).toBe('js7_button20');
  expect(candidate.evidence[0].name).toBe('reference.xml');
  expect(candidate.evidence[0].reason).toContain('multiple/uncertain interfaces');
  expect(result.suggestions.some(item => item.name === 'removed_from_live' || item.name === 'v_test_master_mode')).toBe(false);
  expect(result.suggestions.some(item => item.name === 'test_fps_candidate')).toBe(false);
  expect(result.suggestions.find(item => item.name === 'v_test_other_button').rank).toBe(2);
  expect(result.axes).toContain('v_test_yaw');
  expect(result.axes).not.toContain('v_test_target');
  expect(result.throttle.find(item => item.name === 'v_test_limiter').rank).toBe(4);
  expect(result.fps).toEqual(['kb1_z']);
});

test('inspection page shows jsN, references persist separately, and suggestions prepare rather than apply bindings', async ({ page, request }) => {
  const before = await (await request.get('/api/workspace')).json();
  await page.locator('#controlInspectorLink').click();
  await expect(page).toHaveURL(/controls\.html/);
  await expect(page.locator('#inspectorSource')).toContainText('control-test.xml');
  await page.locator('#addReference').setInputFiles({ name: 'test-reference.xml', mimeType: 'application/xml', buffer: Buffer.from(reference) });
  await expect(page.locator('#referenceList')).toContainText('test-reference.xml');
  await page.locator('#controlSlot').selectOption('js1');
  await page.locator('[data-control="js1_button20"]').click();
  await expect(page.locator('#controlIdentity')).toContainText('Star Citizen slot: js1');
  await expect(page.locator('#controlIdentity')).toContainText('multiple/uncertain logical interfaces');
  await expect(page.locator('#boundActions')).toContainText('Test Master Mode');
  await expect(page.locator('#boundActions')).toContainText('Test Operator Mode');
  await page.locator('#productOnly').check();
  const candidate = page.locator('.suggestion[data-action="v_test_target"]');
  await expect(candidate).toContainText('test-reference.xml');
  await expect(candidate).toContainText('js7_button20');
  await expect(page.locator('#suggestions')).not.toContainText('removed_from_live');
  const after = await (await request.get('/api/workspace')).json();
  expect(after.revision).toBe(before.revision);
  expect(after.workspace).toEqual(before.workspace);
  const referenceData = JSON.parse(await readFile('test-results\\workspace\\references.json', 'utf8'));
  expect(referenceData.items.some(item => item.name === 'test-reference.xml')).toBe(true);
  await page.reload();
  await expect(page.locator('#referenceList')).toContainText('test-reference.xml');
  await page.locator('#inspectInput').fill('js13_button2');
  await page.locator('#inspectInputForm button').click();
  await expect(page.locator('#controlIdentity')).toContainText('UNRESOLVED');
  await expect(page.locator('#controlIdentity')).toContainText('Star Citizen slot: js13');
  await expect(page.locator('#boundActions')).toContainText('No explicit action');
  await page.locator('#inspectInput').fill('js1_button20');
  await page.locator('#inspectInputForm button').click();
  await page.locator('.suggestion[data-action="v_test_target"] a').click();
  await expect(page.locator('#bindingInput')).toHaveValue('js1_button20');
  await expect(page.locator('#selectedAction h2')).toHaveText('Test Target');
  const prepared = await (await request.get('/api/workspace')).json();
  expect(prepared.workspace).toEqual(before.workspace);
  await page.getByRole('button', { name: 'Add binding', exact: true }).click();
  await page.locator('#save').click();
  await expect(page.locator('#saveStatus')).toContainText('Saved locally');
  const applied = (await (await request.get('/api/workspace')).json()).workspace.xml;
  expect(applied).toContain('input="js1_button20" custom="keep"');
  expect(applied).toContain('input="js4_ "');
  expect(applied).toContain('<unknown setting="preserve"/>');
});

test('reference filtering and invalid imports never mutate the saved project', async ({ page, request }) => {
  await page.goto('/legacy/controls.html');
  await expect(page.locator('#inspectorSource')).toContainText('control-test.xml');
  await expect(page.locator('#referenceStatus')).toContainText('usable reference');
  await page.locator('#addReference').setInputFiles({ name: 'test-reference.xml', mimeType: 'application/xml', buffer: Buffer.from(reference) });
  const before = await (await request.get('/api/workspace')).json();
  await page.locator('#suggestionSituation').selectOption('fps');
  const slotOptions = await page.locator('#controlSlot option').evaluateAll(nodes => nodes.map(node => node.value));
  expect(slotOptions.every(id => id === '' || /^(kb|mo)/.test(id))).toBe(true);
  await page.locator('[data-control="kb1_z"]').click();
  await expect(page.locator('#controlIdentity')).toContainText('no jsN');
  await expect(page.locator('.suggestion[data-action="test_fps_candidate"]')).toContainText('kb1_z');
  await expect(page.locator('.suggestion[data-action="test_fps_candidate"]')).not.toContainText('js7_');
  await page.locator('#inspectInput').fill('js1_button20');
  await page.locator('#inspectInputForm button').click();
  await expect(page.locator('#controlMessage')).toContainText('FPS accepts only keyboard/mouse');
  await page.locator('#addReference').setInputFiles({ name: 'invalid.xml', mimeType: 'application/xml', buffer: Buffer.from('<broken>') });
  await expect(page.locator('#controlMessage')).toContainText('Invalid XML');
  await expect(page.locator('#referenceList')).not.toContainText('invalid.xml');
  const copy = page.locator('.reference').filter({ hasText: 'test-reference.xml' });
  await copy.locator('input[type=checkbox]').uncheck();
  await expect(page.locator('.suggestion[data-action="test_fps_candidate"]')).toHaveCount(0);
  await copy.getByRole('button', { name: 'Remove reference copy' }).click();
  await expect(page.locator('#referenceList')).not.toContainText('test-reference.xml');
  expect((await (await request.get('/api/workspace')).json()).workspace).toEqual(before.workspace);
});

test('input observation separates identical interfaces, ignores resting axes and retains simultaneous inputs', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { InputObserver } = await import('/input-observer.js');
    const observer = new InputObserver();
    const pad = index => ({ index, id: 'Same product', mapping: '', connected: true, axes: [0, .8], buttons: [{ value: 0, pressed: false }, { value: 0, pressed: false }] });
    const pads = [pad(0), pad(1)];
    observer.sample(pads);
    const resting = observer.inputs.size;
    pads[0].axes = [.02, .85];
    observer.sample(pads);
    const noise = observer.inputs.size;
    pads[0].axes = [.4, .2];
    pads[0].buttons = [{ value: 1, pressed: true }, { value: 1, pressed: true }];
    pads[1].buttons[0] = { value: 1, pressed: true };
    observer.sample(pads);
    const active = structuredClone([...observer.inputs.values()]);
    pads[0].axes = [.08, .8];
    pads[0].buttons.forEach(button => { button.value = 0; button.pressed = false; });
    observer.sample(pads);
    const returned = structuredClone([...observer.inputs.values()].filter(input => input.padIndex === 0));
    observer.sample([null, pads[1]]);
    const disconnected = structuredClone([...observer.inputs.values()]);
    pads[0].buttons[0] = { value: 1, pressed: true };
    observer.sample(pads);
    const reconnected = structuredClone([...observer.inputs.values()]);
    return { resting, noise, active, returned, disconnected, reconnected };
  });
  expect(result.resting).toBe(0);
  expect(result.noise).toBe(0);
  expect(result.active).toHaveLength(5);
  expect(result.active.every(input => input.active)).toBe(true);
  expect(new Set(result.active.map(input => input.key)).size).toBe(5);
  expect(result.returned).toHaveLength(4);
  expect(result.returned.every(input => !input.active)).toBe(true);
  expect(result.disconnected.filter(input => input.padIndex === 0).every(input => !input.connected)).toBe(true);
  expect(result.disconnected.find(input => input.padIndex === 1).connected).toBe(true);
  const old = result.active.find(input => input.padIndex === 0 && input.kind === 'button' && input.index === 0);
  const newInput = result.reconnected.find(input => input.padIndex === 0 && input.connected);
  expect(newInput.key).not.toBe(old.key);
});

test('live observation lets the user choose among simultaneous inputs without stealing selection or guessing SC indices', async ({ page, request }) => {
  await page.addInitScript(() => {
    const pad = index => ({
      index, id: 'Identical controller interfaces', mapping: '', connected: true,
      axes: [.65, 0], buttons: Array.from({ length: 3 }, () => ({ value: 0, pressed: false }))
    });
    window.testPads = [pad(0), null, null, pad(3)];
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => window.testPads });
  });
  await page.goto('/legacy/controls.html');
  const before = await (await request.get('/api/workspace')).json();
  await page.locator('#startObservation').click();
  await expect(page.locator('#observationStatus')).toContainText('2 browser interfaces');
  await expect(page.locator('#observedInputs input')).toHaveCount(0);
  const originalInput = await page.locator('.input-name').textContent();
  await page.evaluate(() => {
    window.testPads[0].axes = [.9, .4];
    window.testPads[0].buttons[0] = { value: 1, pressed: true };
    window.testPads[0].buttons[1] = { value: 1, pressed: true };
    window.testPads[3].buttons[2] = { value: 1, pressed: true };
  });
  await expect(page.locator('#observedInputs input')).toHaveCount(5);
  const fits = await page.locator('.observed-input').evaluateAll(rows => rows.every(row => {
    const radio = row.querySelector('input').getBoundingClientRect();
    const text = row.querySelector('span').getBoundingClientRect();
    return radio.width < 40 && text.width > 100 && text.right <= row.getBoundingClientRect().right;
  }));
  expect(fits).toBe(true);
  await expect(page.locator('.input-name')).toHaveText(originalInput);
  await expect(page.locator('#observedInputs input:checked')).toHaveCount(0);
  const axis = page.getByRole('radio', { name: /axis\[0\].*browser index 0/s });
  await axis.check();
  await expect(page.locator('#observedScInput')).toHaveValue('');
  await page.locator('#observedScInput').fill('js1_button20');
  await page.locator('#observedConfirmed').check();
  await page.locator('#inspectObserved').click();
  await expect(page.locator('#controlMessage')).toContainText('must match the observed kind');
  await page.locator('#observedScInput').fill('js1_x');
  await page.locator('#observedConfirmed').check();
  await page.locator('#inspectObserved').click();
  await expect(page.locator('.input-name')).toHaveText('js1_x');
  await expect(page.locator('#boundActions')).toContainText('Test Roll');
  await page.evaluate(() => {
    window.testPads[0].axes = [.65, -.5];
    window.testPads[0].buttons[0] = { value: 0, pressed: false };
    window.testPads[3].buttons[1] = { value: 1, pressed: true };
  });
  await expect(page.locator('#observedInputs input')).toHaveCount(6);
  await expect(axis).toBeChecked();
  await expect(page.locator('.input-name')).toHaveText('js1_x');
  await expect(page.locator('.observed-input').filter({ has: axis })).toContainText('Returned to baseline');
  await page.getByRole('radio', { name: /button\[1\].*browser index 0/s }).check();
  await expect(page.locator('#observedScInput')).toHaveValue('');
  await page.locator('#observedScInput').fill('js1_button20');
  await page.locator('#observedConfirmed').check();
  await page.locator('#inspectObserved').click();
  await expect(page.locator('#boundActions')).toContainText('Test Operator Mode');
  await axis.check();
  await expect(page.locator('.input-name')).toHaveText('js1_x');
  await page.locator('#stopObservation').click();
  await expect(page.locator('#observationStatus')).toContainText('snapshot');
  await page.evaluate(() => {
    window.testPads[0].buttons.forEach(button => { button.value = 0; button.pressed = false; });
    window.testPads[3].buttons.forEach(button => { button.value = 0; button.pressed = false; });
  });
  await page.locator('#startObservation').click();
  await expect(page.locator('#observedInputs input')).toHaveCount(0);
  await page.evaluate(() => { window.testPads[0].axes[0] = .95; });
  await axis.check();
  await expect(page.locator('#observedScInput')).toHaveValue('');
  await page.evaluate(() => { window.testPads[0] = null; });
  await expect(axis).toBeDisabled();
  await expect(page.locator('#inspectObserved')).toBeDisabled();
  await expect(page.locator('#observedSelection')).toContainText('DISCONNECTED');
  await page.evaluate(() => {
    window.testPads[0] = { index: 0, id: 'Identical controller interfaces', connected: true, mapping: '', axes: [.65, 0], buttons: [{ value: 1, pressed: true }, { value: 0, pressed: false }, { value: 0, pressed: false }] };
  });
  await page.getByRole('radio', { name: /button\[0\].*browser index 0/s }).check();
  await expect(page.locator('#observedScInput')).toHaveValue('');
  await page.locator('#suggestionSituation').selectOption('fps');
  await expect(page.locator('#startObservation')).toBeDisabled();
  await expect(page.locator('#observedInputs input')).toHaveCount(0);
  await expect(page.locator('#observationStatus')).toContainText('disabled in FPS');
  const after = await (await request.get('/api/workspace')).json();
  expect(after).toEqual(before);
});

test('observation reports unsupported browsers without changing the project', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'getGamepads', { value: undefined }));
  await page.goto('/legacy/controls.html');
  await page.locator('#startObservation').click();
  await expect(page.locator('#controlMessage')).toContainText('unavailable in this browser');
  await expect(page.locator('#stopObservation')).toBeDisabled();
  await expect(page.locator('#boundActions')).not.toBeEmpty();
});

test('user can hide and unhide chosen controls and detected inputs without changing bindings', async ({ page, request }) => {
  const clear = async () => {
    const prefs = await (await request.get('/api/inspector-preferences')).json();
    for (const list of ['hiddenControls', 'hiddenObserved']) {
      const response = await request.post('/api/inspector-preferences', { data: { list, keys: prefs[list], hidden: false } });
      expect(response.ok()).toBe(true);
    }
  };
  await clear();
  expect((await request.post('/api/inspector-preferences', { data: { list: 'xml', keys: ['js1_x'], hidden: true } })).status()).toBe(400);
  expect((await request.post('/api/inspector-preferences', { data: { list: 'hiddenControls', keys: ['<bad>'], hidden: true } })).status()).toBe(400);
  await page.addInitScript(() => {
    const pad = index => ({ index, id: 'Identical controller interfaces', mapping: '', connected: true, axes: [0, 0], buttons: Array.from({ length: 3 }, () => ({ value: 0, pressed: false })) });
    window.testPads = [pad(0), pad(1)];
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => window.testPads });
  });
  await page.goto('/legacy/controls.html');
  const before = await (await request.get('/api/workspace')).json();
  await page.locator('#controlSlot').selectOption('js1');
  await page.locator('[data-control="js1_button20"]').click();
  await page.locator('#toggleHiddenControl').click();
  await expect(page.locator('[data-control="js1_button20"]')).toHaveCount(0);
  await expect(page.locator('#hiddenControlCount')).toHaveText('1 hidden');
  await expect(page.locator('.input-name')).not.toHaveText('js1_button20');
  await page.reload();
  await page.locator('#controlSlot').selectOption('js1');
  await expect(page.locator('[data-control="js1_x"]')).toBeVisible();
  await expect(page.locator('[data-control="js1_button20"]')).toHaveCount(0);
  await page.locator('#showHiddenControls').check();
  await expect(page.locator('[data-control="js1_button20"]')).toContainText('HIDDEN');
  await page.locator('#showHiddenControls').uncheck();
  await page.locator('#inspectInput').fill('js1_button20');
  await page.locator('#inspectInputForm button').click();
  await expect(page.locator('.input-name')).toHaveText('js1_button20');
  await expect(page.locator('#controlIdentity')).toContainText('Hidden from the control list');
  await expect(page.locator('#boundActions')).toContainText('Test Master Mode');
  await page.locator('#toggleHiddenControl').click();
  await expect(page.locator('[data-control="js1_button20"]')).not.toContainText('HIDDEN');
  await expect(page.locator('#hiddenControlCount')).toHaveText('0 hidden');

  await page.locator('#startObservation').click();
  await page.evaluate(() => {
    window.testPads[0].buttons[0] = { value: 1, pressed: true };
    window.testPads[1].buttons[0] = { value: 1, pressed: true };
    window.testPads[1].axes = [.8, 0];
  });
  await expect(page.locator('#observedInputs input')).toHaveCount(3);
  const noisy = page.getByRole('radio', { name: /axis\[0\].*browser index 1/s });
  await noisy.check();
  await expect(page.locator('#observedInputForm')).toBeVisible();
  await page.locator('.observed-input').filter({ has: noisy }).getByRole('button', { name: 'Hide' }).click();
  await expect(page.locator('.observed-input').filter({ has: noisy })).toBeHidden();
  await expect(page.locator('#observedInputForm')).toBeHidden();
  await expect(page.locator('#observationStatus')).toContainText('1 hidden');
  await page.evaluate(() => { window.testPads[1].axes = [-.9, 0]; });
  await expect(page.locator('.observed-input').filter({ has: noisy })).toBeHidden();
  const other = page.getByRole('radio', { name: /button\[0\].*browser index 0/s });
  await expect(other).toBeVisible();
  await other.check();
  await page.reload();
  await page.locator('#startObservation').click();
  await page.evaluate(() => { window.testPads[1].axes = [.2, 0]; window.testPads[1].buttons[1] = { value: 1, pressed: true }; });
  await expect(page.getByRole('radio', { name: /button\[1\].*browser index 1/s })).toBeVisible();
  await expect(page.locator('.observed-input:visible')).toHaveCount(1);
  await page.locator('#showHiddenObserved').check();
  await expect(page.locator('.observed-input:visible')).toHaveCount(2);
  await expect(page.locator('.observed-input.is-hidden')).toContainText('axis[0]');
  await page.locator('#unhideObserved').click();
  await expect(page.locator('#hiddenObservedCount')).toHaveText('0 hidden');
  await page.locator('#showHiddenObserved').uncheck();
  await expect(page.locator('.observed-input:visible')).toHaveCount(2);
  const after = await (await request.get('/api/workspace')).json();
  expect(after).toEqual(before);
  await clear();
});

test('control cards list bound actions and the most likely reference alternative', async ({ page, request }) => {
  await page.goto('/legacy/controls.html');
  await page.locator('#addReference').setInputFiles({ name: 'test-reference.xml', mimeType: 'application/xml', buffer: Buffer.from(reference) });
  await expect(page.locator('#referenceList')).toContainText('test-reference.xml');
  const before = await (await request.get('/api/workspace')).json();
  const card = page.locator('[data-control="js1_button20"]');
  await expect(card.locator('.card-bound')).toContainText('Test Master Mode');
  await expect(card.locator('.card-bound')).toContainText('Test Operator Mode');
  // Same product + input (rank 3) beats the same-token-only v_test_other_button (rank 2).
  await expect(card.locator('.card-alternative')).toContainText('Likely alternative: Test Target');
  await expect(card.locator('.card-alternative')).toContainText('same product');
  await expect(page.locator('[data-control="js2_slider1"] .card-alternative')).toContainText('Test Limiter');
  await expect(page.locator('[data-control="js1_x"] .card-alternative')).toContainText('Test Yaw');
  // Rank-1 "some other button" evidence is not presented as a likely alternative.
  await expect(page.locator('[data-control="js13_button1"] .card-alternative')).toHaveText('No matching reference alternative');
  await expect(page.locator('[data-control="js13_button1"] .card-bound')).toContainText('Test Unknown Slot');
  await page.locator('#productOnly').check();
  await expect(card.locator('.card-alternative')).toContainText('Test Target');
  await page.locator('.reference', { hasText: 'test-reference.xml' }).locator('input[type=checkbox]').uncheck();
  await expect(card.locator('.card-alternative')).toHaveText('No matching reference alternative');
  await expect(card.locator('.card-bound')).toContainText('Test Master Mode');
  expect(await (await request.get('/api/workspace')).json()).toEqual(before);
});
