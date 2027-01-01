// Game folders page: edit the list of Star Citizen install folders and pick the active one. Reads game files only.
const $ = selector => document.querySelector(selector);
let view = null;   // last server response: { settings, saved, file, installs (described), detected }
let draft = null;  // settings being edited

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}
let toastTimer;
function toast(message, error = false) {
  const node = $('#toast');
  node.textContent = message; node.className = error ? 'error' : ''; node.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { node.hidden = true; }, error ? 7000 : 3500);
}
async function api(url, options = {}) {
  const response = await fetch(url, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
}

const clone = value => JSON.parse(JSON.stringify(value));
const dirty = () => JSON.stringify(draft) !== JSON.stringify(view.settings) || !view.saved;
const slug = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'game';
function uniqueId(name) {
  const base = slug(name);
  let id = base;
  for (let n = 2; draft.installs.some(item => item.id === id); n++) id = `${base.slice(0, 36)}-${n}`;
  return id;
}
function uniqueName(name) {
  let result = name;
  for (let n = 2; draft.installs.some(item => item.name.toLowerCase() === result.toLowerCase()); n++) result = `${name} ${n}`;
  return result;
}

// The server's file checks apply only while folder and profile are as saved.
function checksFor(item) {
  const known = view.installs.find(entry => entry.id === item.id && entry.root === item.root && entry.profile === item.profile);
  const list = el('ul', 'checks');
  const add = (ok, text) => list.append(el('li', ok ? 'ok' : 'missing', text));
  if (!known) { list.append(el('li', 'pending', 'Save to check this folder.')); return list; }
  const when = info => info.exists ? ` · saved ${new Date(info.modified).toLocaleString()}` : '';
  if (!known.found.root) { add(false, 'Folder not found'); return list; }
  add(known.found.actionmaps.exists, `Profile "${known.profile}" actionmaps.xml${when(known.found.actionmaps)}`);
  add(known.found.gameLog.exists, `Game.log${when(known.found.gameLog)}`);
  add(known.found.mappings, `${known.layouts} exported layout${known.layouts === 1 ? '' : 's'}`);
  if (known.build) list.append(el('li', 'ok', `Build: ${known.build}`));
  return list;
}

function render() {
  const container = $('#installs');
  container.replaceChildren(...draft.installs.map((item, index) => {
    const card = el('section', `install${item.id === draft.active ? ' active' : ''}`);
    card.dataset.id = item.id;
    const head = el('div', 'install-head');
    const use = el('label', 'use');
    const radio = el('input'); radio.type = 'radio'; radio.name = 'active'; radio.checked = item.id === draft.active;
    radio.addEventListener('change', () => { draft.active = item.id; render(); });
    use.append(radio, document.createTextNode(item.id === draft.active ? 'Active' : 'Use'));
    const name = el('input', 'name'); name.value = item.name; name.maxLength = 60; name.placeholder = 'Name, e.g. PTU';
    name.setAttribute('aria-label', 'Name');
    name.addEventListener('input', () => { item.name = name.value; updateStatus(); });
    const remove = el('button', 'remove', 'Remove'); remove.type = 'button';
    remove.disabled = draft.installs.length === 1;
    remove.title = remove.disabled ? 'Keep at least one game folder' : 'Remove from this list (the folder itself is not touched)';
    remove.addEventListener('click', () => {
      draft.installs.splice(index, 1);
      if (draft.active === item.id) draft.active = draft.installs[0].id;
      render();
    });
    head.append(use, name, remove);

    const fields = el('div', 'install-fields');
    const rootLabel = el('label', '', 'Game folder (holds Game.log and user\\client\\0)');
    const root = el('input', 'root'); root.value = item.root; root.spellcheck = false; root.maxLength = 400;
    root.placeholder = /Linux/.test(navigator.platform) ? '/home/you/Games/star-citizen/drive_c/Program Files/Roberts Space Industries/StarCitizen/LIVE' : 'C:\\Program Files\\Roberts Space Industries\\StarCitizen\\LIVE';
    root.addEventListener('input', () => { item.root = root.value; updateStatus(); });
    root.addEventListener('change', () => card.querySelector('.checks').replaceWith(checksFor(item)));
    rootLabel.append(root);
    const profileLabel = el('label', '', 'SC profile');
    const profile = el('input', 'profile'); profile.value = item.profile; profile.spellcheck = false; profile.maxLength = 60;
    const known = view.installs.find(entry => entry.id === item.id && entry.root === item.root);
    if (known?.profiles.length) {
      const list = el('datalist'); list.id = `profiles-${index}`;
      list.append(...known.profiles.map(value => Object.assign(el('option'), { value })));
      profile.setAttribute('list', list.id);
      profileLabel.append(list);
    }
    profile.addEventListener('input', () => { item.profile = profile.value; updateStatus(); });
    profile.addEventListener('change', () => card.querySelector('.checks').replaceWith(checksFor(item)));
    profileLabel.append(profile);
    fields.append(rootLabel, profileLabel);
    card.append(head, fields, checksFor(item));
    return card;
  }));
  const detected = view.detected.filter(found => !draft.installs.some(item => item.root.toLowerCase() === found.root.toLowerCase()));
  $('#detected').replaceChildren(...detected.map(found => {
    const button = el('button', 'suggest', `+ ${found.name}`); button.type = 'button';
    button.title = `Found ${found.root}`;
    button.addEventListener('click', () => {
      draft.installs.push({ ...found, id: uniqueId(found.name), name: uniqueName(found.name) });
      render();
    });
    return button;
  }));
  updateStatus();
}
function updateStatus() {
  const changed = dirty();
  $('#save').disabled = !changed;
  $('#revert').disabled = !view.saved || JSON.stringify(draft) === JSON.stringify(view.settings);
  $('#status').textContent = !view.saved ? 'Detected automatically; not saved yet.' : changed ? 'Unsaved changes' : 'Saved';
  $('#fileInfo').textContent = `Stored in ${view.file}.${view.mappingsOverride ? ` Exported layouts are read from ${view.mappingsOverride} (SC_EDITOR_MAPPINGS).` : ''}`;
}

$('#add').addEventListener('click', () => {
  const name = uniqueName('Game');
  draft.installs.push({ id: uniqueId(name), name, root: '', profile: 'default' });
  render();
  [...document.querySelectorAll('.install .root')].at(-1)?.focus();
});
$('#revert').addEventListener('click', () => { draft = clone(view.settings); render(); });
$('#form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    view = await api('/api/game-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft) });
    draft = clone(view.settings);
    render();
    toast(`Saved. Active: ${draft.installs.find(item => item.id === draft.active).name}.`);
  } catch (error) { toast(error.message, true); }
});
window.addEventListener('beforeunload', event => { if (view?.saved && dirty()) event.preventDefault(); });

try {
  view = await api('/api/game-settings');
  draft = clone(view.settings);
  render();
} catch (error) { toast(error.message, true); }
