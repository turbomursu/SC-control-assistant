import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { devices, initialAnchors, upgradeDeviceTemplates, orionTemplateVersion, checkProfiles, gameMatch } from '../public/devices.js';

test('removing the TWCS keeps every other saved spot ID, and the throttle spots are valid and on its base view', () => {
  const anchors = initialAnchors();
  const first = device => anchors.find(anchor => anchor.device === device).id;
  // Saved markers and calibration refer to these IDs; they must not shift when a device is retired.
  expect([first('orion'), first('mfd-l'), first('mfd-r'), first('icp')]).toEqual(['orion-0', 'mfd-l-50', 'mfd-r-79', 'icp-108']);
  expect(new Set(anchors.map(anchor => anchor.id)).size).toBe(anchors.length);
  expect(anchors.some(anchor => anchor.device === 'twcs')).toBe(false);
  const throttle = anchors.filter(anchor => anchor.device === 'orion-throttle');
  expect(throttle.length).toBe(43);
  for (const anchor of throttle) {
    expect(anchor.view).toBe(0);
    expect(anchor.x).toBeGreaterThan(0); expect(anchor.x).toBeLessThan(100);
    expect(anchor.y).toBeGreaterThan(0); expect(anchor.y).toBeLessThan(100);
    expect(anchor.id).toMatch(/^[a-z][a-z0-9-]{1,40}$/); // the server's spot pattern for viewer markers
  }
  const device = devices.find(item => item.id === 'orion-throttle');
  expect(device.usb).toBe('4098:bd64');
  for (const image of device.images) expect(fs.existsSync(`public/assets/${image}`)).toBe(true);
  expect(devices.find(item => item.id === 'orion').usb).toBe('4098:bea8');
});

test('the template upgrade removes TWCS spots and is applied once', () => {
  const workspace = { anchors: [{ id: 'twcs-24', device: 'twcs', view: 0, name: 'x', x: 1, y: 1, kind: 'button', input: '', evidence: '' }], orionTemplateVersion: 2 };
  expect(upgradeDeviceTemplates(workspace)).toBe('TWCS throttle replaced by the Orion 2 throttle / StrikeAce EX II (1 anchor removed).');
  expect(workspace.orionTemplateVersion).toBe(orionTemplateVersion);
  expect(workspace.anchors.some(anchor => anchor.device === 'twcs')).toBe(false);
  expect(upgradeDeviceTemplates(workspace)).toBe(false);
});

test('each profile matches only its own device name from the game', () => {
  const gameNames = ['WINWING Orion Joystick Base 2 + JGRIP-F16', 'WINWING Orion Throttle Base II + F15EX HANDLE L + F15EX HANDLE R',
    'WINWING MFD1-R', 'WINWING ICP', 'WINWING MFD1-L'];
  const matches = Object.fromEntries(devices.map(device => [device.id, gameNames.filter(name => gameMatch(device).test(name))]));
  expect(matches).toEqual({
    orion: [gameNames[0]], 'orion-throttle': [gameNames[1]], 'mfd-l': [gameNames[4]], 'mfd-r': [gameNames[2]], icp: [gameNames[3]] });
});

test('profile mistakes are reported clearly', () => {
  const index = { devices: ['pad'], retired: { devices: ['old'], anchors: ['pad-9'] } };
  const good = { id: 'pad', name: 'Pad', gameName: 'Pad', maker: 'X', usb: '1234:abcd', interfaces: 1, images: ['a.png'],
    anchors: [{ id: 'pad-1', view: 0, name: 'A', x: 10, y: 20, kind: 'button' }] };
  expect(() => checkProfiles(index, [good])).not.toThrow();
  const bad = (change, message) => expect(() => checkProfiles(index, [{ ...good, ...change }])).toThrow(message);
  bad({ id: 'other' }, 'pad.json: id must be "pad"');
  bad({ usb: '1234:ABCD' }, 'usb must be lowercase');
  bad({ interfaces: 0 }, 'interfaces');
  bad({ anchors: [...good.anchors, { ...good.anchors[0] }] }, 'anchor id "pad-1" is invalid, repeated or retired');
  bad({ anchors: [{ ...good.anchors[0], id: 'pad-9' }] }, 'retired');
  bad({ anchors: [{ ...good.anchors[0], view: 1 }] }, 'has no such view');
  bad({ anchors: [{ ...good.anchors[0], x: 120 }] }, 'percentages');
  expect(() => checkProfiles({ ...index, devices: ['old'] }, [{ ...good, id: 'old' }])).toThrow('not a retired device');
});
