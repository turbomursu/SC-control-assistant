import { test, expect } from '@playwright/test';
import { readActions } from '../public/actionmaps.js';
import { searchActions, deviceForInput, inputParts } from '../public/viewer-model.js';

const xml = `<ActionMaps version="1"><ActionProfiles profileName="default">
 <actionmap name="spaceship_movement">
  <action name="v_toggle_landing_system"><rebind input="js2_button12"/></action>
  <action name="v_roll"><rebind input="js1_x"/></action>
  <action name="v_landing_unbound"/>
 </actionmap>
 <actionmap name="spaceship_targeting">
  <action name="v_target_cycle_all_fwd"><rebind input="js1_button5+button6" multiTap="2"/><rebind input="js3_ "/></action>
 </actionmap>
 <actionmap name="seat_general"><action name="v_emergency_exit"><rebind input="kb1_u+lshift" activationMode="delayed_press"/></action></actionmap>
</ActionProfiles></ActionMaps>`;
const actions = readActions(xml);
const slots = [
  { id: 'js1', products: ['WINWING Orion {BEA84098-0000-0000-0000-504944564944}'] },
  { id: 'js2', products: ['WINWING Orion Throttle Base II {BD644098-0000-0000-0000-504944564944}'] },
  { id: 'js3', products: ['Some Pedals {12345678-0000-0000-0000-504944564944}'] },
  { id: 'js4', products: [] }
];
const names = result => result.items.map(item => `${item.action.map}/${item.action.name}`);

test('search matches every word against action names, maps and bound inputs; bound actions first', () => {
  expect(names(searchActions(actions, 'landing'))).toEqual(['spaceship_movement/v_toggle_landing_system', 'spaceship_movement/v_landing_unbound']);
  expect(names(searchActions(actions, 'LANDING toggle'))).toEqual(['spaceship_movement/v_toggle_landing_system']);
  expect(names(searchActions(actions, 'spaceship targeting'))).toEqual(['spaceship_targeting/v_target_cycle_all_fwd']);
  expect(names(searchActions(actions, 'js1_button6'))).toEqual(['spaceship_targeting/v_target_cycle_all_fwd']);
  expect(names(searchActions(actions, 'js1'))).toEqual(['spaceship_movement/v_roll', 'spaceship_targeting/v_target_cycle_all_fwd']);
  expect(searchActions(actions, '   ')).toEqual({ total: 0, items: [] });
  expect(searchActions(actions, 'v_', 2)).toMatchObject({ total: 5 });
  expect(searchActions(actions, 'v_', 2).items).toHaveLength(2);
});

test('search results carry explicit nonblank bindings with combo parts and activation details', () => {
  const [target] = searchActions(actions, 'cycle').items;
  expect(target.binds).toEqual([{ input: 'js1_button5+button6', parts: ['js1_button5', 'js1_button6'], combo: true, activationMode: '', multiTap: '2' }]);
  const [exit] = searchActions(actions, 'emergency').items;
  expect(exit.binds[0]).toMatchObject({ input: 'kb1_u+lshift', parts: ['kb1_u', 'kb1_lshift'], activationMode: 'delayed_press' });
  expect(inputParts('js3_ ')).toEqual([]);
  expect(inputParts('nonsense')).toEqual([]);
});

test('an input is traced to its physical device through the slot product GUID', () => {
  expect(deviceForInput(slots, 'js1_button5')).toMatchObject({ device: { id: 'orion' } });
  expect(deviceForInput(slots, 'js2_button12')).toMatchObject({ device: { id: 'orion-throttle' }, name: 'Orion 2 Throttle / StrikeAce EX II' });
  expect(deviceForInput(slots, 'js3_button1')).toEqual({ device: null, name: 'Some Pedals' });
  expect(deviceForInput(slots, 'js4_button1')).toEqual({ device: null, name: 'js4 (no device identity)' });
  expect(deviceForInput(slots, 'js9_button1')).toEqual({ device: null, name: 'js9 (no device identity)' });
  expect(deviceForInput(slots, 'kb1_u')).toEqual({ device: null, name: 'Keyboard' });
  expect(deviceForInput(slots, 'mo1_mouse1')).toEqual({ device: null, name: 'Mouse' });
  expect(deviceForInput(slots, '')).toEqual({ device: null, name: 'Unknown input' });
});
