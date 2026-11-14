export const devices = [
  { id: 'orion', usb: '4098:bea9', name: 'Orion 2 / F-16', detail: 'WINWING · USB 4098:BEA9 · 4 reported interfaces', images: ['orion-shaker-2.jpg', 'orion-shaker-1.jpg'], note: 'F-16EX grip with shaker kit. Left thumb hat and shaker controls have separate anchors. No Z-axis adapter is installed.' },
  { id: 'twcs', usb: '044f:b687', name: 'TWCS Throttle', detail: 'Thrustmaster · USB 044F:B687 · 1 reported interface', images: ['twcs-1.png', 'twcs-2.png'], note: 'Two views of the TWCS. Each hat direction needs its own calibrated anchor.' },
  { id: 'mfd-l', usb: '4098:bee1', name: 'MFD1-L', detail: 'WINWING · USB 4098:BEE1 · 4 reported interfaces', images: ['mfd-1.jpg'], note: 'Generic WINWING MFD Unit1 reference photo, shared by L/R. Not evidence of a slot or exact variant.' },
  { id: 'mfd-r', usb: '4098:bee2', name: 'MFD1-R', detail: 'WINWING · USB 4098:BEE2 · 4 reported interfaces', images: ['mfd-1.jpg'], note: 'Generic WINWING MFD Unit1 reference photo, shared by L/R. L/R calibrations are independent.' },
  { id: 'icp', usb: '4098:bf06', name: 'ICP', detail: 'WINWING · USB 4098:BF06 · 4 reported interfaces', images: ['icp-1.png'], note: 'Each switch direction and rotary axis can have a separate anchor and SC interface.' }
];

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
  hat('twcs', 0, 'Mini-stick', 23, 26);
  add('twcs', 0, 'Mini-stick press', 23, 26);
  add('twcs', 0, 'Mini-stick horizontal', 17, 32, 'axis');
  add('twcs', 0, 'Mini-stick vertical', 29, 32, 'axis');
  add('twcs', 0, 'Upper rocker', 38, 32);
  add('twcs', 0, 'Orange inner', 48, 38);
  add('twcs', 0, 'Orange outer', 57, 43);
  add('twcs', 0, 'Rotary', 75, 44, 'axis');
  add('twcs', 0, 'Paddle', 43, 58, 'axis');
  add('twcs', 0, 'Main throttle travel', 20, 78, 'axis');
  hat('twcs', 1, 'Top hat', 66, 8);
  hat('twcs', 1, 'Middle hat', 63, 23);
  hat('twcs', 1, 'Lower hat', 63, 38);
  add('twcs', 1, 'Orange side button', 59, 49);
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
  return [...result, ...shakerAnchors()];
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

export const orionTemplateVersion = 2;

export function upgradeDeviceTemplates(workspace) {
  if (workspace.orionTemplateVersion >= orionTemplateVersion) return false;
  workspace.anchors = workspace.anchors.filter(anchor => !(anchor.device === 'orion' && anchor.id === 'orion-23'));
  for (const anchor of shakerAnchors()) {
    if (!workspace.anchors.some(existing => existing.id === anchor.id)) workspace.anchors.push(anchor);
  }
  workspace.orionTemplateVersion = orionTemplateVersion;
  return true;
}
