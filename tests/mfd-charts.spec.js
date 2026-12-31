import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { parseSlots, parseProfileSlots, mergeSlots, parseBindings, parseMarkers, layoutButtons, buildPage, shortLabels, rightInset, osbPositions, deviceBindings, ICP_CONTROLS, buildIcpPage,
  deviceMarkers, markerCrops, buildDevicePage, PICTURE_CHARTS, ICP, MFDS, slotFor } from '../tools/mfd-charts/model.mjs';

const am = maps => `<ActionMaps>${maps}</ActionMaps>`;

test('MFD bindings use the shared reader: self-closing actions, profiles, comments, entities and combos', () => {
  const b = parseBindings(`<?xml version="1.0"?>
    <ActionMaps><ActionProfiles profileName="default">
      <actionmap name="spaceship_view">
        <action name="v_empty"/>
        <action name="v_starmap"><rebind input='js4_button10' activationMode="press&amp;hold"/></action>
        <!-- <action name="v_commented"><rebind input="js4_button11"/></action> -->
        <action name="v_combo"><rebind input="js4_button1+button2"/></action>
      </actionmap>
    </ActionProfiles></ActionMaps>`);
  expect(Object.keys(b).sort()).toEqual(['js4_button1', 'js4_button10', 'js4_button2']);
  expect(b.js4_button10).toEqual([{ action: 'v_starmap', map: 'spaceship_view', colour: expect.any(String), tags: ['press&hold'] }]);
  expect(b.js4_button2[0]).toMatchObject({ action: 'v_combo', tags: ['button1 + button2'] });
  expect(() => parseBindings('<ActionMaps><actionmap name="x"><action name="y"></actionmap></ActionMaps>')).toThrow('Invalid XML');
  expect(() => parseBindings('<actionmap name="x"/>')).toThrow('Expected an ActionMaps');
});

test('slots follow enumeration, then the latest pp_resortdevices dump', () => {
  const log = [
    'Log started on Sat Aug 29 18:00:00 2026',
    'Connected joystick0: Orion {BEA84098-0000-0000-0000-504944564944}',
    'Connected joystick1: WINWING MFD1-L {BEE14098-0000-0000-0000-504944564944}',
    'Connected joystick2: WINWING MFD1-R {BEE24098-0000-0000-0000-504944564944}',
    '<2026-08-29T18:01:00.000Z> [Notice] dump\tjoystick1 (1)\tx',
    '<2026-08-29T18:05:00.000Z> [Notice] dump\tjoystick1 (2)\tx',
    '<2026-08-29T18:05:00.000Z> [Notice] dump\tjoystick2 (1)\tx',
  ].join('\n');
  const r = parseSlots(log);
  expect(r.slots).toEqual({ js1: 'Orion', js3: 'WINWING MFD1-L', js2: 'WINWING MFD1-R' });
  expect(r.resortedAt).toBe('2026-08-29T18:05:00');
  expect(parseSlots(log.split('\n').slice(0, 4).join('\n')).slots.js2).toBe('WINWING MFD1-L');
});

test('blank per-device overrides are not shown as bindings', () => {
  const b = parseBindings(am(`<actionmap name="spaceship_movement"><action name="v_a"><rebind input="js5_ "/><rebind input="js5_button3" activationMode="delayed_press"/></action>
    <action name="v_b"><rebind input="kb1_z"/></action></actionmap>`));
  expect(Object.keys(b)).toEqual(['js5_button3']);
  expect(b.js5_button3[0]).toMatchObject({ action: 'v_a', tags: ['delayed press'] });
});

test('unspotted button sits between its neighbours on the same edge only', () => {
  const markers = parseMarkers({ markers: {
    'usb|b32|a0|#0|button|0': { device: 'mfd-r', spot: 's1' }, 'usb|b32|a0|#0|button|2': { device: 'mfd-r', spot: 's2' },
    'usb|b32|a0|#1|button|0': { device: 'mfd-r', spot: 's3' }, 'usb|b0|a0|#0|button|9': { device: 'orion', spot: 's1' },
  } }, [{ id: 's1', name: 'Left 1' }, { id: 's2', name: 'Left 2' }, { id: 's3', name: 'Top 5' }]);
  expect(markers['mfd-r'].map(m => m.token)).toEqual(['button1', 'button3', 'button33']);
  expect(markers.orion).toBeUndefined();
  const bound = { js3_button2: [{}], js3_button32: [{}], js3_button34: [{}] };
  const { pos } = layoutButtons('js3', bound, [...markers['mfd-r'], { token: 'button31', spot: 'Right 1' }], 0.16);
  expect(pos.button2).toEqual({ edge: 'Left', f: ((0.5 - 0.32) + (0.5 - 0.16)) / 2, between: true });
  expect(pos.button32).toBeUndefined();
});

test('bezel spacing keeps the middle button fixed and is clamped', () => {
  expect(osbPositions(0.16).map(v => +v.toFixed(3))).toEqual([0.18, 0.34, 0.5, 0.66, 0.82]);
  expect(osbPositions(1)[0]).toBeCloseTo(0.14);
  expect(osbPositions('x')[1]).toBeCloseTo(0.35);
});

test('device binding list is sorted buttons, hats, axes with readable inputs', () => {
  const b = parseBindings(am(`<actionmap name="spaceship_view"><action name="v_starmap"><rebind input="js4_button10"/></action>
    <action name="v_x"><rebind input="js4_x"/></action><action name="v_mfd_select_view_comms_long"><rebind input="js4_hat1_left"/></action>
    <action name="v_y"><rebind input="js4_button2" multiTap="2"/><rebind input="js3_button1"/><rebind input="js4_ "/></action></actionmap>`));
  expect(deviceBindings('js4', b).map(r => [r.input, r.caption, r.extra])).toEqual([
    ['b2', 'Y', '2× tap'], ['b10', 'STARMAP', ''], ['hat1 left', 'COMMS', 'HOLD'], ['axis x', 'X', '']]);
  expect(deviceBindings(null, b)).toEqual([]);
  expect(deviceBindings('js4', b, ICP_CONTROLS).map(r => r.control)).toEqual(['COM2 (#2)', 'RCL (#10)', '', 'RET DEPR wheel']);
});

test('ICP chart places pictured controls and lists the rest below the picture', () => {
  const b = parseBindings(am(`<actionmap name="spaceship_view"><action name="v_starmap"><rebind input="js4_button10"/></action>
    <action name="v_x"><rebind input="js4_y"/></action><action name="v_lights"><rebind input="js4_hat1_up"/><rebind input="js4_button26"/></action></actionmap>`));
  const html = buildIcpPage({ slot: 'js4', device: 'WINWING ICP', bound: b, image: 'x.png' });
  const placed = html.slice(0, html.indexOf('class="f"'));
  expect(placed).toContain('RCL (#10)'); expect(placed).toContain('SYM wheel');
  expect((html.match(/<line /g) || []).length).toBe(2);
  expect(html.slice(html.indexOf('class="f"'))).toMatch(/b26[\s\S]*hat1 up/);
  expect(buildIcpPage({ slot: null, bound: b, image: 'x.png' })).toContain('not reported by the game log');
});

test('device markers convert every input kind and place bindings on cropped, stacked views', () => {
  const prefs = { markers: {
    '4098:bea8|b32|a10|#1|button|2': { device: 'orion', view: 0, x: 44.5, y: 12, spot: 'orion-8' },
    '4098:bea8|b32|a10|#0|hat|9|up': { device: 'orion', view: 0, x: 54, y: 4.5, spot: 'orion-1' },
    '4098:bea8|b32|a10|#0|axis|0': { device: 'orion', view: 0, x: 48, y: 51 },
    '4098:bea8|b32|a10|#0|button|0': { device: 'orion', view: 1, x: 37, y: 33, spot: 'orion-shaker-trigger' },
    '4098:bea8|b32|a10|#2|axis|0': { device: 'orion', view: 0, x: 10, y: 10 },
    '4098:bd64|b128|a10|#0|button|1': { device: 'orion-throttle', view: 0, x: 57, y: 43 } } };
  const anchors = [{ id: 'orion-8', name: 'Upper left hat up' }, { id: 'orion-1', name: 'Trim up' }, { id: 'orion-shaker-trigger', name: 'Shaker trigger' }];
  const m = deviceMarkers(prefs, anchors, 'orion');
  expect(Object.keys(m).sort()).toEqual(['button1', 'button35', 'hat1_up', 'x']);
  expect(m.button35).toEqual({ view: 0, x: 0.445, y: 0.12, name: 'Upper left hat up' });
  expect(m.x.name).toBe('');
  const crops = markerCrops(m, 3);
  expect(crops[0].x0).toBeCloseTo(0.365); expect(crops[0].y1).toBeCloseTo(0.59); expect(crops[2]).toBeNull();
  const b = parseBindings(am(`<actionmap name="spaceship_movement"><action name="v_roll"><rebind input="js1_x"/></action>
    <action name="v_attack1"><rebind input="js1_button1"/><rebind input="js1_button3"/></action></actionmap>`));
  const views = [{ src: 'a.jpg', width: 1600, height: 1600, crop: crops[0] }, { src: 'b.jpg', width: 1600, height: 1600, crop: crops[1] }];
  const html = buildDevicePage({ heading: 'Joystick', slot: 'js1', device: 'Orion', bound: b, views, anchors: m });
  expect((html.match(/<line /g) || []).length).toBe(2);
  expect(html.slice(html.indexOf('class="f"'))).toContain('b3');
  const tops = [...html.matchAll(/class="v" style="left:([\d.]+)px;top:([\d.]+)px/g)].map(x => [+x[1], +x[2]]);
  expect(tops).toHaveLength(2); expect(tops[1][1]).toBeGreaterThan(tops[0][1]); // stacked, so no leader line crosses the other picture
});
test('single-interface markers number buttons directly, and a re-marked control replaces its old marker', () => {
  const prefs = { markers: {
    '4098:bea9|b32|a10|#1|button|2': { device: 'orion', view: 0, x: 10, y: 10, spot: 'orion-8' }, // before the joystick's USB ID changed
    '4098:bd64|b128|a10|#0|button|99': { device: 'orion-throttle', view: 1, x: 30, y: 40 },
    '4098:bd64|b128|a10|#0|axis|1': { device: 'orion-throttle', view: 0, x: 37.5, y: 54.4, spot: 'orion-throttle-right-lever' },
    '4098:bea8|b42|a10|#0|button|34': { device: 'orion', view: 1, x: 50, y: 60 } } };
  const anchors = [{ id: 'orion-8', name: 'Upper left hat up' }, { id: 'orion-throttle-right-lever', name: 'Right throttle lever' }];
  expect(deviceMarkers(prefs, anchors, 'orion-throttle')).toEqual({
    button100: { view: 1, x: 0.3, y: 0.4, name: '' }, y: { view: 0, x: 0.375, y: 0.544, name: 'Right throttle lever' } });
  expect(deviceMarkers(prefs, anchors, 'orion').button35).toEqual({ view: 1, x: 0.5, y: 0.6, name: '' });
});

test('page reports an MFD the game did not list', () => {
  const html = buildPage({ title: 'MFD LEFT', slot: null, bound: {}, markers: [], note: 'game not running' });
  expect(html).toContain('Not reported by the game log');
  expect(html).toContain('game not running');
});

test('MFD labels are short, without button numbers, and show what needs a hold', () => {
  const x = action => ({ action, colour: '#111', tags: [] });
  const bound = { js3_button1: [x('v_weapon_preset_qid_jammer')], js3_button31: [x('v_mining_use_consumable1')], js3_button14: [x('v_mfd_select_view_configuration_long'), x('v_mfd_select_view_diagnostics_short')],
    js3_button22: [x('v_weapon_pip_prec_line_on')], js3_button48: [x('v_emergency_exit')] };
  const html = buildPage({ title: 'MFD', slot: 'js3', bound, extra: { button42: 'HAULING' }, markers: [{ token: 'button1', spot: 'Left 1' }, { token: 'button31', spot: 'Right 1' }, { token: 'button14', spot: 'Bottom 2' },
    { token: 'button22', spot: 'Contrast up' }, { token: 'button42', spot: 'Top 1' }, { token: 'button40', spot: 'Top 2' }] });
  for (const text of ['<div>QID JAMMER</div>', '<div>CONSUMABLE 1</div>', '<div>DIAGNOSTICS</div><div><i>HOLD</i>CONFIG</div>', '<div>▲ PIP LINE ON</div>', '<div>HAULING</div>', 'b48: EMERGENCY EXIT']) expect(html).toContain(text);
  expect(html).not.toMatch(/WEAPON|MINING|>b\d+<|#111/);
  expect((html.match(/class="l /g) || []).length).toBe(5); // nothing for the unused button
});

test('two functions that would get the same short label keep their full names', () => {
  const s = shortLabels(['v_weapon_gimbal_toggle', 'v_mining_gimbal_toggle', 'v_horn']);
  expect(Object.values(s).map(c => c.text)).toEqual(['WEAPON GIMBAL', 'MINING GIMBAL', 'HORN']);
});

test('slots from real Game.log line shapes: startup enumeration, and the latest dump even across a second boundary', () => {
  const read = name => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
  const current = parseSlots(read('game-log-current.log'));
  expect(current).toEqual({
    slots: {
      js1: 'WINWING Orion Joystick Base 2 + JGRIP-F16',
      js2: 'WINWING Orion Throttle Base II + F15EX HANDLE L + F15EX HANDLE R',
      js3: 'WINWING MFD1-R', js4: 'WINWING ICP', js5: 'WINWING MFD1-L'
    },
    logStart: 'Thu Dec  3 20:57:22 2026', resortedAt: null
  });
  expect(Object.fromEntries(PICTURE_CHARTS.map(chart => [chart.dev, slotFor(current.slots, chart.match)]))).toEqual({ orion: 'js1', 'orion-throttle': 'js2' });
  expect(slotFor(current.slots, ICP.match)).toBe('js4');

  const resort = read('game-log-resort.log');
  expect(parseSlots(resort)).toEqual({
    slots: { js1: 'WINWING Orion Joystick Base 2 + JGRIP-F16', js5: 'TWCS Throttle', js3: 'WINWING MFD1-R', js4: 'WINWING ICP', js2: 'WINWING MFD1-L' },
    logStart: 'Sat Nov 14 17:46:43 2026', resortedAt: '2026-11-14T18:30:54'
  });
  // Only the first (real, unchanged) dump: enumeration order stands.
  const first = resort.split('\n').filter(line => !line.startsWith('<2026-11-14T18:3')).join('\n');
  expect(parseSlots(first).slots).toMatchObject({ js2: 'TWCS Throttle', js5: 'WINWING MFD1-L' });
  expect(parseSlots(resort.replace(/\n/g, '\r\n'))).toEqual(parseSlots(resort));
});

test('the profile decides the slots; Game.log only adds devices the profile does not list', () => {
  // After reordering devices in game, the latest Game.log dump printed only the MFDs (other lines blank), so the log
  // alone put the joystick on js3 together with MFD1-L. The profile's <options> entries are current.
  const xml = `<ActionMaps><ActionProfiles profileName="default">
    <options type="keyboard" instance="1" Product="Keyboard  {6F1D2B61-D5A0-11CF-BFC7-444553540000}"/>
    <options type="joystick" instance="5" Product="WINWING MFD1-R  {BEE24098-0000-0000-0000-504944564944}"><x/></options>
    <options type="joystick" instance="2" Product="WINWING Orion Throttle Base II + F15EX HANDLE L + F15EX HANDLE R  {BD644098-0000-0000-0000-504944564944}"/>
    <options type="joystick" instance="4" Product="WINWING ICP  {BF064098-0000-0000-0000-5049445649"/>
    <options type="joystick" instance="1" Product="WINWING Orion Joystick Base 2 + JGRIP-F16  {BEA84098-0000-0000-0000-504944564944}"/>
    <options type="joystick" instance="3" Product="WINWING MFD1-L  {BEE14098-0000-0000-0000-504944564944}"/>
    <options type="joystick" instance="6"/>
  </ActionProfiles></ActionMaps>`;
  const profile = parseProfileSlots(xml);
  expect(profile).toEqual({
    js1: 'WINWING Orion Joystick Base 2 + JGRIP-F16', js2: 'WINWING Orion Throttle Base II + F15EX HANDLE L + F15EX HANDLE R',
    js3: 'WINWING MFD1-L', js4: 'WINWING ICP', js5: 'WINWING MFD1-R'
  });
  const log = [
    '<2026-12-12T20:30:14.202Z> - Connected joystick0: WINWING MFD1-L  {BEE14098-0000-0000-0000-504944564944}',
    '<2026-12-12T20:30:14.225Z> - Connected joystick1: WINWING Orion Throttle Base II + F15EX HANDLE L + F15EX HANDLE R  {BD644098-0000-0000-0000-504944564944}',
    '<2026-12-12T20:30:14.262Z> - Connected joystick2: WINWING Orion Joystick Base 2 + JGRIP-F16  {BEA84098-0000-0000-0000-504944564944}',
    '<2026-12-12T20:30:14.359Z> - Connected joystick3: WINWING ICP  {BF064098-0000-0000-0000-504944564944}',
    '<2026-12-12T20:30:14.528Z> - Connected joystick4: WINWING MFD1-R  {BEE24098-0000-0000-0000-504944564944}',
    '<2026-12-12T20:54:55.410Z> WINWING MFD1-L  {BEE14098-0000-0000-0000-504944564944}\tjoystick0 (2)\tEnabled Connected',
    '<2026-12-12T20:54:55.410Z> ',
    '<2026-12-12T20:54:55.411Z> ',
    '<2026-12-12T20:54:55.411Z> ',
    '<2026-12-12T20:54:55.411Z> WINWING MFD1-R  {BEE24098-0000-0000-0000-504944564944}\tjoystick4 (4)\tEnabled Connected'].join('\n');
  const slots = mergeSlots(profile, parseSlots(log).slots);
  expect(slots).toEqual(profile);
  expect(Object.fromEntries(MFDS.map(m => [m.dev, slotFor(slots, m.match)]))).toEqual({ 'mfd-l': 'js3', 'mfd-r': 'js5' });
  expect(slotFor(slots, ICP.match)).toBe('js4');
  expect(Object.fromEntries(PICTURE_CHARTS.map(c => [c.dev, slotFor(slots, c.match)]))).toEqual({ orion: 'js1', 'orion-throttle': 'js2' });
  // A device the profile does not list yet comes from the log, on a free slot only.
  expect(mergeSlots({ js1: 'A' }, { js1: 'B', js2: 'C', js3: 'A' })).toEqual({ js1: 'A', js2: 'C' });
  expect(mergeSlots({}, { js2: 'C' })).toEqual({ js2: 'C' });
  expect(parseProfileSlots('<options type="joystick" instance="7" Product="A &amp; B {X}"/>')).toEqual({ js7: 'A & B' });
});

test('right-edge labels stay clear of the MFD frame on the chart, hauling and ship pages', async () => {
  const { buildHaulingPage } = await import('../tools/hauling/page.mjs');
  const markers = [{ token: 'button1', spot: 'Right 1' }, { token: 'button2', spot: 'Contrast up' }, { token: 'button3', spot: 'Left 1' }];
  const chart = buildPage({ title: 'MFD', slot: 'js3', bound: {}, markers, extra: { button1: 'SCAN', button2: 'NAV', button3: 'SHIP' } });
  const hauling = buildHaulingPage({ plan: { stops: [], contracts: [], jobs: {}, warnings: [] }, labels: { button1: 'SCAN', button2: 'NAV' }, markers });
  expect(rightInset(768)).toBe(20);
  for (const html of [chart, hauling]) { expect(html).toContain('rgt{right:20px'); expect(html).toMatch(/bottom:\d+px;right:20px/); expect(html).toContain('lft{left:9px'); }
  expect(fs.readFileSync(new URL('../tools/ship/web/mfd.html', import.meta.url), 'utf8')).toContain('.bz.rgt{right:20px');
});
