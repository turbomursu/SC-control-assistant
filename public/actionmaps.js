// Reading actionmaps XML without a DOM, and the one rule for which rebinds count as bindings.
// Used by the browser pages (through Layout, which keeps its DOM for editing) and by Node tools such as the MFD
// charts watcher, so every part of the app lists the same bindings for the same file.

const entities = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = value => value.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, name) => {
  if (name[0] === '#') return String.fromCodePoint(name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1)));
  if (Object.hasOwn(entities, name)) return entities[name];
  throw new Error(`Invalid XML: unknown entity ${whole}.`);
});

// Comments, CDATA, processing instructions, start/end/empty tags, or a stray "<" (always an error).
const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[^\s=/>"'<]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|</g;
const ATTR = /([^\s=/>"'<]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** @typedef {{ tag: string, attrs: Record<string, string>, children: XmlElement[] }} XmlElement */
/** @typedef {{ index: number, input: string, attrs: Record<string, string> }} Binding */
/** @typedef {{ id: string, map: string, name: string, binds: Binding[] }} Action */
/** @typedef {{ device: string, control: string, blank: boolean }} ParsedInput */
/** @template {Action} [A=Action] @typedef {{ action: A, input: string, combo: boolean, activationMode: string, multiTap: string }} BindingEntry */

// Minimal well-formed XML -> { tag, attrs, children } tree of elements (text is ignored).
/** @param {string} xml @returns {XmlElement} */
export function parseXml(xml) {
  if (typeof xml !== 'string' || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('XML must not contain a DTD or entity declarations.');
  const top = { tag: '', attrs: {}, children: [] };
  const stack = [top];
  for (const m of xml.matchAll(TOKEN)) {
    const [whole, closing, tag, attrText, empty] = m;
    if (!tag) {
      if (whole === '<') throw new Error('Invalid XML. Nothing was imported.');
      continue;
    }
    if (closing) {
      if (attrText.trim() || empty || stack.length < 2 || stack[stack.length - 1].tag !== tag) throw new Error('Invalid XML. Nothing was imported.');
      stack.pop();
      continue;
    }
    const attrs = {};
    for (const a of attrText.matchAll(ATTR)) {
      if (Object.hasOwn(attrs, a[1])) throw new Error('Invalid XML. Nothing was imported.');
      attrs[a[1]] = decode(a[2] ?? a[3]);
    }
    const node = { tag, attrs, children: [] };
    stack[stack.length - 1].children.push(node);
    if (!empty) stack.push(node);
  }
  if (stack.length !== 1 || top.children.length !== 1) throw new Error('Invalid XML. Nothing was imported.');
  return top.children[0];
}

const kids = (node, tag) => node.children.filter(child => child.tag === tag);

// The profile element holding the actionmaps: the single <ActionProfiles> of a saved actionmaps.xml, or the
// <ActionMaps> root of an exported layout. Same rules as Layout.
export function profileOf(root, childrenOf, tagOf) {
  if (tagOf(root) !== 'ActionMaps') throw new Error('Expected an ActionMaps layout or saved actionmaps.xml.');
  const profiles = childrenOf(root, 'ActionProfiles');
  if (profiles.length > 1) throw new Error('Multiple ActionProfiles are ambiguous. Export one profile from Star Citizen first.');
  return profiles[0] || root;
}

// Actions in the same shape as Layout.actions() (without DOM nodes): [{ id, map, name, binds: [{ index, input, attrs }] }].
/** @param {string} xml @returns {Action[]} */
export function readActions(xml) {
  const profile = profileOf(parseXml(xml), kids, node => node.tag);
  return kids(profile, 'actionmap').flatMap((map, mi) => kids(map, 'action').map((node, ai) => ({
    id: `${mi}:${ai}`, map: map.attrs.name || '', name: node.attrs.name || '',
    binds: kids(node, 'rebind').map((binding, index) => ({ index, input: binding.attrs.input ?? '', attrs: binding.attrs }))
  })));
}

const inputPattern = /^(js[1-9]\d*|kb[1-9]\d*|mo[1-9]\d*|gp[1-9]\d*)_([a-z0-9_+ -]*)$/;
/** @param {string} input @returns {ParsedInput | null} */
export function parseInput(input) {
  const match = input.match(inputPattern);
  return match ? { device: match[1], control: match[2], blank: !match[2].trim() } : null;
}

// Explicit, nonblank rebinds only, keyed by single input (js1_button3). Blank per-device overrides are unbinds, and
// defaults absent from the XML are not invented. A combo (js1_button3+button4) is listed under each of its inputs.
// Entry: { action, input, combo, activationMode, multiTap }, where action is the given action object.
/** @template {Action} A @param {Iterable<A>} actions @returns {Map<string, BindingEntry<A>[]>} */
export function explicitBindings(actions) {
  const index = new Map();
  for (const action of actions) for (const binding of action.binds) {
    const parsed = parseInput(binding.input);
    if (!parsed || parsed.blank) continue;
    const parts = parsed.control.split('+');
    const entry = {
      action, input: binding.input, combo: parts.length > 1,
      activationMode: binding.attrs.activationMode || '', multiTap: binding.attrs.multiTap || ''
    };
    for (const part of parts.filter(Boolean)) {
      const input = `${parsed.device}_${part}`;
      if (!index.has(input)) index.set(input, []);
      index.get(input).push(entry);
    }
  }
  return index;
}
