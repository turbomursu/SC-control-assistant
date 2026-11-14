import { parseInput } from './model.js';
import { devices } from './devices.js';
import { situations, actionSituations } from './situations.js';

// Chromium reports generic HID axes in usage order (X, Y, Z, Rx, Ry, Rz, Slider, Dial) and the POV hat as axis 9.
// These are probable SC names only; the UI marks them unconfirmed and lets the user correct any input.
export const axisTokens = ['x', 'y', 'z', 'rotx', 'roty', 'rotz', 'slider1', 'slider2'];
export const hatAxis = 9;
const hatSteps = [['up'], ['up', 'right'], ['right'], ['down', 'right'], ['down'], ['down', 'left'], ['left'], ['up', 'left']];

export function hatDirections(value) {
  if (typeof value !== 'number' || value > 1.05 || value < -1.05) return [];
  return hatSteps[Math.round((value + 1) * 3.5) % 8];
}

function usbOf(id = '') {
  const match = /Vendor:\s*([0-9a-f]{4})\s+Product:\s*([0-9a-f]{4})/i.exec(id) || /^([0-9a-f]{4})-([0-9a-f]{4})-/i.exec(id);
  return match ? `${match[1]}:${match[2]}`.toLowerCase() : '0000:0000';
}
const baseKey = pad => `${usbOf(pad.id)}|b${Math.min(pad.buttons.length, 999)}|a${Math.min(pad.axes.length, 999)}`;

// Browser gamepad indices never identify SC slots. Identical interfaces are told apart by their order among equals only.
export function padKey(pad, pads) {
  const base = baseKey(pad);
  const same = pads.filter(item => item && item.connected !== false && baseKey(item) === base).sort((a, b) => a.index - b.index);
  return `${base}|#${Math.max(0, same.findIndex(item => item.index === pad.index))}`;
}

export function identityFromKey(key) {
  const usb = key.split('|')[0];
  const [vendor, product] = usb.split(':');
  return { key, usb, vendor, product, device: devices.find(device => device.usb === usb) || null };
}

export function physicalKey(pad, physical) {
  return physical.kind === 'hat' ? `${pad}|hat|${physical.index}|${physical.direction}` : `${pad}|${physical.kind}|${physical.index}`;
}
export function parsePhysicalKey(key) {
  const parts = key.split('|');
  const pad = parts.slice(0, 4).join('|');
  const [kind, index, direction] = parts.slice(4);
  return { pad, physical: { kind, index: Number(index), ...(direction ? { direction } : {}) } };
}

export function physicalName(physical) {
  if (physical.kind === 'button') return `Button ${physical.index + 1}`;
  if (physical.kind === 'hat') return `Hat ${physical.direction}`;
  return `Axis ${axisTokens[physical.index]?.toUpperCase() || physical.index + 1}`;
}

export function physicalToken(physical) {
  if (physical.kind === 'button') return `button${physical.index + 1}`;
  if (physical.kind === 'hat') return `hat1_${physical.direction}`;
  return axisTokens[physical.index] || null;
}

const indexes = new WeakMap();
function bindingIndex(layout) {
  let index = indexes.get(layout);
  if (!index) {
    index = new Map();
    for (const action of layout.actions()) for (const binding of action.binds) {
      const parsed = parseInput(binding.input);
      if (!parsed || parsed.blank) continue;
      const parts = parsed.control.split('+');
      for (const part of parts) {
        const input = `${parsed.device}_${part}`;
        if (!index.has(input)) index.set(input, []);
        const node = binding.node;
        index.get(input).push({
          action, input: binding.input, combo: parts.length > 1,
          activationMode: node.getAttribute('activationMode') || '', multiTap: node.getAttribute('multiTap') || ''
        });
      }
    }
    indexes.set(layout, index);
  }
  return index;
}
// Explicit, nonblank rebinds only. Blank per-device overrides are unbinds, and defaults absent from XML are not invented.
export function boundTo(layout, input) {
  return input ? bindingIndex(layout).get(input) || [] : [];
}

const guidOf = usb => `{${usb.slice(5)}${usb.slice(0, 4)}-`.toUpperCase();
// Slots whose device identity (options Product GUID) is this USB product.
export function productSlots(slots, usb) {
  return usb === '0000:0000' ? [] : slots.filter(slot => slot.products.some(product => product.toUpperCase().includes(guidOf(usb))));
}

export function resolveControl({ layout, slots, key, prefs }) {
  const { pad, physical } = parsePhysicalKey(key);
  const identity = identityFromKey(pad);
  const token = physicalToken(physical);
  const matching = productSlots(slots, identity.usb);
  const unresolved = slots.filter(slot => !slot.products.length);
  const option = slot => ({ slot: slot.id, unresolved: !slot.products.length, count: token ? boundTo(layout, `${slot.id}_${token}`).length : 0 });
  const candidates = matching.map(option);
  const others = slots.filter(slot => !matching.includes(slot)).sort((a, b) => unresolved.includes(b) - unresolved.includes(a)).map(option);
  const result = { key, identity, physical, token, candidates, others, input: null, slot: null, slotSource: 'unknown', inputSource: 'numbering' };
  const manual = prefs.inputs?.[key];
  if (manual) Object.assign(result, { input: manual, slot: parseInput(manual)?.device || null, slotSource: 'manual', inputSource: 'manual' });
  else {
    const saved = prefs.pads?.[pad];
    let slot = null;
    if (saved) { slot = saved; result.slotSource = 'saved'; }
    else if (candidates.length === 1) { slot = candidates[0].slot; result.slotSource = 'product'; }
    else if (candidates.length > 1) {
      const most = Math.max(...candidates.map(item => item.count));
      const best = candidates.filter(item => item.count === most);
      if (most > 0 && best.length === 1) { slot = best[0].slot; result.slotSource = 'likely'; }
      else result.slotSource = 'ambiguous';
    }
    if (slot) Object.assign(result, { slot, input: token ? `${slot}_${token}` : null });
  }
  result.bound = boundTo(layout, result.input);
  return result;
}

export const groupOrder = [...situations.map(item => ({ id: item.id, name: item.name })), { id: 'general', name: 'General / shared' }];
export function groupBound(bound, overrides = {}) {
  const groups = new Map(groupOrder.map(group => [group.id, { ...group, items: [] }]));
  for (const entry of bound) {
    const contexts = actionSituations(entry.action, overrides);
    const primary = groupOrder.find(group => contexts.specific.includes(group.id))?.id || 'general';
    groups.get(primary).items.push({ ...entry, situations: contexts.specific });
  }
  return [...groups.values()].filter(group => group.items.length);
}

export const mapLabel = map => map.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());

// The same physical control in another layout. jsN numbering can differ between exports, so if this jsN is not the
// controller's product there but exactly one slot is, that slot is used; otherwise the same jsN, with a warning.
export function comparedInput(result, slots, usb) {
  if (!result.input || !result.slot) return { input: null, slot: null, note: '' };
  const suffix = result.input.slice(result.slot.length);
  const matching = productSlots(slots, usb);
  const here = slots.find(slot => slot.id === result.slot);
  if (matching.some(slot => slot.id === result.slot)) return { input: result.input, slot: result.slot, note: '' };
  if (matching.length === 1) {
    const slot = matching[0].id;
    return { input: `${slot}${suffix}`, slot, note: `${slot} here: the only slot with this product` };
  }
  const note = matching.length ? `${matching.length} slots have this product; same ${result.slot} assumed`
    : !here ? `${result.slot} is not listed in this layout; same slot assumed`
      : here.products.length ? `${result.slot} is a different product here` : `${result.slot} has no device identity here; same slot assumed`;
  return { input: result.input, slot: result.slot, note, warn: true };
}

// One row per action bound to the control in any compared layout; cells hold that layout's bindings (or null).
export function compareRows(columns, overrides = {}) {
  const rows = new Map();
  columns.forEach((column, index) => {
    for (const entry of column.bound) {
      const key = `${entry.action.map}/${entry.action.name}`;
      if (!rows.has(key)) rows.set(key, { key, action: entry.action, entry, cells: columns.map(() => null) });
      (rows.get(key).cells[index] ??= []).push(entry);
    }
  });
  const signature = cell => cell ? cell.map(entry => bindingTags(entry).join(',')).sort().join('|') : null;
  const groups = groupBound([...rows.values()].map(row => ({ ...row.entry, row })), overrides);
  return groups.map(group => ({
    ...group,
    items: group.items.map(item => {
      const { row } = item;
      const usable = row.cells.filter((_, index) => !columns[index].error);
      return { ...row, situations: item.situations, differs: new Set(usable.map(signature)).size > 1 };
    })
  }));
}
export function bindingTags(entry) {
  const tags = [];
  if (entry.multiTap === '2' || /double/.test(entry.activationMode)) tags.push('double tap');
  else if (entry.multiTap && entry.multiTap !== '1') tags.push(`${entry.multiTap}× tap`);
  if (entry.activationMode && !/double/.test(entry.activationMode)) tags.push(entry.activationMode.replace(/_/g, ' '));
  if (entry.combo) tags.push(entry.input.replace(/^js\d+_/, '').replace(/\+/g, ' + '));
  return tags;
}
