export const children = (node, tag) => [...node.children].filter(child => child.tagName === tag);
const serial = node => new XMLSerializer().serializeToString(node);
const inputPattern = /^(js[1-9]\d*|kb[1-9]\d*|mo[1-9]\d*|gp[1-9]\d*)_([a-z0-9_+ -]*)$/;
export function parseInput(input) {
  const match = input.match(inputPattern);
  return match ? { device: match[1], control: match[2], blank: !match[2].trim() } : null;
}
export function validateInput(input) {
  const parsed = parseInput(input);
  if (!parsed || (!parsed.blank && /\s/.test(parsed.control))) {
    throw new Error('Use a Star Citizen input such as js2_x, js1_button20 or kb1_lalt+r. For a per-device unbind use the dedicated button.');
  }
  return parsed;
}
export const label = name => name.replace(/^(v_|flight_|ui_)/, '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

export class Layout {
  constructor(xml) {
    if (typeof xml !== 'string' || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('XML must not contain a DTD or entity declarations.');
    this.doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (this.doc.querySelector('parsererror')) throw new Error('Invalid XML. Nothing was imported.');
    const root = this.doc.documentElement;
    if (root.tagName !== 'ActionMaps') throw new Error('Expected an ActionMaps layout or saved actionmaps.xml.');
    const profiles = children(root, 'ActionProfiles');
    if (profiles.length > 1) throw new Error('Multiple ActionProfiles are ambiguous. Export one profile from Star Citizen first.');
    this.profile = profiles[0] || root;
    this.wrapped = profiles.length === 1;
    if (!children(this.profile, 'actionmap').length) throw new Error('No actionmap entries found in this XML.');
  }
  xml() { return serial(this.doc); }
  actions() {
    return children(this.profile, 'actionmap').flatMap((map, mi) => children(map, 'action').map((node, ai) => ({
      id: `${mi}:${ai}`, node, map: map.getAttribute('name') || '', name: node.getAttribute('name') || '',
      binds: children(node, 'rebind').map((binding, index) => ({ index, input: binding.getAttribute('input') ?? '', node: binding }))
    })));
  }
  action(id) {
    const found = this.actions().find(action => action.id === id);
    if (!found) throw new Error('Action no longer exists.');
    return found;
  }
  bind(id, input, index = null) {
    const parsed = validateInput(input);
    const action = this.action(id);
    if (index !== null) {
      const old = action.binds[index];
      if (!old) throw new Error('Binding no longer exists.');
      old.node.setAttribute('input', input);
      return;
    }
    if (action.binds.some(binding => binding.input === input)) return;
    // A same-device blank suppresses that device's defaults. Replace it, not other devices.
    const blank = action.binds.find(binding => {
      const existing = parseInput(binding.input);
      return existing?.blank && existing.device === parsed.device;
    });
    if (blank) blank.node.setAttribute('input', input);
    else {
      const rebind = this.doc.createElement('rebind');
      rebind.setAttribute('input', input);
      action.node.appendChild(rebind);
    }
  }
  remove(id, index) {
    const binding = this.action(id).binds[index];
    if (!binding) throw new Error('Binding no longer exists.');
    binding.node.remove();
  }
  unbind(id, device) {
    validateInput(`${device}_ `);
    const matches = this.action(id).binds.filter(binding => parseInput(binding.input)?.device === device);
    if (matches.length) {
      matches[0].node.setAttribute('input', `${device}_ `);
      matches.slice(1).forEach(binding => binding.node.remove());
    } else this.bind(id, `${device}_ `);
  }
  addAction(mapName, name) {
    if (!/^[\w.-]+$/.test(mapName) || !/^[\w.-]+$/.test(name)) throw new Error('Use exact actionmap/action identifiers from a LIVE export (letters, numbers, _, . or -).');
    let map = children(this.profile, 'actionmap').find(node => node.getAttribute('name') === mapName);
    if (!map) {
      map = this.doc.createElement('actionmap');
      map.setAttribute('name', mapName);
      this.profile.appendChild(map);
    }
    if (children(map, 'action').some(node => node.getAttribute('name') === name)) throw new Error('This action already exists.');
    const action = this.doc.createElement('action');
    action.setAttribute('name', name);
    map.appendChild(action);
    return this.actions().find(item => item.node === action).id;
  }
  slots() {
    const slots = new Map();
    const ensure = id => {
      if (!slots.has(id)) slots.set(id, { id, products: [], references: 0 });
      return slots.get(id);
    };
    for (const option of children(this.profile, 'options')) {
      if (option.getAttribute('type') !== 'joystick') continue;
      const id = `js${option.getAttribute('instance')}`;
      if (!/^js[1-9]\d*$/.test(id)) continue;
      const product = option.getAttribute('Product');
      if (product) ensure(id).products.push(product);
      else ensure(id);
    }
    for (const header of children(this.profile, 'CustomisationUIHeader')) {
      for (const devices of children(header, 'devices')) {
        for (const node of children(devices, 'joystick')) {
          const id = `js${node.getAttribute('instance')}`;
          if (/^js[1-9]\d*$/.test(id)) ensure(id);
        }
      }
    }
    for (const action of this.actions()) for (const binding of action.binds) {
      const parsed = parseInput(binding.input);
      if (parsed?.device.startsWith('js')) ensure(parsed.device).references++;
    }
    return [...slots.values()].sort((a, b) => Number(a.id.slice(2)) - Number(b.id.slice(2)));
  }
  // Out-of-game equivalent of the console command `pp_resortdevices joystick A B`: the contents of
  // the two slots swap (every jsA_/jsB_ input, blanks included, and the per-slot <options> settings),
  // while each <options> keeps its instance/Product, so which device is jsA or jsB does not change.
  resortJoysticks(a, b) {
    a = Number(a); b = Number(b);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < 1) throw new Error('Joystick slots start at js1.');
    if (a === b) throw new Error(`Cannot swap js${a} with itself.`);
    const moved = { [a]: 0, [b]: 0 };
    const token = /(^|[^a-z0-9])js(\d+)_/gi;
    for (const map of children(this.profile, 'actionmap')) for (const node of map.querySelectorAll('[input]')) {
      const input = node.getAttribute('input');
      const next = input.replace(token, (whole, before, slot) => {
        const n = Number(slot);
        if (n !== a && n !== b) return whole;
        moved[n]++;
        return `${before}js${n === a ? b : a}_`;
      });
      if (next !== input) node.setAttribute('input', next);
    }
    const options = n => children(this.profile, 'options').filter(node => node.getAttribute('type') === 'joystick' && node.getAttribute('instance') === String(n));
    const [first, second] = [options(a), options(b)];
    if (first.length > 1 || second.length > 1) throw new Error('Several <options> entries share one joystick slot; nothing was swapped.');
    const settings = { [a]: first[0]?.children.length || 0, [b]: second[0]?.children.length || 0 };
    const ensure = (existing, n) => {
      if (existing) return existing;
      const node = this.doc.createElement('options');
      node.setAttribute('type', 'joystick');
      node.setAttribute('instance', String(n));
      const all = children(this.profile, 'options');
      this.profile.insertBefore(node, all.length ? all[all.length - 1].nextSibling : children(this.profile, 'actionmap')[0]);
      return node;
    };
    if (settings[a] || settings[b]) {
      const nodeA = ensure(first[0], a);
      const nodeB = ensure(second[0], b);
      const contentA = [...nodeA.childNodes];
      const contentB = [...nodeB.childNodes];
      nodeA.replaceChildren(...contentB);
      nodeB.replaceChildren(...contentA);
    }
    return { moved, settings };
  }
  settings() {
    return [...children(this.profile, 'options'), ...children(this.profile, 'deviceoptions')].map(serial).join('\n');
  }
  export(name, headerXml = '') {
    if (!name.trim()) throw new Error('Give the exported layout a name.');
    const doc = document.implementation.createDocument(null, 'ActionMaps');
    const root = doc.documentElement;
    let beforeRoot = true;
    for (const node of this.doc.childNodes) {
      if (node === this.doc.documentElement) { beforeRoot = false; continue; }
      if (![Node.COMMENT_NODE, Node.PROCESSING_INSTRUCTION_NODE].includes(node.nodeType)) continue;
      if (beforeRoot) doc.insertBefore(doc.importNode(node, true), root);
      else doc.appendChild(doc.importNode(node, true));
    }
    for (const attr of this.doc.documentElement.attributes) root.setAttribute(attr.name, attr.value);
    for (const attr of this.profile.attributes) root.setAttribute(attr.name, attr.value);
    for (const node of this.profile.childNodes) root.appendChild(doc.importNode(node, true));
    if (this.wrapped) for (const node of this.doc.documentElement.childNodes) {
      if (node !== this.profile && node.nodeType !== Node.TEXT_NODE) root.appendChild(doc.importNode(node, true));
    }
    for (const [key, value] of Object.entries({ version: '1', optionsVersion: '2', rebindVersion: '2' })) {
      if (!root.hasAttribute(key)) root.setAttribute(key, value);
    }
    root.setAttribute('profileName', name);
    let header = children(root, 'CustomisationUIHeader')[0];
    if (!header) {
      if (headerXml) {
        const sample = new Layout(headerXml);
        const sampleHeader = children(sample.profile, 'CustomisationUIHeader')[0];
        if (sampleHeader) header = doc.importNode(sampleHeader, true);
      }
      header ||= doc.createElement('CustomisationUIHeader');
      root.insertBefore(header, root.firstChild);
    }
    header.setAttribute('label', name);
    if (!header.hasAttribute('description')) header.setAttribute('description', '');
    if (!header.hasAttribute('image')) header.setAttribute('image', '');
    let devices = children(header, 'devices')[0];
    if (!devices) { devices = doc.createElement('devices'); header.appendChild(devices); }
    const required = new Map([['keyboard:1', ['keyboard', '1']], ['mouse:1', ['mouse', '1']]]);
    for (const slot of this.slots()) required.set(`joystick:${slot.id.slice(2)}`, ['joystick', slot.id.slice(2)]);
    for (const action of this.actions()) for (const binding of action.binds) {
      const parsed = parseInput(binding.input);
      if (!parsed) continue;
      const [, prefix, instance] = parsed.device.match(/^([a-z]+)(\d+)$/);
      const type = { js: 'joystick', kb: 'keyboard', mo: 'mouse', gp: 'gamepad' }[prefix];
      required.set(`${type}:${instance}`, [type, instance]);
    }
    for (const [type, instance] of required.values()) {
      if (!children(devices, type).some(node => node.getAttribute('instance') === instance)) {
        const node = doc.createElement(type);
        node.setAttribute('instance', instance);
        devices.appendChild(node);
      }
    }
    return `<?xml version="1.0" encoding="utf-8"?>\n${serial(doc)}\n`;
  }
}
