import { Layout, children, label, parseInput, validateInput } from './model.js';
import { devices, initialAnchors, orionTemplateVersion, upgradeDeviceTemplates } from './devices.js';
import { situations, situationKey, actionSituations, matchesSituation, validateSituationOverrides } from './situations.js';

const $ = selector => document.querySelector(selector);
let layout = null;
let state = { version: 1, orionTemplateVersion, xml: '', anchors: initialAnchors(), slotNotes: {}, situationOverrides: {}, source: {}, headerXml: '' };
let revision = 0;
let generation = 0;
let savedGeneration = 0;
let saveTimer;
let saveChain = Promise.resolve();
let selectedDevice = 'orion';
let selectedSituation = '';
let selectedView = 0;
let photoZoom = 1;
let calloutItems = [];
let selectedAction = null;
let selectedAnchor = null;
let pendingConnection = null;
let mappingId = null;
let dragging = null;
let capture = false;
let monitoring = false;
let settingsTargets = [];
const heldModifiers = new Set();
const history = [];
const future = [];

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(text, handler, className = '') {
  const node = element('button', className, text);
  node.type = 'button';
  node.addEventListener('click', safe(handler));
  return node;
}
function notify(text, error = false) {
  const node = $('#message');
  node.hidden = false;
  node.className = error ? 'error' : '';
  node.replaceChildren(document.createTextNode(text));
  if (error) {
    const dialog = document.querySelector('dialog[open]');
    if (dialog) {
      let message = dialog.querySelector('.dialog-message');
      if (!message) {
        message = element('p', 'dialog-message warning');
        message.setAttribute('role', 'alert');
        dialog.prepend(message);
      }
      message.textContent = text;
      message.scrollIntoView({ block: 'nearest' });
    }
  }
}
function safe(handler) {
  return async event => {
    document.querySelectorAll('.dialog-message').forEach(node => node.remove());
    try { await handler(event); }
    catch (error) { notify(error.message, true); console.error(error); }
  };
}
async function api(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(15000) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Request failed: ${response.status}`);
  return data;
}
function requireLayout() { if (!layout) throw new Error('Import a LIVE XML profile first.'); }
const isFps = () => selectedSituation === 'fps';
function isKeyboardMouse(input) {
  const device = parseInput(input)?.device;
  return Boolean(device && /^(kb|mo)\d+$/.test(device));
}
function editableBindings(action) {
  return isFps() ? action.binds.filter(binding => isKeyboardMouse(binding.input)) : action.binds;
}
function validateEditorInput(input) {
  const parsed = validateInput(input);
  if (isFps() && !isKeyboardMouse(input)) throw new Error('FPS accepts keyboard and mouse inputs only (kbN_ or moN_). Existing controller bindings are preserved outside this view.');
  return parsed;
}
function snapshot() {
  return structuredClone({ ...state, xml: layout ? layout.xml() : state.xml });
}
function validateWorkspace(candidate) {
  if (!candidate || candidate.version !== 1 || !Array.isArray(candidate.anchors) || candidate.anchors.length > 3000) throw new Error('Not a supported editor project backup.');
  const parsed = new Layout(candidate.xml);
  const ids = new Set();
  for (const anchor of candidate.anchors) {
    const device = devices.find(item => item.id === anchor.device);
    if (!device || !Number.isInteger(anchor.view) || anchor.view < 0 || anchor.view >= device.images.length ||
        typeof anchor.id !== 'string' || ids.has(anchor.id) || typeof anchor.name !== 'string' ||
        !Number.isFinite(anchor.x) || !Number.isFinite(anchor.y) || anchor.x < 0 || anchor.x > 100 || anchor.y < 0 || anchor.y > 100 ||
        !['button', 'axis'].includes(anchor.kind) || typeof anchor.input !== 'string' || typeof anchor.evidence !== 'string') throw new Error('Invalid anchor in project backup.');
    ids.add(anchor.id);
    if (anchor.input) {
      const input = validateInput(anchor.input);
      if (!input.device.startsWith('js') || input.blank || !anchor.evidence.trim()) throw new Error('A calibrated anchor needs a joystick input and evidence.');
    }
  }
  if (candidate.headerXml) new Layout(candidate.headerXml);
  validateSituationOverrides(candidate.situationOverrides);
  return parsed;
}
function restoreSnapshot(candidate) {
  // Upgrade first: an older project can hold spots for a retired device, which validation would reject.
  const next = structuredClone(candidate);
  const upgraded = upgradeDeviceTemplates(next);
  const parsed = validateWorkspace(next);
  state = next;
  state.slotNotes ||= {};
  state.situationOverrides ||= {};
  state.source ||= {};
  layout = parsed;
  if (!layout.actions().some(action => action.id === selectedAction)) selectedAction = layout.actions()[0]?.id || null;
  if (!state.anchors.some(anchor => anchor.id === selectedAnchor)) selectedAnchor = null;
  return upgraded;
}
function queueSave() {
  generation++;
  $('#saveStatus').textContent = 'Unsaved changes...';
  $('#saveStatus').classList.remove('error');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => save().catch(() => {}), 600);
}
async function save() {
  requireLayout();
  clearTimeout(saveTimer);
  const next = snapshot();
  const targetGeneration = generation;
  const operation = saveChain.catch(() => {}).then(async () => {
    try {
      const result = await api('/api/workspace', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision, workspace: next }) });
      revision = result.revision;
      savedGeneration = targetGeneration;
      $('#saveStatus').textContent = savedGeneration === generation ? `Saved locally · ${new Date().toLocaleTimeString()}` : 'More changes waiting to save...';
      $('#saveStatus').classList.remove('error');
    } catch (error) {
      $('#saveStatus').textContent = 'NOT SAVED · Download a project backup';
      $('#saveStatus').classList.add('error');
      notify(`Local save failed: ${error.message}`, true);
      throw error;
    }
  });
  saveChain = operation;
  return operation;
}
function mutate(change) {
  requireLayout();
  const before = snapshot();
  try { change(); }
  catch (error) { restoreSnapshot(before); throw error; }
  history.push(before);
  if (history.length > 50) history.shift();
  future.length = 0;
  queueSave();
  render();
}
function render() {
  renderSource();
  renderDevices();
  renderSituations();
  renderActions();
  renderAnchors();
  renderInspector();
  if (layout) updateKnownInputs();
  $('#undo').disabled = !history.length;
  $('#redo').disabled = !future.length;
  requestAnimationFrame(drawWires);
}
function renderSource() {
  $('#sourceName').textContent = state.source.name || 'No profile loaded';
  $('#sourceDetail').textContent = state.source.build ? `Installed ${state.source.build} · source saved ${new Date(state.source.modified).toLocaleDateString()}` : 'Imported actions only · no default bindings inferred';
  renderActionGroups();
}
function situationActions() {
  return layout ? layout.actions().filter(action => matchesSituation(action, selectedSituation, $('#includeShared').checked, state.situationOverrides)) : [];
}
function renderActionGroups() {
  const maps = [...new Set(situationActions().map(action => action.map))];
  const previous = $('#mapFilter').value;
  $('#mapFilter').replaceChildren(new Option('All action groups', ''), ...maps.map(map => new Option(label(map), map)));
  if (maps.includes(previous)) $('#mapFilter').value = previous;
}
function renderDevices() {
  const fps = isFps();
  for (const selector of ['#viewButtons', '.diagram-tools', '#imageScroll', '#controllerLegend', '#slotsButton', '#settingsButton', '#photoHint']) $(selector).hidden = fps;
  $('#fpsSurface').hidden = !fps;
  $('#search').placeholder = fps ? 'Search actions or kb1_mouse1...' : 'Search actions or js1_button20...';
  $('#actionHelp').textContent = fps ? 'Drag an action circle onto a key or mouse input below. Or use keyboard capture / manual entry in the inspector.' : 'Drag an action\'s circle onto a picture anchor. Or select an action, then an anchor and Connect.';
  $('#bindFilter option[value=device]').disabled = fps;
  $('#bindFilter option[value=device]').hidden = fps;
  if (fps) {
    $('#deviceTabs').replaceChildren(element('span', 'keyboard-device', 'Keyboard & mouse only'));
    $('#deviceName').textContent = 'Keyboard & mouse';
    $('#deviceDetail').textContent = 'FPS input editing · keyboard and mouse only';
    $('#deviceNote').textContent = 'Existing controller entries remain in the XML but are not displayed or edited in FPS. Use All situations to access them.';
    renderKeyboardMouse();
    return;
  }
  const device = devices.find(item => item.id === selectedDevice);
  $('#deviceTabs').replaceChildren(...devices.map(item => {
    const node = button(item.name, () => {
      selectedDevice = item.id; selectedView = 0; selectedAnchor = null; photoZoom = 1;
      renderDevices(); renderAnchors(); renderActions(); renderInspector(); requestAnimationFrame(drawWires);
    }, item.id === selectedDevice ? 'active' : '');
    node.dataset.device = item.id;
    return node;
  }));
  $('#deviceName').textContent = device.name;
  $('#deviceDetail').textContent = device.detail;
  $('#deviceNote').textContent = device.note;
  $('#viewButtons').replaceChildren(...device.images.map((_, index) => button(`View ${index + 1}`, () => {
    selectedView = index; selectedAnchor = null; renderDevices(); renderAnchors(); renderInspector(); requestAnimationFrame(drawWires);
  }, index === selectedView ? 'active' : '')));
  const source = `/assets/${device.images[selectedView]}`;
  if ($('#deviceImage').getAttribute('src') !== source) $('#deviceImage').src = source;
  $('#deviceImage').alt = `${device.name} reference photograph, view ${selectedView + 1}`;
  requestAnimationFrame(fitPicture);
}
function renderKeyboardMouse() {
  const keyRows = [
    ['1','2','3','4','5','6','7','8','9','0'],
    ['q','w','e','r','t','y','u','i','o','p'],
    ['a','s','d','f','g','h','j','k','l'],
    ['z','x','c','v','b','n','m'],
    ['tab','lshift','lctrl','lalt','space','enter']
  ];
  const makeInput = (name, input) => {
    const node = button(name, () => connectKeyboardMouse(selectedAction, input), 'key-input');
    node.dataset.input = input;
    node.title = `Assign ${input} to the selected action`;
    node.setAttribute('aria-label', `Assign ${input}`);
    return node;
  };
  $('#keyboardKeys').replaceChildren(...keyRows.map(keys => {
    const row = element('div', 'key-row');
    row.append(...keys.map(key => makeInput(key.toUpperCase(), `kb1_${key}`)));
    return row;
  }));
  $('#mouseKeys').replaceChildren(...[
    ['Left button', 'kb1_mouse1'], ['Right button', 'kb1_mouse2'], ['Middle button', 'kb1_mouse3'],
    ['Mouse 4', 'kb1_mouse4'], ['Mouse 5', 'kb1_mouse5'],
    ['Wheel up', 'kb1_mwheel_up'], ['Wheel down', 'kb1_mwheel_down']
  ].map(([name, input]) => makeInput(name, input)));
}
function connectKeyboardMouse(actionId, input) {
  requireLayout();
  if (!actionId) throw new Error('Select an action first.');
  validateEditorInput(input);
  mutate(() => layout.bind(actionId, input));
  notify(`Connected ${label(layout.action(actionId).name)} to ${input}.`);
}
function visibleActions() {
  if (!layout) return [];
  const query = $('#search').value.toLowerCase().trim();
  const group = $('#mapFilter').value;
  const filter = $('#bindFilter').value;
  const inputs = new Set(state.anchors.filter(anchor => anchor.device === selectedDevice && anchor.input).map(anchor => anchor.input));
  const actions = situationActions().filter(action => {
    const bindings = editableBindings(action);
    if (group && action.map !== group) return false;
    if (query && ![action.name, action.map, label(action.name), ...bindings.map(binding => binding.input)].some(text => text.toLowerCase().includes(query))) return false;
    if (filter === 'explicit' && !bindings.some(binding => binding.input && !parseInput(binding.input)?.blank)) return false;
    if (filter === 'blank' && !bindings.some(binding => parseInput(binding.input)?.blank)) return false;
    if (filter === 'device' && !bindings.some(binding => inputs.has(binding.input))) return false;
    return true;
  });
  if (selectedSituation) {
    const isShared = action => !actionSituations(action, state.situationOverrides).specific.includes(selectedSituation);
    actions.sort((a, b) => Number(isShared(a)) - Number(isShared(b)));
  }
  return actions;
}
function renderSituations() {
  $('#situationTabs').replaceChildren(...[{ id: '', name: 'All situations' }, ...situations].map(situation => {
    const node = button(situation.name, () => {
      selectedSituation = situation.id;
      capture = false;
      dragging = null;
      if (isFps()) {
        selectedAnchor = null;
        $('#calibrateMode').checked = false;
        if ($('#bindFilter').value === 'device') $('#bindFilter').value = 'explicit';
      }
      renderActionGroups();
      const visible = visibleActions();
      if (!visible.some(action => action.id === selectedAction)) selectedAction = visible[0]?.id || null;
      $('#actions').scrollTop = 0;
      render();
    }, situation.id === selectedSituation ? 'active' : '');
    node.dataset.situation = situation.id;
    node.setAttribute('aria-pressed', String(situation.id === selectedSituation));
    return node;
  }));
  $('#includeShared').disabled = !selectedSituation;
  const current = situations.find(situation => situation.id === selectedSituation);
  $('#situationDescription').textContent = current ? `${current.description}. Suggested view only; groups can overlap. Edit groups in the action inspector.` : 'Suggested situation groups, not game-mode gating. Unsorted actions remain here. XML exports always include every action.';
}
function inputLabel(input) {
  const parsed = parseInput(input);
  if (!parsed) return input || '(missing input attribute)';
  return parsed.blank ? `${parsed.device}: defaults suppressed` : input;
}
function renderActions() {
  const actions = visibleActions();
  $('#actionCount').textContent = `${actions.length} / ${layout?.actions().length || 0}`;
  const scroll = $('#actions').scrollTop;
  $('#actions').replaceChildren(...actions.map(action => {
    const row = element('div', `action${action.id === selectedAction ? ' selected' : ''}`);
    row.dataset.action = action.id;
    row.tabIndex = 0;
    row.setAttribute('role', 'button');
    row.setAttribute('aria-label', `${label(action.name)}, ${action.map}`);
    row.append(element('span', 'action-name', label(action.name)), element('small', '', action.map));
    row.append(element('small', 'binding-summary', editableBindings(action).filter(binding => !parseInput(binding.input)?.blank).map(binding => inputLabel(binding.input)).join(' · ') || (isFps() ? 'No explicit keyboard/mouse input; defaults unspecified' : 'Per-device overrides / defaults unspecified')));
    if (selectedSituation) {
      const groups = actionSituations(action, state.situationOverrides);
      row.append(element('small', 'situation-badge', groups.customized ? 'Custom group' : groups.specific.includes(selectedSituation) ? 'Suggested for this situation' : 'Shared control'));
    }
    const connector = button('', () => selectAction(action.id), 'connector');
    connector.title = 'Drag to a physical control anchor';
    connector.setAttribute('aria-label', `Connect ${label(action.name)}`);
    connector.addEventListener('pointerdown', event => {
      if (event.button !== 0 || $('#calibrateMode').checked) return;
      event.preventDefault();
      event.stopPropagation();
      selectedAction = action.id;
      // Keep the drag source in place until pointerup.
      for (const card of $('#actions').children) card.classList.toggle('selected', card.dataset.action === selectedAction);
      renderInspector();
      dragging = { kind: 'wire', action: action.id, x: event.clientX, y: event.clientY };
      drawWires();
    });
    row.append(connector);
    row.addEventListener('click', event => { if (!event.target.closest('.connector')) selectAction(action.id); });
    row.addEventListener('keydown', event => { if (event.target === row && ['Enter', ' '].includes(event.key)) { event.preventDefault(); selectAction(action.id); } });
    return row;
  }));
  if (!actions.length) $('#actions').append(element('p', 'empty', layout ? 'No matching actions. Try All situations, All imported actions, or clear the search/action group.' : 'Read the LIVE profile or import XML to begin.'));
  $('#actions').scrollTop = scroll;
  requestAnimationFrame(drawWires);
}
function selectAction(id) {
  capture = false;
  selectedAction = id;
  renderActions(); renderInspector(); renderAnchors();
}
function boundBySituation() {
  // Explicit nonblank bindings only; blank overrides suppress defaults and are not controls.
  const map = new Map();
  for (const action of situationActions()) for (const binding of action.binds) {
    if (!binding.input || parseInput(binding.input)?.blank) continue;
    if (!map.has(binding.input)) map.set(binding.input, []);
    if (!map.get(binding.input).includes(action)) map.get(binding.input).push(action);
  }
  return map;
}
function renderAnchors() {
  if (isFps()) { $('#anchors').replaceChildren(); requestAnimationFrame(drawWires); return; }
  const anchors = state.anchors.filter(anchor => anchor.device === selectedDevice && anchor.view === selectedView);
  const bound = boundBySituation();
  const situationName = situations.find(item => item.id === selectedSituation)?.name;
  calloutItems = [];
  $('#anchors').classList.toggle('labels', $('#showLabels').checked);
  $('#anchors').replaceChildren(...anchors.map(anchor => {
    const node = button('', () => {
      if (dragging) return;
      selectedAnchor = anchor.id;
      for (const item of $('#anchors').children) item.classList.toggle('selected', item.dataset.anchor === anchor.id);
      for (const item of $('#callouts').querySelectorAll('.callout')) item.classList.toggle('selected', item.dataset.callout === anchor.id);
      renderInspector();
    }, `anchor ${anchor.kind}${anchor.input ? ' mapped' : ''}${selectedAnchor === anchor.id ? ' selected' : ''}`);
    node.dataset.anchor = anchor.id;
    node.style.left = `${anchor.x}%`; node.style.top = `${anchor.y}%`;
    const actions = anchor.input ? bound.get(anchor.input) || [] : [];
    node.title = `${anchor.name} · ${anchor.input || 'Not calibrated'}${actions.length ? `\n${situationName ? `${situationName} ` : ''}bound actions:\n${actions.map(action => `• ${label(action.name)}`).join('\n')}` : anchor.input ? `\nNo explicit ${situationName ? `${situationName} ` : ''}binding` : ''}`;
    node.setAttribute('aria-label', node.title);
    node.append(element('span', 'anchor-label', `${anchor.name} · ${anchor.input || '?'}`));
    if (actions.length) { node.classList.add('has-actions'); calloutItems.push({ anchor, actions }); }
    node.addEventListener('dblclick', safe(() => openMapping(anchor.id)));
    node.addEventListener('pointerdown', event => {
      if (!$('#calibrateMode').checked || event.button !== 0 || !layout) return;
      event.preventDefault(); event.stopPropagation();
      selectedAnchor = anchor.id;
      dragging = { kind: 'anchor', id: anchor.id, original: { x: anchor.x, y: anchor.y }, x: event.clientX, y: event.clientY };
      node.setPointerCapture(event.pointerId);
    });
    return node;
  }));
  layoutCallouts();
  requestAnimationFrame(drawWires);
}
// View-only labels in side columns with leader lines; stacked so crowded hats/buttons stay readable.
function layoutCallouts() {
  const layer = $('#callouts');
  layer.replaceChildren();
  const picture = $('#picture');
  const width = picture.clientWidth, height = picture.clientHeight;
  if (isFps() || !$('#showBound').checked || !calloutItems.length || !width || !height) return;
  const margin = Math.max(0, ($('#imageScroll').clientWidth - width) / 2);
  const outside = margin >= 130;
  const columnWidth = outside ? Math.min(230, margin - 14) : Math.max(110, Math.min(190, width * .3));
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'callout-lines');
  layer.append(svg);
  for (const left of [true, false]) {
    const items = calloutItems.filter(item => (item.anchor.x < 50) === left).map(({ anchor, actions }) => {
      const box = element('div', `callout${actions.some(action => action.id === selectedAction) ? ' current' : ''}${anchor.id === selectedAnchor ? ' selected' : ''}`);
      box.dataset.callout = anchor.id;
      box.style.width = `${columnWidth}px`;
      box.append(element('span', 'callout-control', anchor.name));
      for (const action of actions.slice(0, 3)) box.append(element('span', action.id === selectedAction ? 'callout-action active' : 'callout-action', label(action.name)));
      if (actions.length > 3) box.append(element('span', 'callout-more', `+${actions.length - 3} more (hover the anchor)`));
      box.title = actions.map(action => label(action.name)).join('\n');
      layer.append(box);
      return { box, x: anchor.x / 100 * width, y: anchor.y / 100 * height, height: box.offsetHeight };
    }).sort((a, b) => a.y - b.y);
    let cursor = 0;
    for (const item of items) { item.top = Math.max(cursor, item.y - item.height / 2); cursor = item.top + item.height + 4; }
    let limit = height;
    for (const item of [...items].reverse()) { if (item.top + item.height > limit) item.top = limit - item.height; limit = item.top - 4; }
    for (const item of items) {
      const x = left ? (outside ? -columnWidth - 10 : 4) : (outside ? width + 10 : width - columnWidth - 4);
      item.box.style.left = `${x}px`; item.box.style.top = `${item.top}px`;
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      const startX = left ? x + columnWidth : x, startY = item.top + Math.min(item.height / 2, 14);
      line.setAttribute('d', `M${startX},${startY} L${startX + (left ? 10 : -10)},${startY} L${item.x},${item.y}`);
      if (item.box.classList.contains('current')) line.classList.add('current');
      svg.append(line);
    }
  }
}
function currentAnchor() { return state.anchors.find(anchor => anchor.id === selectedAnchor); }
function renderInspector() {
  const container = $('#selectedAction');
  container.replaceChildren();
  if (!layout || !selectedAction) {
    container.append(element('h2', '', 'Select an action'), element('p', 'hint', 'Import your LIVE XML, then select an action on the left.'));
  } else {
    const action = layout.action(selectedAction);
    container.append(element('h2', '', label(action.name)), element('code', '', `${action.map} / ${action.name}`));
    const groups = actionSituations(action, state.situationOverrides);
    const groupDetails = element('details', 'situation-editor');
    groupDetails.append(element('summary', '', `Situation groups (${groups.customized ? 'custom' : 'suggested'})`));
    groupDetails.append(element('p', 'hint', 'An action can belong to several situations. This changes the editor view only, never the XML or game behavior.'));
    const fields = element('div', 'situation-choices');
    for (const situation of situations) {
      const choice = element('label');
      const checkbox = element('input'); checkbox.type = 'checkbox'; checkbox.value = situation.id;
      checkbox.checked = groups.specific.includes(situation.id) || groups.shared.includes(situation.id);
      choice.append(checkbox, document.createTextNode(` ${situation.name}${groups.shared.includes(situation.id) ? ' (shared)' : ''}`));
      fields.append(choice);
    }
    groupDetails.append(fields);
    groupDetails.append(button('Save situation groups', () => {
      const selected = [...fields.querySelectorAll('input:checked')].map(input => input.value);
      mutate(() => { state.situationOverrides[situationKey(action)] = selected; });
      notify('Situation groups saved locally. XML bindings are unchanged.');
    }, 'small'));
    groupDetails.append(button('Use suggested groups', () => {
      mutate(() => { delete state.situationOverrides[situationKey(action)]; });
    }, 'small'));
    container.append(groupDetails);
    if (!matchesSituation(action, selectedSituation, $('#includeShared').checked, state.situationOverrides)) container.append(element('p', 'warning', 'This action is outside the selected situation. Choose All situations to see it in the list.'));
    const bindings = editableBindings(action);
    if (bindings.length !== action.binds.length) container.append(element('p', 'hint', `${action.binds.length - bindings.length} controller/other entries hidden in FPS and preserved in XML.`));
    for (const binding of bindings) {
      const row = element('div', 'binding-row');
      const input = element('input');
      input.value = binding.input;
      input.setAttribute('aria-label', `Binding ${binding.index + 1}`);
      const controls = element('div', 'row-buttons');
      controls.append(button('Update', () => {
        validateEditorInput(input.value);
        mutate(() => layout.bind(action.id, input.value, binding.index));
      }));
      controls.append(button('Remove override', () => {
        if (confirm('Remove only this override? Star Citizen may restore a default. To suppress defaults use Unbind device instead.')) mutate(() => layout.remove(action.id, binding.index));
      }));
      row.append(input, controls);
      const parsed = parseInput(binding.input);
      if (parsed?.blank) row.append(element('p', 'hint', `Only ${parsed.device} defaults are suppressed, not the whole action.`));
      if (binding.node.attributes.length > 1) row.append(element('p', 'hint', 'Additional XML attributes retained.'));
      container.append(row);
    }
    const manualLabel = element('label', '', isFps() ? 'Assign keyboard / mouse input' : 'Assign keyboard / mouse / joystick input');
    manualLabel.htmlFor = 'bindingInput';
    const input = element('input'); input.id = 'bindingInput'; input.placeholder = isFps() ? 'kb1_z, kb1_mouse1, mo1_maxis_z...' : 'kb1_z, js2_x, js1_button20...'; input.autocomplete = 'off'; input.setAttribute('list', 'knownInputs');
    const controls = element('div', 'actions');
    controls.append(button('Add binding', () => {
      const value = input.value.trim();
      if (validateEditorInput(value).blank) throw new Error('Use Unbind device for a blank override.');
      mutate(() => layout.bind(action.id, value));
      notify(`Added ${value} to ${action.name}.`);
    }, 'primary small'));
    controls.append(button(capture ? 'Press a key...' : 'Capture keyboard', () => {
      capture = !capture;
      heldModifiers.clear();
      renderInspector();
      if (capture) notify('Press the full key combination now. Review the captured SC token, then Add binding. Browser-reserved shortcuts may not be captured.');
    }, 'small'));
    const unbindRow = element('div', 'input-pair');
    const device = element('input'); device.value = isFps() ? 'kb1' : 'js1'; device.setAttribute('aria-label', 'Device to unbind'); device.title = isFps() ? 'kb1 or mo1' : 'For example js1 or kb1';
    unbindRow.append(device, button('Unbind device', () => {
      const prefix = device.value.trim();
      validateEditorInput(`${prefix}_ `);
      if (confirm(`Suppress all ${prefix} bindings/defaults for ${action.name}? Other devices are unaffected.`)) mutate(() => layout.unbind(action.id, prefix));
    }, 'small'));
    container.append(manualLabel, input, controls, unbindRow);
    container.append(element('p', 'hint', 'Add preserves other inputs. Update changes just that row. kb1_z is the keyboard Z key, not a joystick axis.'));
    const nonblank = bindings.filter(binding => parseInput(binding.input) && !parseInput(binding.input).blank);
    const reused = layout.actions().filter(other => other.id !== action.id && other.binds.some(binding => nonblank.some(input => input.input === binding.input)));
    if (reused.length) {
      const details = element('details');
      details.append(element('summary', '', `Inputs also used by ${reused.length} actions (not necessarily conflicts)`));
      details.append(element('p', 'hint', reused.map(other => `${other.map} / ${other.name}`).join('\n')));
      container.append(details);
    }
  }
  const anchorPanel = $('#anchorInspector');
  anchorPanel.hidden = isFps();
  if (isFps()) return;
  anchorPanel.replaceChildren(element('span', 'eyebrow', 'PHYSICAL ANCHOR'));
  const anchor = currentAnchor();
  if (!anchor) { anchorPanel.append(element('p', 'hint', 'Select a picture anchor to calibrate, connect or rename it. Double-click opens calibration.')); return; }
  anchorPanel.append(element('h2', '', anchor.name), element('p', anchor.input ? '' : 'warning', anchor.input || 'Uncalibrated · no SC input assigned'));
  if (anchor.evidence) anchorPanel.append(element('p', 'hint', anchor.evidence));
  const buttons = element('div', 'actions');
  buttons.append(button(anchor.input ? 'Edit mapping' : 'Calibrate mapping', () => openMapping(anchor.id), 'small'));
  const connect = button('Connect selected action', () => connectAnchor(selectedAction, anchor.id), 'primary small');
  connect.disabled = !selectedAction;
  buttons.append(connect);
  buttons.append(button('Delete anchor', () => {
    if (confirm('Delete this visual anchor? Existing XML bindings are not deleted.')) mutate(() => { state.anchors = state.anchors.filter(item => item.id !== anchor.id); selectedAnchor = null; });
  }, 'small'));
  anchorPanel.append(buttons, element('p', 'hint', `${anchor.kind === 'axis' ? 'Axis' : 'Button / hat'} · ${devices.find(device => device.id === anchor.device).name}`));
  if (anchor.input && layout) {
    const assigned = layout.actions().filter(action => action.binds.some(binding => binding.input === anchor.input));
    anchorPanel.append(element('p', 'hint', `${assigned.length} actions use ${anchor.input}.`));
    for (const action of assigned) anchorPanel.append(button(label(action.name), () => { selectedSituation = ''; renderActionGroups(); renderSituations(); $('#search').value = action.name; $('#mapFilter').value = ''; $('#bindFilter').value = 'all'; selectAction(action.id); }, 'small'));
  }
}
function openMapping(id, actionId = null) {
  requireLayout();
  if (isFps()) throw new Error('FPS uses keyboard and mouse only. Switch situations to calibrate a controller.');
  capture = false;
  const anchor = state.anchors.find(item => item.id === id);
  if (!anchor) throw new Error('Anchor no longer exists.');
  mappingId = id; pendingConnection = actionId;
  $('#mappingTitle').textContent = actionId ? `Calibrate, then connect ${label(layout.action(actionId).name)}` : 'Map this physical control';
  $('#anchorName').value = anchor.name;
  $('#anchorKind').value = anchor.kind;
  $('#anchorInput').value = anchor.input;
  $('#anchorEvidence').value = anchor.evidence;
  $('#anchorConfirmed').checked = false;
  $('#mappingForm button[type=submit]').textContent = actionId ? 'Save mapping & connect' : 'Save mapping';
  $('#mappingDialog').showModal();
}
function connectAnchor(actionId, anchorId) {
  requireLayout();
  if (isFps()) throw new Error('FPS uses keyboard and mouse only.');
  if (!actionId) throw new Error('Select an action first.');
  const anchor = state.anchors.find(item => item.id === anchorId);
  selectedAnchor = anchorId; selectedAction = actionId;
  if (!anchor.input) { openMapping(anchorId, actionId); renderInspector(); return; }
  mutate(() => layout.bind(actionId, anchor.input));
  notify(`Connected ${label(layout.action(actionId).name)} to ${anchor.name} (${anchor.input}).`);
}
function point(node) {
  const rect = node.getBoundingClientRect();
  const board = $('#workbench').getBoundingClientRect();
  return { x: rect.x + rect.width / 2 - board.x, y: rect.y + rect.height / 2 - board.y };
}
function curve(from, to, preview = false) {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  const span = Math.max(60, Math.abs(to.x - from.x) * .45);
  path.setAttribute('d', `M${from.x},${from.y} C${from.x + span},${from.y} ${to.x - span},${to.y} ${to.x},${to.y}`);
  if (preview) path.classList.add('preview');
  return path;
}
function drawWires() {
  const svg = $('#wires'); svg.replaceChildren();
  $('#connectionCount').textContent = '';
  if (!layout || !selectedAction) return;
  const connector = [...$('#actions').querySelectorAll('.action')].find(row => row.dataset.action === selectedAction)?.querySelector('.connector');
  if (!connector) { $('#connectionCount').textContent = 'Selected action is outside this filter'; return; }
  const list = $('#actions').getBoundingClientRect();
  const fromRect = connector.getBoundingClientRect();
  if (fromRect.top < list.top || fromRect.bottom > list.bottom) return;
  const from = point(connector);
  const action = layout.action(selectedAction);
  let count = 0;
  if (isFps()) {
    const viewport = $('#fpsSurface').getBoundingClientRect();
    for (const node of $('#fpsSurface').querySelectorAll('[data-input]')) {
      const bounds = node.getBoundingClientRect();
      if (bounds.top < viewport.top || bounds.bottom > viewport.bottom) continue;
      if (action.binds.some(binding => binding.input === node.dataset.input)) { svg.append(curve(from, point(node))); count++; }
    }
  } else {
    for (const anchor of state.anchors.filter(item => item.device === selectedDevice && item.view === selectedView && item.input && action.binds.some(binding => binding.input === item.input))) {
      const node = [...$('#anchors').children].find(item => item.dataset.anchor === anchor.id);
      if (node) { svg.append(curve(from, point(node))); count++; }
    }
  }
  $('#connectionCount').textContent = `${count} visible connections for selected action`;
  if (dragging?.kind === 'wire') {
    const rect = $('#workbench').getBoundingClientRect();
    svg.append(curve(from, { x: dragging.x - rect.x, y: dragging.y - rect.y }, true));
  }
}

document.addEventListener('pointermove', event => {
  if (!dragging) return;
  dragging.x = event.clientX; dragging.y = event.clientY;
  if (dragging.kind === 'wire') drawWires();
  else {
    const rect = $('#picture').getBoundingClientRect();
    const node = [...$('#anchors').children].find(item => item.dataset.anchor === dragging.id);
    dragging.position = { x: Math.max(1, Math.min(99, (event.clientX - rect.x) / rect.width * 100)), y: Math.max(1, Math.min(99, (event.clientY - rect.y) / rect.height * 100)) };
    node.style.left = `${dragging.position.x}%`; node.style.top = `${dragging.position.y}%`;
  }
});
document.addEventListener('pointerup', safe(event => {
  if (!dragging) return;
  const drag = dragging; dragging = null;
  if (drag.kind === 'wire') {
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest(isFps() ? '[data-input]' : '[data-anchor]');
    if (target && isFps()) connectKeyboardMouse(drag.action, target.dataset.input);
    else if (target) connectAnchor(drag.action, target.dataset.anchor);
    else drawWires();
  } else if (drag.position) {
    mutate(() => Object.assign(state.anchors.find(anchor => anchor.id === drag.id), drag.position));
  } else { renderAnchors(); renderInspector(); }
}));
document.addEventListener('pointercancel', () => { dragging = null; renderAnchors(); drawWires(); });
$('#picture').addEventListener('click', safe(event => {
  if (!$('#calibrateMode').checked || event.target.closest('[data-anchor]') || !layout) return;
  const rect = $('#picture').getBoundingClientRect();
  const anchor = { id: crypto.randomUUID(), device: selectedDevice, view: selectedView, name: 'New physical control', x: (event.clientX - rect.x) / rect.width * 100, y: (event.clientY - rect.y) / rect.height * 100, kind: 'button', input: '', evidence: '' };
  mutate(() => { state.anchors.push(anchor); selectedAnchor = anchor.id; });
  openMapping(anchor.id);
}));
$('#mappingForm').addEventListener('submit', safe(event => {
  event.preventDefault();
  const input = $('#anchorInput').value.trim();
  const parsed = validateInput(input);
  if (!parsed.device.startsWith('js') || parsed.blank) throw new Error('Picture anchors require a nonblank joystick input such as js2_x.');
  const kind = $('#anchorKind').value;
  if (kind === 'axis' && !/^(x|y|z|rotx|roty|rotz|slider[1-9]\d*)$/.test(parsed.control)) throw new Error('For an axis use x, y, z, rotx, roty, rotz or sliderN. Buttons and hat directions use the Button kind.');
  if (kind === 'button' && !/^(button[1-9]\d*|hat[1-9]\d*_(up|down|left|right))$/.test(parsed.control)) throw new Error('Use buttonN or hatN_direction for a button, or choose Axis.');
  const evidence = $('#anchorEvidence').value.trim();
  if (!$('#anchorConfirmed').checked || !evidence) throw new Error('Confirm the mapping and record its evidence.');
  const actionId = pendingConnection;
  mutate(() => {
    Object.assign(state.anchors.find(anchor => anchor.id === mappingId), { name: $('#anchorName').value.trim(), kind, input, evidence });
    selectedAnchor = mappingId;
    if (actionId) layout.bind(actionId, input);
  });
  $('#mappingDialog').close();
  pendingConnection = null;
  notify(actionId ? `Mapping saved and real binding added: ${input}.` : `Mapping saved: ${input}. Existing bindings were not moved.`);
}));
$('#mappingDialog').addEventListener('close', () => { pendingConnection = null; monitoring = false; });
$('#monitor').addEventListener('click', () => {
  if (monitoring) return;
  monitoring = true;
  const start = performance.now();
  const baseline = new Map();
  const observed = new Map();
  function tick() {
    if (!monitoring || !$('#mappingDialog').open) return;
    for (const pad of navigator.getGamepads?.() || []) {
      if (!pad) continue;
      const key = `${pad.index}:${pad.id}`;
      if (!baseline.has(key)) baseline.set(key, [...pad.axes]);
      const buttons = pad.buttons.flatMap((value, index) => value.pressed ? [`button[${index}]`] : []);
      const axes = pad.axes.flatMap((value, index) => Math.abs(value - (baseline.get(key)[index] ?? 0)) > .15 ? [`axis[${index}]=${value.toFixed(2)}`] : []);
      if (buttons.length || axes.length) observed.set(key, `${pad.id}\nBrowser index ${pad.index} ONLY: ${[...buttons, ...axes].join(', ')}`);
    }
    $('#monitorOutput').textContent = observed.size ? [...observed.values()].join('\n\n') : 'Waiting for browser-exposed controller activity. No SC mapping will be inferred.';
    if (performance.now() - start < 15000) requestAnimationFrame(tick);
    else { monitoring = false; $('#monitorOutput').textContent += '\nObservation ended. This is NOT an SC slot/input mapping.'; }
  }
  tick();
});

const modifierCodes = { ControlLeft: 'lctrl', ControlRight: 'rctrl', ShiftLeft: 'lshift', ShiftRight: 'rshift', AltLeft: 'lalt', AltRight: 'ralt' };
const keyCodes = { Space: 'space', Enter: 'enter', Escape: 'escape', Tab: 'tab', Backspace: 'backspace', Delete: 'delete', Insert: 'insert', Home: 'home', End: 'end', PageUp: 'pgup', PageDown: 'pgdn', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Comma: 'comma', Period: 'period', Slash: 'slash', Backslash: 'backslash', Semicolon: 'semicolon', Quote: 'apostrophe', BracketLeft: 'lbracket', BracketRight: 'rbracket', Minus: 'minus', Equal: 'equals', Backquote: 'tilde', CapsLock: 'capslock' };
document.addEventListener('keydown', event => {
  if (!capture) return;
  event.preventDefault(); event.stopPropagation();
  if (modifierCodes[event.code]) { heldModifiers.add(modifierCodes[event.code]); return; }
  if (event.metaKey || event.getModifierState('AltGraph')) { capture = false; renderInspector(); notify('Windows/Meta and AltGr combinations need a manual SC input token.', true); return; }
  const key = keyCodes[event.code] || (/^Key[A-Z]$/.test(event.code) ? event.code.slice(3).toLowerCase() : /^Digit\d$/.test(event.code) ? event.code.slice(5) : /^F([1-9]|1\d|2[0-4])$/.test(event.code) ? event.code.toLowerCase() : null);
  capture = false;
  if (!key) { renderInspector(); notify(`No verified SC token for ${event.code}. Enter the exact token from a LIVE export manually.`, true); return; }
  const input = `kb1_${[...heldModifiers, key].join('+')}`;
  renderInspector();
  $('#bindingInput').value = input;
  notify(`Captured ${input}. Review this token, then Add binding.`);
}, true);
document.addEventListener('keyup', event => { if (modifierCodes[event.code]) heldModifiers.delete(modifierCodes[event.code]); });
window.addEventListener('blur', () => { heldModifiers.clear(); capture = false; });

async function importXml(xml, source, headerXml = '') {
  const parsed = new Layout(xml);
  if (layout && !confirm('Replace the current project XML? Calibration and custom situation groups will be cleared. Download a project backup first if needed. Undo is available.')) return;
  const before = layout ? snapshot() : null;
  state = { version: 1, orionTemplateVersion, xml: parsed.xml(), source, headerXml, slotNotes: {}, situationOverrides: {}, anchors: initialAnchors() };
  layout = parsed;
  selectedAction = layout.actions().find(action => action.binds.some(binding => !parseInput(binding.input)?.blank))?.id || layout.actions()[0]?.id;
  selectedAnchor = null;
  selectedSituation = '';
  if (before) history.push(before);
  future.length = 0;
  $('#search').value = ''; $('#mapFilter').value = ''; $('#bindFilter').value = 'explicit';
  capture = false;
  updateKnownInputs();
  queueSave(); render();
  notify('Imported source XML. Picture anchors need confirmed mappings. Defaults absent from this file have not been invented.');
}
async function readSource(name) {
  const source = await api(`/api/source?name=${name}`);
  let headerXml = '';
  let headerWarning = '';
  if (name === 'active') {
    try { headerXml = (await api('/api/source?name=exported')).xml; new Layout(headerXml); }
    catch (error) { headerWarning = ` Previous export header unavailable: ${error.message}. Exports will generate a minimal device header.`; }
  }
  await importXml(source.xml, { name: source.name, path: source.path, modified: source.modified, build: source.build }, headerXml);
  if (headerWarning) notify(headerWarning, true);
}
function updateKnownInputs() {
  const inputs = [...new Set(layout.actions().flatMap(action => editableBindings(action).map(binding => binding.input)).filter(input => input.trim() && !parseInput(input)?.blank))].sort();
  $('#knownInputs').replaceChildren(...inputs.map(input => new Option(input, input)));
}
$('#loadLive').addEventListener('click', safe(() => readSource('active')));
$('#loadExport').addEventListener('click', safe(async () => { $('#helpDialog').close(); await readSource('exported'); }));
$('#importXml').addEventListener('change', safe(async event => {
  const file = event.target.files[0];
  try {
    if (file) {
      if (file.size > 10 * 1024 * 1024) throw new Error('XML exceeds the 10 MB import limit.');
      await importXml(await file.text(), { name: file.name, modified: new Date(file.lastModified).toISOString() });
    }
  } finally { event.target.value = ''; }
}));
$('#save').addEventListener('click', safe(save));
$('#controlInspectorLink').addEventListener('click', safe(async event => {
  event.preventDefault();
  if (layout && generation !== savedGeneration) await save();
  location.href = '/legacy/controls.html';
}));
$('#undo').addEventListener('click', safe(() => {
  if (!history.length) return;
  future.push(snapshot()); restoreSnapshot(history.pop()); capture = false; queueSave(); updateKnownInputs(); render();
}));
$('#redo').addEventListener('click', safe(() => {
  if (!future.length) return;
  history.push(snapshot()); restoreSnapshot(future.pop()); capture = false; queueSave(); updateKnownInputs(); render();
}));
$('#search').addEventListener('input', renderActions);
$('#mapFilter').addEventListener('change', renderActions);
$('#bindFilter').addEventListener('change', renderActions);
$('#includeShared').addEventListener('change', () => {
  renderActionGroups();
  const visible = visibleActions();
  if (!visible.some(action => action.id === selectedAction)) selectedAction = visible[0]?.id || null;
  renderActions(); renderInspector(); renderAnchors();
});
$('#showLabels').addEventListener('change', renderAnchors);
$('#showBound').checked = localStorage.getItem('sc-show-bound') !== 'off';
$('#showBound').addEventListener('change', () => { localStorage.setItem('sc-show-bound', $('#showBound').checked ? 'on' : 'off'); renderAnchors(); });
$('#calibrateMode').addEventListener('change', () => notify($('#calibrateMode').checked ? 'Placement mode: drag an anchor to move it; click empty photo space to add one. Turn this off to draw connections.' : 'Connect mode: drag an action circle onto a physical control.'));
function fitPicture() {
  const image = $('#deviceImage');
  const viewport = $('#imageScroll');
  if (!image.naturalWidth || !viewport.clientHeight) return;
  const width = Math.min(viewport.clientWidth, viewport.clientHeight * image.naturalWidth / image.naturalHeight);
  $('#picture').style.width = `${Math.floor(width * photoZoom)}px`;
  layoutCallouts();
  drawWires();
}
$('#zoomImage').addEventListener('click', () => { photoZoom = photoZoom >= 2 ? 1 : photoZoom + .5; fitPicture(); });
$('#fitImage').addEventListener('click', () => { photoZoom = 1; fitPicture(); $('#imageScroll').scrollTop = 0; $('#imageScroll').scrollLeft = 0; });
$('#actions').addEventListener('scroll', drawWires);
$('#imageScroll').addEventListener('scroll', drawWires);
$('#fpsSurface').addEventListener('scroll', drawWires);
$('#deviceImage').addEventListener('load', fitPicture);
$('#deviceImage').addEventListener('error', () => notify('Device image failed to load. Check the public\\assets folder.', true));
new ResizeObserver(drawWires).observe($('#workbench'));
new ResizeObserver(fitPicture).observe($('#imageScroll'));
document.querySelectorAll('[data-close]').forEach(node => node.addEventListener('click', () => node.closest('dialog').close()));

// Out-of-game equivalent of the console command `pp_resortdevices joystick A B` (see Layout.resortJoysticks):
// the two slots' bindings and axis settings trade places, each device stays on its slot. Undo reverses it.
function resortRow(slot, slots) {
  const from = Number(slot.id.slice(2));
  const ids = [...new Set([...slots.map(item => item.id), ...Array.from({ length: 16 }, (_, index) => `js${index + 1}`)])]
    .filter(id => id !== slot.id && /^js\d+$/.test(id)).sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)));
  const select = element('select', 'resort-select');
  select.setAttribute('aria-label', `Swap ${slot.id} with`);
  for (const id of ids) {
    const known = slots.find(item => item.id === id);
    const who = !known ? 'not in profile' : known.products.length ? known.products.map(product => product.replace(/\s*\{.*$/, '').trim() || 'unnamed').join(' / ') : 'no device identity';
    select.append(new Option(`${id} · ${who} · ${known?.references || 0} references`, id.slice(2)));
  }
  const command = element('code', 'resort-command');
  const update = () => { command.textContent = `pp_resortdevices joystick ${from} ${select.value}`; };
  select.addEventListener('change', update);
  update();
  const swap = button('Swap', () => {
    const to = Number(select.value);
    let outcome;
    mutate(() => {
      outcome = layout.resortJoysticks(from, to);
      state.resorts = [...(state.resorts || []), [from, to]];
    });
    const settings = outcome.settings[from] + outcome.settings[to];
    notify(`Swapped js${from} ⇄ js${to} in the project: ${outcome.moved[from]} inputs js${from}→js${to}, ${outcome.moved[to]} js${to}→js${from}${settings ? `, ${settings} axis settings` : ''}. Export layout XML to use it in game.`);
    renderSlotList();
  }, 'small');
  const copy = button('Copy console command', () => navigator.clipboard.writeText(command.textContent).then(() => notify('Console command copied.')), 'small');
  const row = element('div', 'resort-row');
  row.append(element('span', 'hint', `Resort ${slot.id} with`), select, swap, copy, command);
  return row;
}
function renderSlotList() {
  const slots = layout.slots();
  for (const anchor of state.anchors.filter(item => item.input)) {
    const id = parseInput(anchor.input).device;
    if (!slots.some(slot => slot.id === id)) slots.push({ id, products: [], references: 0 });
  }
  $('#slotList').replaceChildren(...slots.map(slot => {
    const row = element('div', 'slot');
    const identity = slot.products.join(' / ') || 'UNRESOLVED: no Product identity in imported XML';
    row.append(element('strong', '', `${slot.id} · ${slot.references} XML references`), element('p', slot.products.length ? 'hint' : 'warning', identity));
    if (slots.some(other => other.id !== slot.id && other.products.some(product => slot.products.includes(product)))) row.append(element('p', 'warning', 'Product identity is shared with another slot. Keep interfaces separate.'));
    const select = element('select');
    select.setAttribute('aria-label', `Photo association for ${slot.id}`);
    select.append(new Option('Unresolved / no confirmed physical association', ''), ...devices.map(device => new Option(device.name, device.id)));
    select.value = state.slotNotes[slot.id]?.device || '';
    const note = element('input'); note.placeholder = 'Interface note / how this was verified'; note.value = state.slotNotes[slot.id]?.note || ''; note.setAttribute('aria-label', `Evidence for ${slot.id}`);
    const saveNote = button('Save local association', () => {
      if (select.value && !note.value.trim()) throw new Error('Record how this interface association was verified.');
      mutate(() => { state.slotNotes[slot.id] = { device: select.value, note: note.value.trim() }; });
      notify(`${slot.id} local note saved. XML identity and bindings unchanged.`);
    }, 'small');
    row.append(select, note, saveNote);
    if (/^js\d+$/.test(slot.id)) row.append(resortRow(slot, slots));
    return row;
  }));
  const done = state.resorts || [];
  $('#resortHistory').textContent = done.length
    ? `Swaps in this project, in order: ${done.map(([a, b]) => `pp_resortdevices joystick ${a} ${b}`).join(' · ')}. Undo reverses the last one; swapping the same pair again also undoes it.`
    : '';
}
$('#slotsButton').addEventListener('click', safe(() => {
  requireLayout();
  renderSlotList();
  $('#slotsDialog').showModal();
}));
$('#settingsButton').addEventListener('click', safe(() => {
  requireLayout();
  settingsTargets = [];
  const rows = [];
  for (const parent of [...children(layout.profile, 'options'), ...children(layout.profile, 'deviceoptions')]) {
    for (const node of parent.children) {
      const attributes = [...node.attributes].filter(attr => ['invert', 'exponent', 'deadzone'].includes(attr.name));
      if (!attributes.length) continue;
      const row = element('div', 'setting');
      row.append(element('p', 'setting-label', `${parent.getAttribute('name') || `${parent.getAttribute('type')} ${parent.getAttribute('instance')}`} / ${node.tagName} ${node.getAttribute('input') || ''}`));
      const fields = element('div', 'fields');
      for (const attribute of attributes) {
        const control = element('label', '', attribute.name);
        const input = element('input'); input.type = 'number'; input.step = attribute.name === 'invert' ? '1' : 'any'; input.value = attribute.value; input.required = true; input.min = '0';
        if (attribute.name !== 'exponent') input.max = '1';
        control.append(input); fields.append(control);
        settingsTargets.push({ node, key: attribute.name, input, original: attribute.value });
      }
      row.append(fields); rows.push(row);
    }
  }
  $('#settingFields').replaceChildren(...rows);
  if (!rows.length) $('#settingFields').append(element('p', 'hint', 'No existing inversion, exponent or deadzone settings in this file. Configure these in LIVE and re-export; this editor does not invent action-to-setting identifiers.'));
  $('#settingsXml').textContent = layout.settings();
  $('#settingsDialog').showModal();
}));
$('#settingsForm').addEventListener('submit', safe(event => {
  event.preventDefault();
  const changes = settingsTargets.filter(target => target.input.value !== target.original);
  for (const { key, input } of changes) {
    const value = Number(input.value);
    if (!input.value || !Number.isFinite(value) || (key === 'invert' && ![0, 1].includes(value)) || (key === 'deadzone' && (value < 0 || value > 1)) || (key === 'exponent' && value <= 0)) throw new Error(`Invalid ${key}: use invert 0/1, deadzone 0..1 or exponent > 0.`);
  }
  if (changes.length) mutate(() => changes.forEach(({ node, key, input }) => node.setAttribute(key, input.value)));
  $('#settingsDialog').close();
}));
$('#export').addEventListener('click', safe(() => {
  requireLayout();
  $('#layoutName').value = layout.profile.getAttribute('profileName') === 'default' ? 'my-controls' : layout.profile.getAttribute('profileName') || 'my-controls';
  $('#exportDialog').showModal();
}));
$('#exportForm').addEventListener('submit', safe(async event => {
  event.preventDefault();
  const name = $('#layoutName').value.trim();
  const xml = layout.export(name, state.headerXml);
  new Layout(xml);
  await save();
  const output = await api('/api/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, xml }) });
  $('#exportDialog').close();
  notify(`New XML saved: ${output.path} · `);
  const link = element('a', '', 'Download XML'); link.href = output.url; link.download = output.filename;
  $('#message').append(link, document.createTextNode(' · Game profile unchanged. Import and verify in LIVE.'));
}));
$('#helpButton').addEventListener('click', () => $('#helpDialog').showModal());
$('#addAction').addEventListener('click', safe(() => { requireLayout(); $('#addActionDialog').showModal(); }));
$('#addActionForm').addEventListener('submit', safe(event => {
  event.preventDefault();
  mutate(() => { selectedAction = layout.addAction($('#newMap').value.trim(), $('#newAction').value.trim()); });
  selectedSituation = '';
  $('#search').value = $('#newAction').value.trim(); $('#mapFilter').value = ''; $('#bindFilter').value = 'all'; render();
  $('#addActionDialog').close();
}));
function downloadProject() {
  requireLayout();
  const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot(), null, 2)], { type: 'application/json' }));
  const link = element('a'); link.href = url; link.download = `sc-project-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
$('#backup').addEventListener('click', safe(downloadProject));
$('#restore').addEventListener('change', safe(async event => {
  const file = event.target.files[0];
  try {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) throw new Error('Project exceeds 10 MB.');
    const candidate = JSON.parse(await file.text());
    const checked = structuredClone(candidate);
    upgradeDeviceTemplates(checked);
    validateWorkspace(checked);
    if (layout && !confirm('Replace this project with the backup, including its calibration?')) return;
    if (layout) history.push(snapshot());
    restoreSnapshot(candidate); future.length = 0; queueSave(); updateKnownInputs(); render();
    $('#helpDialog').close(); notify('Project backup restored, including XML and anchor calibration.');
  } finally { event.target.value = ''; }
}));
window.addEventListener('beforeunload', event => {
  if (generation !== savedGeneration) { event.preventDefault(); event.returnValue = ''; }
});

// Label the read buttons with the active game folder (LIVE, PTU...) chosen on the Game folders page.
async function labelGameButtons() {
  try {
    const { settings } = await api('/api/game-settings');
    const game = settings.installs.find(item => item.id === settings.active);
    if (!game) return;
    $('#loadLive').textContent = `Read ${game.name} profile`;
    $('#loadLive').title = `${game.root} · profile ${game.profile}`;
    $('#loadExport').textContent = `Read previous ${game.name} export`;
  } catch { /* keep the generic labels */ }
}
window.addEventListener('focus', labelGameButtons);

async function init() {
  render();
  labelGameButtons();
  const saved = await api('/api/workspace');
  revision = saved.revision;
  $('#exportLocation').textContent = `Export folder: ${saved.exportDir}`;
  // A file imported while the page was still starting wins; restoring the saved project now would silently replace it.
  if (layout) return;
  if (saved.workspace) {
    const upgraded = restoreSnapshot(saved.workspace);
    updateKnownInputs(); render();
    $('#saveStatus').textContent = 'Restored local project';
    if (upgraded) {
      queueSave();
      await save();
      notify(`${upgraded} Existing XML bindings and other calibration are unchanged.`);
    }
  } else {
    $('#saveStatus').textContent = 'No local project yet';
    await readSource('active');
    await save();
  }
  const params = new URLSearchParams(location.search);
  if (params.has('actionmap') && params.has('action')) {
    const matches = layout.actions().filter(action => action.map === params.get('actionmap') && action.name === params.get('action'));
    if (matches.length !== 1) throw new Error('The linked action is missing or ambiguous in this saved profile. No binding was changed.');
    const input = params.get('input') || '';
    if (input) validateInput(input);
    selectedAction = matches[0].id;
    selectedSituation = params.get('situation') === 'fps' && isKeyboardMouse(input) && matchesSituation(matches[0], 'fps', true, state.situationOverrides) ? 'fps' : '';
    $('#search').value = matches[0].name; $('#bindFilter').value = 'all';
    render();
    $('#mapFilter').value = matches[0].map; renderActions();
    $('#bindingInput').value = input;
    notify(`Prepared ${input || 'action'} from the control inspector. Review the action and input, then click Add binding to apply. Nothing has changed yet.`);
  }
}
init().catch(error => {
  notify(`Could not open the project: ${error.message}. Import a layout XML manually, or restore a project backup.`, true);
  $('#saveStatus').textContent = 'Project not loaded';
});
