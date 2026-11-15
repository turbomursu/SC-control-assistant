import { test, expect } from '@playwright/test';
import { parseSlots, parseBindings, parseMarkers, layoutButtons, buildPage, osbPositions, deviceBindings, ICP_CONTROLS, buildIcpPage } from '../tools/mfd-charts/model.mjs';

test('slots follow enumeration, then the latest pp_resortdevices dump', () => {
  const log = [
    'Log started on Sat Aug 29 18:00:00 2026',
    'Connected joystick0: Orion {BEA94098-0000-0000-0000-504944564944}',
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
  const b = parseBindings(`<actionmap name="spaceship_movement"><action name="v_a"><rebind input="js5_ "/><rebind input="js5_button3" activationMode="delayed_press"/></action>
    <action name="v_b"><rebind input="kb1_z"/></action></actionmap>`);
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
  const b = parseBindings(`<actionmap name="spaceship_view"><action name="v_starmap"><rebind input="js4_button10"/></action>
    <action name="v_x"><rebind input="js4_x"/></action><action name="v_mfd_select_view_comms_long"><rebind input="js4_hat1_left"/></action>
    <action name="v_y"><rebind input="js4_button2" multiTap="2"/><rebind input="js3_button1"/><rebind input="js4_ "/></action></actionmap>`);
  expect(deviceBindings('js4', b).map(r => [r.input, r.caption, r.extra])).toEqual([
    ['b2', 'Y', '2× tap'], ['b10', 'STARMAP', ''], ['hat1 left', 'COMMS', 'HOLD'], ['axis x', 'X', '']]);
  expect(deviceBindings(null, b)).toEqual([]);
  expect(deviceBindings('js4', b, ICP_CONTROLS).map(r => r.control)).toEqual(['COM2 (#2)', 'RCL (#10)', '', 'RET DEPR wheel']);
});

test('ICP chart places pictured controls and lists the rest below the picture', () => {
  const b = parseBindings(`<actionmap name="spaceship_view"><action name="v_starmap"><rebind input="js4_button10"/></action>
    <action name="v_x"><rebind input="js4_y"/></action><action name="v_lights"><rebind input="js4_hat1_up"/><rebind input="js4_button26"/></action></actionmap>`);
  const html = buildIcpPage({ slot: 'js4', device: 'WINWING ICP', bound: b, image: 'x.png' });
  const placed = html.slice(0, html.indexOf('class="f"'));
  expect(placed).toContain('RCL (#10)'); expect(placed).toContain('SYM wheel');
  expect((html.match(/<line /g) || []).length).toBe(2);
  expect(html.slice(html.indexOf('class="f"'))).toMatch(/b26[\s\S]*hat1 up/);
  expect(buildIcpPage({ slot: null, bound: b, image: 'x.png' })).toContain('not reported by the game log');
});

test('page reports an MFD the game did not list', () => {
  const html = buildPage({ title: 'MFD LEFT', slot: null, bound: {}, markers: [], note: 'game not running' });
  expect(html).toContain('Not reported by the game log');
  expect(html).toContain('game not running');
});

test('right-edge labels put the colour dot after the text', () => {
  const bound = { js3_button1: [{ action: 'v_starmap', colour: '#111', tags: [] }], js3_button31: [{ action: 'v_starmap', colour: '#222', tags: [] }] };
  const html = buildPage({ title: 'MFD', slot: 'js3', bound, markers: [{ token: 'button1', spot: 'Left 1' }, { token: 'button31', spot: 'Right 1' }] });
  expect(html).toContain('<b style="background:#111"></b>STARMAP');
  expect(html).toContain('STARMAP<b style="background:#222"></b>');
});
