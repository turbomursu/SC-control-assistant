import { Layout, label, parseInput, validateInput } from '../model.js';
import { devices } from '../devices.js';
import { situations, actionSituations } from '../situations.js';
import { controlIndex, inputKind, slotIdentities, suggestBindings, isKeyboardMouse } from '../controls-model.js';
import { InputObserver } from '../input-observer.js';

const $ = selector => document.querySelector(selector);
let workspace = null;
let layout = null;
let controls = [];
let identities = [];
let selected = '';
let references = [];
let disabledReferences = new Set();
let suggestionLimit = 15;
let observer = new InputObserver();
let observing = false;
let observationFrame = null;
let lastObservationRender = 0;
let axisThreshold = .15;
let observedSelection = '';
const observationRows = new Map();
const observedAssociations = new Map();
let preferences = { version: 1, hiddenControls: [], hiddenObserved: [] };
// An exactly inspected hidden control stays listed until another control is chosen.
let pinnedInput = '';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function notify(message, error = false) {
  $('#controlMessage').hidden = false;
  $('#controlMessage').className = error ? 'error' : '';
  $('#controlMessage').textContent = message;
}
function safe(fn) {
  return async event => {
    try { await fn(event); }
    catch (error) { notify(error.message, true); console.error(error); }
  };
}
function button(text, fn) {
  const node = el('button', '', text); node.type = 'button'; node.addEventListener('click', safe(fn)); return node;
}
async function api(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(15000) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `Request failed: ${response.status}`);
  return result;
}
function editorLink(action, input, text) {
  const query = new URLSearchParams({ actionmap: action.map, action: action.name, input });
  if ($('#suggestionSituation').value === 'fps') query.set('situation', 'fps');
  const link = el('a', '', text); link.href = `/legacy/editor.html?${query}`; return link;
}
function contextNames(action) {
  const groups = actionSituations(action, workspace.situationOverrides || {});
  return situations.filter(situation => [...groups.specific, ...groups.shared].includes(situation.id)).map(situation => situation.name).join(', ') || 'Unsorted';
}
function slotLabel(id) {
  const identity = identities.find(slot => slot.id === id);
  if (id.startsWith('js')) return `${id} · ${identity?.products.join(' / ') || 'UNRESOLVED identity'}`;
  return `${id} · ${id.startsWith('kb') ? 'Keyboard / legacy mouse' : id.startsWith('mo') ? 'Mouse' : 'Gamepad'}`;
}
function renderSlots() {
  const previous = $('#controlSlot').value;
  const ids = new Set([...identities.map(slot => slot.id), ...controls.map(control => parseInput(control.input).device)]);
  const filtered = [...ids].filter(id => $('#suggestionSituation').value !== 'fps' || isKeyboardMouse(`${id}_x`)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  $('#controlSlot').replaceChildren(new Option('All available slots / devices', ''), ...filtered.map(id => new Option(slotLabel(id), id)));
  if (filtered.includes(previous)) $('#controlSlot').value = previous;
}
// Hidden lists are view preferences only; they never change XML, calibration or exports.
const observedKey = input => `${input.padId.replace(/[\r\n|]/g, ' ').slice(0, 380)}|${input.padIndex}|${input.kind}|${input.index}`;
const isHiddenControl = input => preferences.hiddenControls.includes(input);
const isHiddenObserved = input => preferences.hiddenObserved.includes(observedKey(input));
async function setHidden(list, keys, hidden) {
  if (!keys.length) return;
  try {
    preferences = await api('/api/inspector-preferences', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ list, keys, hidden }) });
  } catch (error) {
    throw new Error(`Hide/unhide was not saved: ${error.message}`);
  }
}
function visibleControls() {
  const slot = $('#controlSlot').value, kind = $('#controlKind').value, query = $('#controlSearch').value.toLowerCase().trim();
  return controls.filter(control => {
    if ($('#suggestionSituation').value === 'fps' && !isKeyboardMouse(control.input)) return false;
    if (isHiddenControl(control.input) && !$('#showHiddenControls').checked && control.input !== pinnedInput) return false;
    if (slot && parseInput(control.input).device !== slot) return false;
    if (kind && control.kind !== kind) return false;
    return !query || [control.input, ...control.anchors.map(anchor => anchor.name), ...control.actions.flatMap(action => [action.name, label(action.name), action.map])].some(value => value.toLowerCase().includes(query));
  });
}
const suggestionCache = new Map();
function currentSuggestions(control) {
  if (!suggestionCache.has(control.input)) {
    const enabled = references.filter(reference => !disabledReferences.has(reference.id));
    let suggestions = suggestBindings(layout, control, enabled, $('#suggestionSituation').value, workspace.situationOverrides || {});
    if ($('#productOnly').checked) suggestions = suggestions.filter(candidate => candidate.rank >= 3);
    suggestionCache.set(control.input, suggestions);
  }
  return suggestionCache.get(control.input);
}
// Rank 1 only means "some other control of this kind"; too weak to call a likely alternative.
const likelyAlternative = control => currentSuggestions(control).find(candidate => candidate.rank >= 2);
function invalidateSuggestions() { suggestionCache.clear(); suggestionLimit = 15; }
function renderControlList() {
  const visible = visibleControls();
  if (!visible.some(control => control.input === selected)) selected = visible[0]?.input || '';
  $('#controlTotal').textContent = visible.length;
  $('#hiddenControlCount').textContent = `${preferences.hiddenControls.length} hidden`;
  $('#unhideControls').disabled = !preferences.hiddenControls.length;
  $('#controlList').replaceChildren(...visible.map(control => {
    const hidden = isHiddenControl(control.input);
    const node = button('', () => { selected = control.input; pinnedInput = ''; suggestionLimit = 15; renderControlList(); });
    node.className = `control-row${control.input === selected ? ' selected' : ''}${hidden ? ' is-hidden' : ''}`;
    node.dataset.control = control.input;
    node.append(el('strong', '', control.input), el('small', '', `${control.kind} · ${control.actions.length} bound actions${hidden ? ' · HIDDEN' : ''}`));
    if (control.anchors.length) node.append(el('small', '', control.anchors.map(anchor => anchor.name).join(', ')));
    const bound = el('span', 'card-bound');
    for (const action of control.actions.slice(0, 4)) {
      const item = el('span', '', label(action.name)); item.title = `${action.map} / ${action.name}`; bound.append(item);
    }
    if (control.actions.length > 4) bound.append(el('span', 'more', `+${control.actions.length - 4} more`));
    if (!control.actions.length) bound.append(el('span', 'none', 'No explicit binding'));
    node.append(bound);
    const alternative = likelyAlternative(control);
    const alt = el('small', 'card-alternative');
    if (alternative) {
      alt.append(el('span', '', 'Likely alternative: '), el('b', '', label(alternative.action.name)));
      alt.title = `${alternative.action.map} / ${alternative.action.name}\n${alternative.evidence[0].reason}\nSeen in ${alternative.support} reference file(s), e.g. ${alternative.evidence[0].name} (${alternative.evidence[0].input})`;
      alt.append(el('span', 'card-evidence', ` · ${alternative.support} ref${alternative.support === 1 ? '' : 's'} · ${alternative.rank >= 3 ? 'same product' : 'same input token'}`));
    } else {
      alt.classList.add('none');
      alt.textContent = 'No matching reference alternative';
    }
    node.append(alt);
    return node;
  }));
  if (!visible.length) $('#controlList').append(el('p', 'empty', 'No controls match. Clear filters, show hidden controls, or inspect an exact input below.'));
  renderDetail();
}
function renderDetail() {
  const control = controls.find(item => item.input === selected);
  $('#controlIdentity').replaceChildren();
  $('#boundActions').replaceChildren();
  $('#suggestions').replaceChildren();
  $('#suggestionCount').textContent = '';
  if (!control) { $('#controlIdentity').append(el('h2', '', 'Select a control')); return; }
  const parsed = parseInput(control.input);
  const slot = identities.find(item => item.id === parsed.device);
  const identity = el('div', 'control-identity');
  identity.append(el('h2', 'input-name', control.input), el('strong', 'slot-label', parsed.device.startsWith('js') ? `Star Citizen slot: ${parsed.device}` : `${parsed.device} · no jsN (keyboard/mouse or gamepad)`));
  const hidden = isHiddenControl(control.input);
  const toggle = button(hidden ? 'Unhide this control' : 'Hide this control', async () => {
    await setHidden('hiddenControls', [control.input], !hidden);
    if (!hidden && !$('#showHiddenControls').checked) pinnedInput = '';
    renderControlList();
    notify(hidden ? `${control.input} is shown in the control list again.` : `${control.input} is hidden from the control list. Its bindings are unchanged; tick "Show hidden controls" to find it.`);
  });
  toggle.id = 'toggleHiddenControl'; toggle.classList.add('hide-control');
  identity.append(toggle);
  if (hidden) identity.append(el('p', 'warning', 'Hidden from the control list (view preference only; bindings are unchanged).'));
  identity.append(el('p', 'hint', slotLabel(parsed.device)));
  if (parsed.device.startsWith('js')) {
    if (!slot?.products.length) identity.append(el('p', 'warning', 'UNRESOLVED: this slot has no product identity in the current XML. Do not infer its physical device from its number.'));
    else if (slot.ambiguous) identity.append(el('p', 'warning', 'This product appears on multiple/uncertain logical interfaces. Product GUIDs are not unique physical-device or interface IDs.'));
    else identity.append(el('p', 'hint', 'Product identity comes from XML, not a verified Windows-to-SC enumeration match.'));
  }
  const note = workspace.slotNotes?.[parsed.device];
  if (note?.device) identity.append(el('p', 'hint', `User association: ${devices.find(device => device.id === note.device)?.name || note.device} · ${note.note || ''}`));
  for (const anchor of control.anchors) {
    identity.append(el('p', '', `Calibrated picture anchor: ${devices.find(device => device.id === anchor.device)?.name || anchor.device} / ${anchor.name}`));
    identity.append(el('p', 'hint', anchor.evidence));
  }
  if (!control.anchors.length && parsed.device.startsWith('js')) identity.append(el('p', 'hint', 'No physical anchor is calibrated to this input. The logical button/axis code is known; its physical location is not.'));
  if (control.manual) identity.append(el('p', 'warning', 'Manually entered target, not observed in this saved profile. Verify its slot and input in LIVE before assigning anything.'));
  $('#controlIdentity').append(identity);
  for (const action of control.actions) {
    const row = el('article', 'bound-action');
    row.append(el('h3', '', label(action.name)), el('code', '', `${action.map} / ${action.name}`), el('p', 'hint', `Suggested contexts: ${contextNames(action)}`));
    row.append(editorLink(action, control.input, 'Open this action in the editor'));
    $('#boundActions').append(row);
  }
  if (!control.actions.length) $('#boundActions').append(el('p', 'empty', 'No explicit action is bound to this input in the saved project. Game defaults may still apply.'));
  const suggestions = currentSuggestions(control);
  $('#suggestionCount').textContent = suggestions.length;
  for (const candidate of suggestions.slice(0, suggestionLimit)) {
    const row = el('article', 'suggestion'); row.dataset.action = candidate.action.name;
    row.append(el('h3', '', label(candidate.action.name)), el('code', '', `${candidate.action.map} / ${candidate.action.name}`));
    for (const evidence of candidate.evidence.slice(0, 3)) {
      const item = el('div', 'evidence');
      item.append(el('strong', '', evidence.name), el('code', '', evidence.input), el('span', 'hint', evidence.product), el('span', 'reason', evidence.reason));
      row.append(item);
    }
    if (candidate.evidence.length > 3) row.append(el('p', 'hint', `Also present in ${candidate.evidence.length - 3} other source/input examples.`));
    row.append(editorLink(candidate.action, control.input, `Prepare ${control.input} in editor`));
    $('#suggestions').append(row);
  }
  if (suggestions.length > suggestionLimit) $('#suggestions').append(button('Show more suggestions', () => { suggestionLimit += 15; renderDetail(); }));
  if (!suggestions.length) $('#suggestions').append(el('p', 'empty', 'No compatible, not-already-bound actions found in the enabled references. Add another layout or broaden the suggestion filters. No suggestions have been fabricated.'));
}
function renderReferences() {
  $('#referenceList').replaceChildren(...references.map(reference => {
    const row = el('div', 'reference');
    const labelNode = el('label');
    const checkbox = el('input'); checkbox.type = 'checkbox'; checkbox.checked = !disabledReferences.has(reference.id);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) disabledReferences.delete(reference.id); else disabledReferences.add(reference.id);
      invalidateSuggestions(); renderControlList();
    });
    labelNode.append(checkbox, document.createTextNode(reference.name));
    row.append(labelNode, el('p', '', reference.kind), el('p', '', `File date: ${new Date(reference.modified).toLocaleDateString()} · ${reference.layout.actions().length} action entries`));
    if (reference.path) row.append(el('p', '', reference.path));
    if (reference.imported) row.append(button('Remove reference copy', async () => {
      if (!confirm(`Remove ${reference.name} from the local reference library? The original file and project are unchanged.`)) return;
      await api(`/api/reference-layouts?id=${encodeURIComponent(reference.id)}`, { method: 'DELETE' });
      await loadReferences();
    }));
    return row;
  }));
}
async function loadReferences() {
  const data = await api('/api/reference-layouts');
  references = [];
  const errors = data.errors.map(item => `${item.name}: ${item.error}`);
  for (const item of data.items) {
    try { references.push({ ...item, layout: new Layout(item.xml) }); }
    catch (error) { errors.push(`${item.name}: ${error.message}`); }
  }
  $('#referenceStatus').textContent = `${references.length} usable reference files.${errors.length ? ` Unavailable references: ${errors.join(' | ')}` : ''}`;
  renderReferences();
  invalidateSuggestions();
  if (layout) renderControlList();
}
async function refresh() {
  const data = await api('/api/workspace');
  if (!data.workspace) throw new Error('No saved project. Import a LIVE profile in the binding editor first.');
  const parsed = new Layout(data.workspace.xml);
  workspace = data.workspace;
  layout = parsed;
  stopObservation();
  clearObservation();
  controls = controlIndex(layout, workspace.anchors);
  identities = slotIdentities(layout);
  suggestionCache.clear();
  $('#inspectorSource').textContent = `${workspace.source?.name || 'Saved project'} · saved revision ${data.revision}`;
  renderSlots(); renderControlList();
}
$('#suggestionSituation').append(...situations.map(situation => new Option(situation.name, situation.id)));
$('#controlSlot').addEventListener('change', renderControlList);
$('#controlKind').addEventListener('change', renderControlList);
$('#controlSearch').addEventListener('input', renderControlList);
$('#productOnly').addEventListener('change', () => { invalidateSuggestions(); renderControlList(); });
$('#suggestionSituation').addEventListener('change', () => {
  invalidateSuggestions(); renderSlots(); renderControlList();
  if ($('#suggestionSituation').value === 'fps') { stopObservation(); clearObservation(); }
  renderObservation();
});
$('#refreshControls').addEventListener('click', safe(async () => { await refresh(); await loadReferences(); notify('Refreshed the saved project and reference files. No bindings were changed.'); }));
function inspectInput(input) {
  if (validateInput(input).blank) throw new Error('Enter a nonblank button, key or axis input.');
  if ($('#suggestionSituation').value === 'fps' && !isKeyboardMouse(input)) throw new Error('FPS accepts only keyboard/mouse inputs. Change the suggestion situation to inspect a joystick.');
  if (!controls.some(control => control.input === input)) controls.push({ input, kind: inputKind(input), actions: [], anchors: [], observed: false, manual: true });
  selected = input;
  pinnedInput = input;
  renderSlots();
  $('#controlSlot').value = parseInput(input).device; $('#controlKind').value = ''; $('#controlSearch').value = '';
  suggestionLimit = 15; renderControlList();
}
$('#inspectInputForm').addEventListener('submit', safe(event => {
  event.preventDefault();
  inspectInput($('#inspectInput').value.trim());
}));

function stopObservation() {
  observing = false;
  cancelAnimationFrame(observationFrame);
  observationFrame = null;
  renderObservation();
}
function clearObservation() {
  observer = new InputObserver();
  observationRows.clear();
  observedAssociations.clear();
  observedSelection = '';
  $('#observedInputs').replaceChildren();
  $('#observedInputForm').hidden = true;
  $('#observedScInput').value = '';
  $('#observedConfirmed').checked = false;
  renderObservation();
}
function describeObserved(input) {
  return `${input.padId} | browser index ${input.padIndex} | ${input.kind}[${input.index}]`;
}
function selectObserved(key) {
  const input = observer.inputs.get(key);
  if (!input?.connected) throw new Error('This interface disconnected. Start observing again and select its new input.');
  observedSelection = key;
  const known = observedAssociations.get(key);
  $('#observedInputForm').hidden = false;
  $('#observedSelection').textContent = describeObserved(input);
  $('#observedScInput').value = known || '';
  $('#observedConfirmed').checked = Boolean(known);
  $('#observedScInputs').replaceChildren(...controls.filter(control => {
    const parsed = parseInput(control.input);
    return parsed.device.startsWith('js') && (control.kind === input.kind || input.kind === 'axis' && /^hat\d+_/.test(parsed.control));
  }).map(control => new Option(control.input, control.input)));
  if (known) inspectInput(known);
  renderObservation();
}
function renderObservation() {
  const fps = $('#suggestionSituation').value === 'fps';
  $('#startObservation').disabled = observing || fps || !layout;
  $('#stopObservation').disabled = !observing;
  $('#resetObservation').disabled = fps || (!observing && !observer.inputs.size);
  const showHidden = $('#showHiddenObserved').checked;
  let hiddenNow = 0;
  for (const input of observer.inputs.values()) if (isHiddenObserved(input)) hiddenNow++;
  $('#hiddenObservedCount').textContent = `${preferences.hiddenObserved.length} hidden`;
  $('#unhideObserved').disabled = !preferences.hiddenObserved.length;
  const selectedInput = observer.inputs.get(observedSelection);
  if (selectedInput && !showHidden && isHiddenObserved(selectedInput)) {
    observedSelection = '';
    $('#observedInputForm').hidden = true;
  }
  $('#observationStatus').textContent = fps
    ? 'Controller observation is disabled in FPS (keyboard/mouse only).'
    : `${observing ? 'Listening' : 'Stopped; retained values are a snapshot'}: ${observer.connections.size} browser interfaces, ${observer.inputs.size} observed inputs${hiddenNow ? ` (${hiddenNow} hidden${showHidden ? ' but shown' : ''})` : ''}. ${observing ? 'Choose any relevant input below; others will not steal selection. If none appear, focus this page and press a controller button.' : 'Start observing to capture input.'}`;
  for (const input of observer.inputs.values()) {
    let row = observationRows.get(input.key);
    if (!row) {
      const node = el('div', 'observed-input');
      const choice = el('label');
      const radio = el('input');
      radio.type = 'radio'; radio.name = 'observed-input'; radio.value = input.key;
      radio.addEventListener('change', safe(() => selectObserved(input.key)));
      const content = el('span');
      const value = el('small', 'observed-value');
      const status = el('small');
      content.append(el('strong', '', `${input.kind}[${input.index}]`), el('small', '', `${input.padId} | browser index ${input.padIndex} (not jsN)`), value, status);
      choice.append(radio, content);
      const hide = button('Hide', async () => {
        const hidden = isHiddenObserved(input);
        await setHidden('hiddenObserved', [observedKey(input)], !hidden);
        renderObservation();
        notify(hidden ? `${input.kind}[${input.index}] on browser index ${input.padIndex} is shown again.` : `${input.kind}[${input.index}] on browser index ${input.padIndex} is hidden; its activity is ignored in this list. Tick "Show hidden detected inputs" to bring it back.`);
      });
      hide.dataset.hideObserved = input.key;
      node.append(choice, hide);
      $('#observedInputs').append(node);
      row = { node, radio, value, status, hide };
      observationRows.set(input.key, row);
    }
    const hidden = isHiddenObserved(input);
    row.node.hidden = hidden && !showHidden;
    row.node.classList.toggle('is-hidden', hidden);
    row.hide.textContent = hidden ? 'Unhide' : 'Hide';
    row.hide.title = `${hidden ? 'Unhide' : 'Hide'} ${input.kind}[${input.index}] on browser index ${input.padIndex} (${input.padId})`;
    row.radio.checked = input.key === observedSelection;
    row.radio.disabled = !input.connected;
    row.node.classList.toggle('selected', row.radio.checked);
    row.node.classList.toggle('active', observing && input.active);
    row.value.textContent = `Value ${input.value.toFixed(3)}${input.kind === 'axis' ? ` | change ${input.delta.toFixed(3)}` : ''}`;
    row.status.textContent = !input.connected ? 'Disconnected - select a newly observed interface' : !observing ? 'Paused snapshot' : input.kind === 'button' ? (input.active ? 'Pressed' : 'Released (retained)') : (input.active ? 'Away from baseline' : 'Returned to baseline (retained)');
    if (!input.connected) observedAssociations.delete(input.key);
  }
  const chosen = observer.inputs.get(observedSelection);
  $('#inspectObserved').disabled = !chosen?.connected || fps;
  if (chosen && !chosen.connected) {
    $('#observedSelection').textContent = `${describeObserved(chosen)} - DISCONNECTED; choose a new observation`;
    $('#observedConfirmed').checked = false;
  }
}
function observationTick(now) {
  if (!observing) return;
  try {
    observer.sample(navigator.getGamepads(), axisThreshold);
    if (now - lastObservationRender >= 80) { renderObservation(); lastObservationRender = now; }
    observationFrame = requestAnimationFrame(observationTick);
  } catch (error) {
    stopObservation();
    notify(`Controller observation failed: ${error.message}. Try the standalone page in Edge or Chrome. Only browser-exposed controllers are supported.`, true);
    console.error(error);
  }
}
$('#startObservation').addEventListener('click', safe(() => {
  if ($('#suggestionSituation').value === 'fps') throw new Error('FPS is keyboard/mouse only.');
  if (!navigator.getGamepads) throw new Error('Gamepad observation is unavailable in this browser. Open the local page in Edge or Chrome.');
  clearObservation();
  observer.sample(navigator.getGamepads(), axisThreshold);
  observing = true;
  lastObservationRender = 0;
  renderObservation();
  observationFrame = requestAnimationFrame(observationTick);
}));
$('#stopObservation').addEventListener('click', stopObservation);
$('#resetObservation').addEventListener('click', clearObservation);
$('#showHiddenObserved').addEventListener('change', renderObservation);
$('#showHiddenControls').addEventListener('change', renderControlList);
$('#unhideObserved').addEventListener('click', safe(async () => {
  await setHidden('hiddenObserved', [...preferences.hiddenObserved], false);
  renderObservation(); notify('All hidden detected inputs are shown again.');
}));
$('#unhideControls').addEventListener('click', safe(async () => {
  await setHidden('hiddenControls', [...preferences.hiddenControls], false);
  renderControlList(); notify('All hidden controls are shown again.');
}));
$('#axisThreshold').addEventListener('change', safe(() => {
  const value = $('#axisThreshold').valueAsNumber;
  if (!Number.isFinite(value) || value < .01 || value > .95) {
    $('#axisThreshold').value = axisThreshold;
    throw new Error('Axis threshold must be between 0.01 and 0.95.');
  }
  axisThreshold = value;
}));
$('#observedScInput').addEventListener('input', () => { $('#observedConfirmed').checked = false; });
$('#observedInputForm').addEventListener('submit', safe(event => {
  event.preventDefault();
  const chosen = observer.inputs.get(observedSelection);
  if (!chosen?.connected) throw new Error('Select a connected observed input first.');
  const input = $('#observedScInput').value.trim();
  const parsed = validateInput(input);
  if (!parsed.device.startsWith('js') || parsed.blank || !$('#observedConfirmed').checked) throw new Error('Confirm a verified, nonblank jsN input. No SC mapping can be inferred from browser indices.');
  const hat = /^hat[1-9]\d*_(up|down|left|right)$/.test(parsed.control);
  if (inputKind(input) !== chosen.kind && !(chosen.kind === 'axis' && hat)) throw new Error('The verified SC input must match the observed kind (or a verified hat direction for a browser axis).');
  inspectInput(input);
  // A browser axis may encode every direction of a POV hat, not one stable button.
  if (!hat) observedAssociations.set(chosen.key, input);
  else observedAssociations.delete(chosen.key);
  notify(`Inspecting ${input} from your confirmed observation. No bindings were changed.`);
}));
window.addEventListener('gamepaddisconnected', event => { observer.disconnect(event.gamepad.index); renderObservation(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) stopObservation(); });
window.addEventListener('pagehide', stopObservation);
$('#addReference').addEventListener('change', safe(async event => {
  const files = [...event.target.files];
  try {
    for (const file of files) {
      if (file.size > 1024 * 1024) throw new Error(`${file.name} exceeds the 1 MB reference limit.`);
      const xml = await file.text();
      new Layout(xml);
      await api('/api/reference-layouts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: file.name, xml }) });
    }
    notify('Reference copies saved locally. Current bindings and calibration are unchanged.');
  } finally { event.target.value = ''; await loadReferences(); }
}));
async function init() {
  preferences = await api('/api/inspector-preferences');
  await refresh();
  const input = new URLSearchParams(location.search).get('input');
  if (input && controls.some(control => control.input === input)) {
    selected = input; pinnedInput = input; $('#controlSlot').value = parseInput(input).device; renderControlList();
  }
  await loadReferences();
}
init().catch(error => { notify(error.message, true); console.error(error); });
