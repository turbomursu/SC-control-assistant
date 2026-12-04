export const devices = [
  { id: 'orion', usb: '4098:bea8', name: 'Orion 2 / F-16', detail: 'WINWING · USB 4098:BEA8 · 1 reported interface', images: ['orion-shaker-2.jpg', 'orion-shaker-1.jpg'], note: 'F-16EX grip with shaker kit. Left thumb hat and shaker controls have separate anchors. No Z-axis adapter is installed.' },
  { id: 'orion-throttle', usb: '4098:bd64', name: 'Orion 2 Throttle / StrikeAce EX II', detail: 'WINWING · USB 4098:BD64 · 1 reported interface', images: ['orion-throttle-1.png', 'orion-throttle-2.png', 'orion-throttle-3.png'], note: 'Orion Throttle Base II with the StrikeAce EX II metal grip (reported as F15EX HANDLE L + R). Base panel spots are named from its markings; the two grip views have no named spots, so click where the pressed control is.' },
  { id: 'mfd-l', usb: '4098:bee1', name: 'MFD1-L', detail: 'WINWING · USB 4098:BEE1 · 1 reported interface', images: ['mfd-1.jpg'], note: 'Generic WINWING MFD Unit1 reference photo, shared by L/R. Not evidence of a slot or exact variant.' },
  { id: 'mfd-r', usb: '4098:bee2', name: 'MFD1-R', detail: 'WINWING · USB 4098:BEE2 · 1 reported interface', images: ['mfd-1.jpg'], note: 'Generic WINWING MFD Unit1 reference photo, shared by L/R. L/R calibrations are independent.' },
  { id: 'icp', usb: '4098:bf06', name: 'ICP', detail: 'WINWING · USB 4098:BF06 · 1 reported interface', images: ['icp-1.png'], note: 'Each switch direction and rotary axis can have a separate anchor and SC interface.' }
];
export const retiredDevices = ['twcs'];

export function initialAnchors() {
  const result = [];
  let nextId = 0;
  const add = (device, view, name, x, y, kind = 'button') => result.push({
    id: `${device}-${nextId++}`, device, view, name, x, y, kind, input: '', evidence: ''
  });
  const hat = (device, view, name, x, y) => {
    for (const [direction, dx, dy] of [['up', 0, -2.5], ['right', 2.5, 0], ['down', 0, 2.5], ['left', -2.5, 0]]) {
      add(device, view, `${name} ${direction}`, x + dx, y + dy);
    }
  };
  add('orion', 0, 'Weapon release', 48, 5);
  hat('orion', 0, 'Trim', 54, 7);
  hat('orion', 0, 'Upper left hat', 47, 12);
  hat('orion', 0, 'Lower hat', 52, 15);
  hat('orion', 0, 'Side hat', 68, 12);
  add('orion', 1, 'Trigger stage 1', 42, 28);
  add('orion', 1, 'Trigger stage 2', 42, 31);
  add('orion', 1, 'Pinky button', 50, 42);
  add('orion', 1, 'Paddle', 44, 48);
  add('orion', 0, 'Stick lateral travel', 48, 51, 'axis');
  add('orion', 0, 'Stick fore/aft travel', 55, 55, 'axis');
  nextId++; // Reserve retired orion-23 so other devices retain their saved anchor IDs.
  nextId += 26; // Reserve the retired TWCS throttle's twcs-24 … twcs-49 for the same reason.
  for (const device of ['mfd-l', 'mfd-r']) {
    for (let i = 0; i < 5; i++) {
      add(device, 0, `Top ${i + 1}`, 43 + i * 5.5, 31 - i * 3.25);
      add(device, 0, `Right ${i + 1}`, 76 + i * 1.3, 25 + i * 7.2);
      add(device, 0, `Bottom ${i + 1}`, 54 + i * 5.1, 83 - i * 3.6);
      add(device, 0, `Left ${i + 1}`, 35.5 + i * 1.7, 50 + i * 7.5);
    }
    for (const [name, x, y] of [['Day/night', 37, 29], ['Symbology', 69, 12], ['Contrast', 82, 61], ['Gain', 44, 87]]) {
      add(device, 0, `${name} up`, x, y - 1.5);
      add(device, 0, `${name} down`, x, y + 1.5);
    }
    add(device, 0, 'Upper rotary', 55, 16, 'axis');
  }
  for (const [i, name] of ['COM1', 'COM2', 'IFF', 'LIST', 'A-A', 'A-G'].entries()) add('icp', 0, name, 28 + i * 8.9, 51);
  for (const [name, x, y] of [['1',30,61],['2',39,61],['3',48,61],['4',30,70],['5',39,70],['6',48,70],['7',30,79],['8',39,79],['9',48,79],['0',59,79],['RCL',59,61],['ENTR',59,70],['WX',71,63],['FLIR up',71,72],['FLIR down',71,76],['ICP up',30,87],['ICP down',30,93],['Drift',57,87],['Warning reset',57,93]]) add('icp', 0, name, x, y);
  hat('icp', 0, 'Data switch', 43.5, 90);
  for (const [name, x, y] of [['SYM',20,60],['BRT',20,82],['RET/DEPR',80,60],['CONT',80,82],['GAIN',70,87]]) add('icp', 0, name, x, y, 'axis');
  return [...result, ...shakerAnchors(), ...throttleAnchors()];
}

// Orion Throttle Base II panel spots, measured in pixels on orion-throttle-1.png (1012×1699) and named from the
// panel markings. Switch positions and encoder turns usually report as separate buttons, so each has its own spot.
// No input numbers are implied. The grip views (views 1 and 2) have no named spots.
function throttleAnchors() {
  const anchors = [];
  const add = (slug, name, px, py, kind = 'button') => anchors.push({
    id: `orion-throttle-${slug}`, device: 'orion-throttle', view: 0, name,
    x: Math.round(px / 10.12 * 10) / 10, y: Math.round(py / 16.99 * 10) / 10, kind, input: '', evidence: ''
  });
  const toggle = (slug, name, px, py, up, down) => {
    add(`${slug}-up`, `${name} ${up}`, px, py - 25);
    add(`${slug}-down`, `${name} ${down}`, px, py + 25);
  };
  const encoder = (slug, name, px, py) => {
    add(`${slug}-minus`, `${name} −`, px - 46, py);
    add(`${slug}-plus`, `${name} +`, px + 46, py);
    add(`${slug}-push`, `${name} push`, px, py);
  };
  toggle('launch-bar', 'Launch bar', 165, 262, 'RETRACT', 'EXTEND');
  toggle('hook', 'Hook', 278, 262, 'UP', 'DN');
  add('wing-fold-fold', 'Wing fold FOLD', 410, 215);
  add('wing-fold-hold', 'Wing fold HOLD', 458, 222);
  add('wing-fold-spread', 'Wing fold SPREAD', 490, 262);
  add('wing-fold-push', 'Wing fold PUSH REL/LOCK', 486, 330);
  toggle('ldg-gear', 'Landing gear', 600, 262, 'UP', 'DN');
  toggle('park-brk', 'Parking brake', 712, 262, 'PARK', 'OFF');
  add('flap-auto', 'Flap AUTO', 855, 230);
  add('flap-half', 'Flap HALF', 855, 256);
  add('flap-full', 'Flap FULL', 855, 282);
  add('left-lever', 'Left throttle lever', 240, 925, 'axis');
  add('right-lever', 'Right throttle lever', 380, 925, 'axis');
  add('friction-ry', 'Friction RY (left)', 180, 815, 'axis');
  add('friction-rx', 'Friction RX (right)', 433, 815, 'axis');
  add('slider', 'Slider', 805, 560, 'axis');
  add('dial', 'Dial', 805, 1020, 'axis');
  add('ag', 'A/G', 635, 785);
  add('aa', 'A/A', 733, 785);
  encoder('hmd', 'HMD knob', 868, 790);
  add('adv-mode', 'ADV MODE', 430, 1212);
  toggle('roll', 'ROLL switch', 165, 1345, 'HDG SEL', 'STRG SEL');
  toggle('pitch', 'PITCH switch', 350, 1345, 'ALT HOLD', 'ATT HOLD');
  encoder('hdg', 'HDG knob', 545, 1460);
  encoder('crs', 'CRS knob', 685, 1460);
  toggle('master-arm', 'Master arm', 760, 1265, 'ARM', 'SIM');
  add('jett', 'JETT', 860, 1265);
  encoder('panel-lts', 'PANEL LTS knob', 840, 1440);
  return anchors;
}

function shakerAnchors() {
  const anchors = [];
  const add = (id, name, x, y, kind = 'button', view = 0) => anchors.push({
    id: `orion-${id}`, device: 'orion', view, name, x, y, kind, input: '', evidence: ''
  });
  for (const [id, name, x, y] of [
    ['left-thumb', 'Left thumb hat', 44, 23],
    ['shaker-upper', 'Shaker upper hat', 42, 5]
  ]) {
    for (const [direction, dx, dy] of [['up', 0, -2.5], ['right', 2.5, 0], ['down', 0, 2.5], ['left', -2.5, 0]]) {
      add(`${id}-${direction}`, `${name} ${direction}`, x + dx, y + dy);
    }
    add(`${id}-press`, `${name} press`, x, y);
  }
  add('shaker-lower-horizontal', 'Shaker lower stick horizontal', 38.5, 12, 'axis');
  add('shaker-lower-vertical', 'Shaker lower stick vertical', 41, 9.5, 'axis');
  add('shaker-lower-press', 'Shaker lower stick press', 41, 12);
  add('shaker-trigger', 'Shaker trigger', 37, 33, 'button', 1);
  return anchors;
}

// Version 2: Orion shaker kit. Version 3: the TWCS throttle was replaced by the Orion 2 throttle.
export const orionTemplateVersion = 3;

// Returns false when nothing changed, otherwise a sentence describing the upgrade.
export function upgradeDeviceTemplates(workspace) {
  const from = Number(workspace.orionTemplateVersion) || 0;
  if (from >= orionTemplateVersion) return false;
  const notes = [];
  if (from < 2) notes.push('Orion updated to shaker-kit photos, with left thumb hat anchors and no Z-axis adapter.');
  const retired = workspace.anchors.filter(anchor => retiredDevices.includes(anchor.device)).length;
  if (from < 3) notes.push(`TWCS throttle replaced by the Orion 2 throttle / StrikeAce EX II${retired ? ` (${retired} TWCS anchor${retired === 1 ? '' : 's'} removed)` : ''}.`);
  workspace.anchors = workspace.anchors.filter(anchor => !(anchor.device === 'orion' && anchor.id === 'orion-23') && !retiredDevices.includes(anchor.device));
  for (const anchor of [...shakerAnchors(), ...throttleAnchors()]) {
    if (!workspace.anchors.some(existing => existing.id === anchor.id)) workspace.anchors.push(anchor);
  }
  workspace.orionTemplateVersion = orionTemplateVersion;
  return notes.join(' ');
}
