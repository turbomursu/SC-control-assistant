import { test, expect } from '@playwright/test';
import { parseSlots, parseBindings, parseMarkers, layoutButtons, buildPage, osbPositions } from '../tools/mfd-charts/model.mjs';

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
