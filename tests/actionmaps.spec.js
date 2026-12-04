import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { parseXml, readActions, explicitBindings } from '../public/actionmaps.js';

const tricky = `<?xml version="1.0" encoding="utf-8"?>
<!-- exported by test -->
<ActionMaps version="1"><ActionProfiles profileName="default">
 <options type="joystick" instance="1" Product="Orion {BEA94098-0000-0000-0000-504944564944}"/>
 <actionmap name="spaceship_movement">
  <action name="v_empty"/>
  <action name="v_roll"><rebind input="js1_x"/></action>
  <!-- <action name="v_hidden"><rebind input="js1_button9"/></action> -->
  <action name='v_pitch' note="a > b"><rebind input='js1_y' activationMode="delayed_press"/><rebind input="js2_ "/></action>
  <action name="v_combo"><rebind input="js1_button5+button6" multiTap="2"/><rebind input="kb1_lalt+r"/></action>
 </actionmap>
 <actionmap name="spaceship_weapons"><action name="v_attack1"><rebind input="js1_button1"/><rebind input="js1_button1"/><![CDATA[ <rebind input="js1_button7"/> ]]></action></actionmap>
</ActionProfiles></ActionMaps>`;

// Comparable view of a binding index: input -> [map/action, full input, combo, activationMode, multiTap].
const flatten = index => Object.fromEntries([...index].map(([input, entries]) =>
  [input, entries.map(e => [`${e.action.map}/${e.action.name}`, e.input, e.combo, e.activationMode, e.multiTap])]));

test('the reader lists explicit bindings and skips blanks, comments and CDATA', () => {
  const index = flatten(explicitBindings(readActions(tricky)));
  expect(Object.keys(index).sort()).toEqual(['js1_button1', 'js1_button5', 'js1_button6', 'js1_x', 'js1_y', 'kb1_lalt', 'kb1_r']);
  expect(index.js1_y).toEqual([['spaceship_movement/v_pitch', 'js1_y', false, 'delayed_press', '']]);
  expect(index.js1_button6).toEqual([['spaceship_movement/v_combo', 'js1_button5+button6', true, '', '2']]);
  expect(index.js1_button1).toHaveLength(2);
  expect(readActions(tricky).map(a => a.name)).toEqual(['v_empty', 'v_roll', 'v_pitch', 'v_combo', 'v_attack1']);
});

test('the reader rejects what the browser parser rejects', () => {
  for (const bad of ['<ActionMaps><actionmap></ActionMaps>', '<ActionMaps a="1" a="2"/>', '<ActionMaps><a b></a></ActionMaps>',
    '<ActionMaps/><ActionMaps/>', '<ActionMaps a="&nbsp;"/>', '<ActionMaps>1 < 2</ActionMaps>'])
    expect(() => parseXml(bad), bad).toThrow('Invalid XML');
  expect(() => readActions('<!DOCTYPE x><ActionMaps/>')).toThrow('DTD');
  expect(() => readActions('<Other/>')).toThrow('Expected an ActionMaps');
  expect(() => readActions('<ActionMaps><ActionProfiles/><ActionProfiles/></ActionMaps>')).toThrow('Multiple ActionProfiles');
});

test('browser Layout and the Node reader produce the same bindings', async ({ page }) => {
  const samples = [tricky];
  // The real LIVE profile too, when this machine has it.
  const live = String.raw`C:\Program Files\Roberts Space Industries\StarCitizen\LIVE\user\client\0\Profiles\default\actionmaps.xml`;
  if (fs.existsSync(live)) samples.push(fs.readFileSync(live, 'utf8'));
  await page.goto('/credits.html');
  for (const xml of samples) {
    const browser = await page.evaluate(async xml => {
      const { Layout } = await import('/model.js');
      const { explicitBindings } = await import('/actionmaps.js');
      const index = explicitBindings(new Layout(xml).actions());
      return Object.fromEntries([...index].map(([input, entries]) =>
        [input, entries.map(e => [`${e.action.map}/${e.action.name}`, e.input, e.combo, e.activationMode, e.multiTap])]));
    }, xml);
    expect(browser).toEqual(flatten(explicitBindings(readActions(xml))));
  }
});
