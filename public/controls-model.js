import { parseInput, children } from './model.js';
import { situationKey, matchesSituation, actionSituations } from './situations.js';

export function inputKind(input) {
  const parsed = parseInput(input);
  if (!parsed || parsed.blank) return null;
  if (/^(js|gp)/.test(parsed.device)) return /^(x|y|z|rotx|roty|rotz|slider\d+)$/.test(parsed.control) ? 'axis' : 'button';
  if (/maxis_[xyz]/.test(parsed.control)) return 'axis';
  if (/mouse\d+|mwheel_(up|down)/.test(parsed.control)) return 'button';
  return 'key';
}
export const isKeyboardMouse = input => /^(kb|mo)\d+_/.test(input);

export function controlIndex(layout, anchors = []) {
  const controls = new Map();
  const ensure = input => {
    if (!controls.has(input)) controls.set(input, { input, kind: inputKind(input), actions: [], anchors: [], observed: false });
    return controls.get(input);
  };
  for (const action of layout.actions()) for (const binding of action.binds) {
    if (!inputKind(binding.input)) continue;
    const control = ensure(binding.input);
    control.observed = true;
    if (!control.actions.some(item => item.id === action.id)) control.actions.push(action);
  }
  for (const anchor of anchors) {
    if (inputKind(anchor.input)) ensure(anchor.input).anchors.push(anchor);
  }
  return [...controls.values()].sort((a, b) => a.input.localeCompare(b.input, undefined, { numeric: true }));
}
const fingerprint = product => (product.match(/\{([a-f0-9-]{36})\}/i)?.[1] || product.trim().replace(/\s+/g, ' ')).toLowerCase();
const family = device => device.startsWith('js') ? 'joystick' : device.startsWith('gp') ? 'gamepad' : 'keyboard-mouse';

export function slotIdentities(layout) {
  const slots = layout.slots();
  for (const header of children(layout.profile, 'CustomisationUIHeader')) for (const devices of children(header, 'devices')) {
    for (const node of children(devices, 'joystick')) {
      const slot = slots.find(item => item.id === `js${node.getAttribute('instance')}`);
      const product = node.getAttribute('Product');
      if (slot && product && !slot.products.some(existing => fingerprint(existing) === fingerprint(product))) slot.products.push(product);
    }
  }
  return slots.map(slot => ({
    ...slot,
    ambiguous: slot.products.length !== 1 || slots.some(other => other.id !== slot.id && other.products.some(product => slot.products.some(current => fingerprint(current) === fingerprint(product))))
  }));
}

// Parsed per-layout data, reused across the many per-control calls. Layouts passed here must not be mutated afterwards.
const preparedLayouts = new WeakMap();
function prepare(layout) {
  let value = preparedLayouts.get(layout);
  if (!value) {
    const current = new Map();
    const examples = [];
    for (const action of layout.actions()) {
      const key = situationKey(action);
      if (!current.has(key)) current.set(key, []);
      current.get(key).push(action);
      examples.push({ key, binds: action.binds.map(binding => ({ input: binding.input, parsed: parseInput(binding.input), kind: inputKind(binding.input) })).filter(binding => binding.parsed && !binding.parsed.blank) });
    }
    value = { current, examples, slots: slotIdentities(layout), eligible: new Map() };
    preparedLayouts.set(layout, value);
  }
  return value;
}
export function suggestBindings(layout, control, references, situation = '', overrides = {}) {
  const { current, slots: currentSlots, eligible } = prepare(layout);
  const targetInput = parseInput(control.input);
  if (!targetInput || targetInput.blank) return [];
  const target = currentSlots.find(slot => slot.id === targetInput.device);
  const bound = new Set(control.actions.map(situationKey));
  const candidates = new Map();
  const seenSources = new Set();
  const overridesKey = JSON.stringify(overrides);
  const isEligible = key => {
    const cacheKey = `${overridesKey}\n${situation}\n${isKeyboardMouse(control.input)}\n${key}`;
    if (!eligible.has(cacheKey)) {
      const actions = current.get(key);
      let ok = Boolean(actions && actions.length === 1 && matchesSituation(actions[0], situation, true, overrides));
      if (ok && !isKeyboardMouse(control.input)) {
        const groups = actionSituations(actions[0], overrides);
        const contexts = new Set([...groups.specific, ...groups.shared]);
        ok = !(contexts.size === 1 && contexts.has('fps'));
      }
      eligible.set(cacheKey, ok);
    }
    return eligible.get(cacheKey);
  };
  for (const reference of references) {
    if (seenSources.has(reference.digest || reference.id)) continue;
    seenSources.add(reference.digest || reference.id);
    const { examples, slots: sourceSlots } = prepare(reference.layout);
    for (const example of examples) {
      const key = example.key;
      // Historical action IDs absent from the user's imported profile are not actionable evidence.
      if (bound.has(key) || !isEligible(key)) continue;
      const actions = current.get(key);
      for (const binding of example.binds) {
        const input = binding.parsed;
        if (binding.kind !== control.kind) continue;
        if (family(targetInput.device) !== family(input.device)) continue;
        if (situation === 'fps' && (!isKeyboardMouse(control.input) || !isKeyboardMouse(binding.input))) continue;
        const slot = sourceSlots.find(item => item.id === input.device);
        const sameProduct = Boolean(target?.products.length && slot?.products.some(product => target.products.some(currentProduct => fingerprint(currentProduct) === fingerprint(product))));
        const sameToken = input.control === targetInput.control;
        const ambiguous = Boolean(target?.ambiguous || slot?.ambiguous);
        const rank = sameProduct && sameToken ? (ambiguous ? 3 : 4) : sameToken ? 2 : 1;
        const reason = sameProduct && sameToken
          ? `Same product + logical input${ambiguous ? '; multiple/uncertain interfaces' : '; physical mapping still unverified'}`
          : sameToken ? 'Same input token, not a verified device match' : `Another ${control.kind} assignment; ergonomic idea only`;
        if (!candidates.has(key)) candidates.set(key, { action: actions[0], rank, evidence: [] });
        const candidate = candidates.get(key);
        candidate.rank = Math.max(candidate.rank, rank);
        if (!candidate.evidence.some(item => item.sourceId === reference.id && item.input === binding.input)) {
          candidate.evidence.push({ sourceId: reference.id, name: reference.name, input: binding.input, product: slot?.products.join(' / ') || (isKeyboardMouse(binding.input) ? 'Keyboard/mouse' : 'Unresolved reference device'), reason, rank });
        }
      }
    }
  }
  // Within a rank, agreement across more independent reference files makes a candidate more likely.
  const support = candidate => new Set(candidate.evidence.filter(item => item.rank === candidate.rank).map(item => item.sourceId)).size;
  return [...candidates.values()].map(candidate => ({ ...candidate, evidence: candidate.evidence.sort((a, b) => b.rank - a.rank) }))
    .map(candidate => ({ ...candidate, support: support(candidate) }))
    .sort((a, b) => b.rank - a.rank || b.support - a.support || a.action.name.localeCompare(b.action.name));
}
