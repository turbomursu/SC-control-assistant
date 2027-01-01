// Pure helpers for the MFD screen charts: game slots from Game.log, bindings from actionmaps.xml,
// saved press-to-show markers, and the 1:1 HTML page that is rendered to a PNG for each MFD screen.
import { readActions, explicitBindings } from '../../public/actionmaps.js';
import { devices, gameMatch } from '../../public/devices.js';

// Which devices get which chart comes from the device profiles (public/devices/*.json, "chart").
const chartDevices = type => devices.filter(d => d.chart?.type === type);
export const MFDS = chartDevices('mfd').map(d => ({ dev: d.id, match: gameMatch(d), title: d.chart.title, file: d.chart.file }));
// Picture charts (joystick, throttle): the device's photos with the user's press-to-show markers.
export const PICTURE_CHARTS = chartDevices('picture').map(d => ({ key: d.chart.file, dev: d.id, match: gameMatch(d), heading: d.chart.heading, images: d.images }));


const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

// jsN = enumeration index + 1, unless the latest resort dump (pp_resortdevices) moved the device.
export function parseSlots(log) {
  const names = {};
  for (const m of log.matchAll(/Connected joystick(\d+): (.+?)\s+\{([0-9A-F-]+)\}/g)) names[+m[1]] = m[2].trim();
  const dumps = [...log.matchAll(/<([^>]+)> [^\r\n]*\tjoystick(\d+) \((\d+)\)\t[^\r\n]*/g)];
  const lastTs = dumps.length ? dumps[dumps.length - 1][1].slice(0, 19) : null;
  // One dump is written within a few milliseconds but can cross a whole second, so group by time, not by text.
  const lastMs = dumps.length ? Date.parse(dumps[dumps.length - 1][1]) : NaN;
  const latest = dumps.filter(d => Number.isNaN(lastMs) ? d[1].slice(0, 19) === lastTs : lastMs - Date.parse(d[1]) <= 1000);
  const slotOf = Object.fromEntries(Object.keys(names).map(k => [k, +k]));
  for (const d of latest) if (d[2] in slotOf) slotOf[d[2]] = +d[3];
  const slots = {};
  for (const k of Object.keys(names)) slots['js' + (slotOf[k] + 1)] = names[k];
  return { slots, logStart: (/Log started on ([^\r\n]+)/.exec(log) || [])[1]?.trim() || null, resortedAt: lastTs };
}

// jsN from the profile itself: <options type="joystick" instance="N" Product="NAME {GUID}">. The game rewrites these
// when the device order changes in its options, so they are current even when Game.log's device dumps are incomplete.
const xmlText = s => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
export function parseProfileSlots(xml) {
  const slots = {};
  for (const m of xml.matchAll(/<options\b([^>]*)>/g)) {
    const attr = name => (new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`).exec(m[1]) || [])[2];
    const instance = attr('instance'), product = attr('Product');
    if (attr('type') !== 'joystick' || !/^\d+$/.test(instance || '') || !product) continue;
    const name = xmlText(product).replace(/\s*\{[^}]*\}?\s*$/, '').trim();
    if (name) slots['js' + instance] = name;
  }
  return slots;
}

// The profile's slots win; Game.log adds only devices the profile does not list, on slots the profile leaves free.
export function mergeSlots(profileSlots, logSlots) {
  const slots = { ...profileSlots }, named = new Set(Object.values(profileSlots));
  for (const [js, name] of Object.entries(logSlots)) if (!named.has(name) && !(js in slots)) slots[js] = name;
  return slots;
}

export const slotFor = (slots, re) => Object.keys(slots).find(js => re.test(slots[js])) || null;

// The ICP chart: a labelled drawing with measured control centres and physical names (button N = game buttonN, from
// the user's numbered ICP picture). Inputs not on the picture are left unnamed rather than guessed. All from icp.json.
const icpDevice = chartDevices('icp')[0];
export const ICP = icpDevice ? { dev: icpDevice.id, match: gameMatch(icpDevice), ...icpDevice.chart } : null;
export const ICP_CONTROLS = ICP?.controls || {};
export const ICP_IMAGE = { width: ICP?.width || 1, height: ICP?.height || 1 };
export const ICP_ANCHORS = ICP?.points || {};


const inputLabel = t => /^button\d+$/.test(t) ? t.replace('button', 'b') : /^hat/.test(t) ? t.replace('_', ' ') : 'axis ' + t;
// Flat, sorted binding list for one jsN slot (buttons, then hats, then axes), e.g. for the ICP list in the MFD charts window.
// `controls` maps game input tokens (button7, x) to physical names; unknown inputs get an empty name.
export function deviceBindings(slot, bound, controls = {}) {
  if (!slot) return [];
  const order = t => { const m = /^button(\d+)$/.exec(t); if (m) return [0, +m[1], t]; const h = /^hat(\d+)_(\w+)$/.exec(t);
    return h ? [1, +h[1] * 10 + ['up', 'right', 'down', 'left'].indexOf(h[2]), t] : [2, 0, t]; };
  return Object.keys(bound).filter(k => k.startsWith(slot + '_')).map(k => k.slice(slot.length + 1))
    .sort((a, b) => { const x = order(a), y = order(b); return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2]); })
    .flatMap(t => bound[`${slot}_${t}`].map(x => {
      const c = caption(x.action);
      return { input: inputLabel(t), control: controls[t] || '', caption: c.text, extra: [c.hold ? 'HOLD' : '', ...x.tags].filter(Boolean).join(', '), action: x.action, map: x.map };
    }));
}

/** @type {[RegExp, string][]} Action-map pattern and chart colour; the first match wins. */
const THEMES = [
  [/movement|quantum|docking/, '#4f9cff'], [/weapons|missiles/, '#ff5a5a'], [/targeting|radar|hailing/, '#ffa330'],
  [/defensive/, '#2fd3bf'], [/power/, '#c77dff'], [/mfd|hud/, '#7f8cff'], [/view/, '#c9a27e'], [/salvage/, '#9ccc65'],
  [/mining/, '#d7b8a8'], [/scanning/, '#26c6da'], [/spaceship_general|seat_general|lights/, '#b0bec5'], [/turret|vehicle_driver/, '#bcaaa4'], [/./, '#bdbdbd'],
];

// Joystick bindings: { "js5_button1": [{ action, map, colour, tags }] }. Which rebinds count is the app's shared rule
// (public/actionmaps.js): explicit, nonblank rebinds only; blank overrides (js5_ ) are unbinds; a combo is listed under
// each of its inputs. Invalid XML throws, so the watcher reports it instead of drawing partial charts.
export function parseBindings(xml) {
  const bound = {};
  for (const [input, entries] of explicitBindings(readActions(xml))) {
    if (!input.startsWith('js')) continue;
    bound[input] = entries.map(e => ({
      action: e.action.name, map: e.action.map, colour: THEMES.find(t => t[0].test(e.action.map))[1],
      tags: [e.multiTap && e.multiTap !== '1' ? `${e.multiTap}× tap` : '', e.activationMode.replace(/_/g, ' '),
        e.combo ? e.input.replace(/^js\d+_/, '').replace(/\+/g, ' + ') : ''].filter(Boolean),
    }));
  }
  return bound;
}

// Saved press-to-show markers -> { device: [{ token, spot }] }. Markers pressed in SimAppPro 4X32 mode (b32, interface #k)
// are converted to the single-device numbering as button 32k+b+1 (inferred, consistent with the current profile).
export function parseMarkers(prefs, anchors) {
  const anchorName = Object.fromEntries(anchors.map(a => [a.id, a.name]));
  const out = {};
  for (const [key, mk] of Object.entries(prefs?.markers || {})) {
    const [, b, , iface, kind, index] = key.split('|');
    if (kind !== 'button' || !MFDS.some(m => m.dev === mk.device)) continue;
    (out[mk.device] ||= []).push({ token: `button${(b === 'b32' ? 32 * +iface.slice(1) : 0) + +index + 1}`, spot: anchorName[mk.spot] || '' });
  }
  return out;
}

const CAPTION = {
  v_ifcs_proximity_assist_toggle: 'PROXIMITY ASSIST', v_ifcs_stability_toggle: 'STABILITY', v_ifcs_command_toggle: 'IFCS COMMAND',
  v_ifcs_core_toggle: 'IFCS CORE', v_flight_advanced_hud_toggle: 'ADVANCED HUD', v_lock_all_ports: 'LOCK ALL PORTS', v_unlock_all_ports: 'UNLOCK ALL PORTS',
  v_ifcs_speed_limiter_toggle: 'SPEED LIMITER', v_auto_precision_mode_toggle: 'AUTO PRECISION', v_ifcs_wind_compensation_toggle: 'WIND COMP',
  v_ifcs_gravity_compensation_toggle: 'GRAVITY COMP', v_dock_toggle_view: 'DOCKING VIEW', v_toggle_docking_request: 'DOCKING REQUEST',
  v_view_dynamic_zoom_abs_toggle: 'ZOOM TOGGLE', v_starmap: 'STARMAP', v_view_dynamic_zoom_rel_in: 'ZOOM IN', v_view_dynamic_zoom_rel_out: 'ZOOM OUT',
  v_salvage_toggle_gimbal_mode: 'SALVAGE GIMBAL MODE', weapon_change_mining_throttle: 'MINING THROTTLE', v_weapon_pip_toggle_lead_lag: 'PIP LEAD / LAG',
  v_weapon_staggered_fire_toggle: 'STAGGERED FIRE', v_weapon_aim_type_cycle: 'AIM TYPE CYCLE', v_weapon_gimbals_state_set_unlocked: 'GIMBALS UNLOCKED',
  v_weapon_gimbals_state_set_locked: 'GIMBALS LOCKED', turret_esp_toggle: 'TURRET ESP', v_toggle_mining_laser_type: 'MINING LASER TYPE',
  v_light_amplification_on: 'NIGHT VISION ON', v_light_amplification_off: 'NIGHT VISION OFF', v_toggle_mining_laser_fire: 'MINING LASER FIRE',
  v_salvage_reset_gimbal: 'SALVAGE GIMBAL RESET', v_weapon_aim_type_set_auto: 'AIM TYPE AUTO', v_weapon_pip_combination_type_toggle: 'PIP COMBINATION',
};
const MFD_VIEW = { self_status: 'SELF STATUS', target_status: 'TARGET STATUS', configuration: 'CONFIG', diagnostics: 'DIAGNOSTICS', comms: 'COMMS',
  resource_network: 'RESOURCE NET', ifcs: 'IFCS', scanning: 'SCANNING' };
export function caption(action) {
  if (CAPTION[action]) return { text: CAPTION[action] };
  const v = /^v_mfd_select_view_(.+)_(short|long)$/.exec(action);
  if (v) return { text: MFD_VIEW[v[1]] || v[1].replace(/_/g, ' ').toUpperCase(), hold: v[2] === 'long' };
  return { text: action.replace(/^v_/, '').replace(/_toggle$|^toggle_/g, '').replace(/_/g, ' ').toUpperCase() };
}

// Short labels for the MFD screens: words that only name the group a function belongs to (WEAPON, MINING...) are left out.
// The other charts and the lists keep the full caption.
const SHORT = {
  v_weapon_aim_type_cycle: 'AIM CYCLE', v_weapon_aim_type_set_auto: 'AIM AUTO', v_weapon_aim_type_set_pip_aiming: 'AIM PIP', v_weapon_aim_type_set_painting: 'AIM PAINTING',
  v_weapon_pip_prec_line_on: 'PIP LINE ON', v_weapon_pip_prec_line_off: 'PIP LINE OFF', v_weapon_pip_prec_line_toggle: 'PIP LINE',
};
const shorten = text => text.replace('RESOURCE NET', 'RESOURCES').replace(/\b(WEAPONS?|MINING|SALVAGE|PRESET|MFD|QUICK ACTION|USE|SET|TOGGLE)\b/g, '').replace(/([A-Z])(\d+)$/, '$1 $2').replace(/ +/g, ' ').trim() || text;
/** { action: { text, hold } } for the actions of one MFD. Two that would get the same short label keep their full captions. */
export function shortLabels(actions) {
  const list = [...new Set(actions)].map(a => { const c = caption(a); return { a, full: c.text, hold: !!c.hold, text: SHORT[a] || shorten(c.text) }; });
  return Object.fromEntries(list.map(x => [x.a, { hold: x.hold, text: list.some(y => y !== x && y.text === x.text && y.full !== x.full) ? x.full : x.text }]));
}

// Relative centres of the five bezel buttons along each screen edge: the middle one at 0.5, the others `spacing` apart.
// The spacing is user-adjusted on the real screens (MFD charts window); it is not a measured value.
// Room at the right screen edge, in pixels: the MFD's frame covers the last character there, so it is one character more than elsewhere.
export const rightInset = S => Math.round(S / 90 + S / 70);
// The MFD pages' font. Linux has neither of the first two, and its usual fonts are wider, so those are drawn smaller to fit.
export const MFD_FONT = '"Bahnschrift","Segoe UI","MFD Liberation","MFD DejaVu",Arial,sans-serif';
export const MFD_FONT_FACE = '@font-face{font-family:"MFD Liberation";font-weight:400;src:local("Liberation Sans"),local("LiberationSans");size-adjust:88%}@font-face{font-family:"MFD Liberation";font-weight:700;src:local("Liberation Sans Bold"),local("LiberationSans-Bold");size-adjust:88%}@font-face{font-family:"MFD DejaVu";font-weight:400;src:local("DejaVu Sans"),local("DejaVuSans");size-adjust:80%}@font-face{font-family:"MFD DejaVu";font-weight:700;src:local("DejaVu Sans Bold"),local("DejaVuSans-Bold");size-adjust:76%}';
export const DEFAULT_SPACING = 0.15, MIN_SPACING = 0.08, MAX_SPACING = 0.18;
export const clampSpacing = s => Number.isFinite(+s) ? Math.min(MAX_SPACING, Math.max(MIN_SPACING, +s)) : DEFAULT_SPACING;
export const osbPositions = (spacing = DEFAULT_SPACING) => [-2, -1, 0, 1, 2].map(i => 0.5 + i * clampSpacing(spacing));
const EDGES = { Top: ['top', 'left'], Bottom: ['bot', 'left'], Left: ['lft', 'top'], Right: ['rgt', 'top'] };

// Screen position of each button: named edge spots, plus bound buttons without a spot midway between bN-1 and bN+1 on the same edge.
export function layoutButtons(slot, bound, markers, spacing = DEFAULT_SPACING) {
  const OSB = osbPositions(spacing);
  const bySpot = Object.fromEntries((markers || []).filter(m => m.spot).map(m => [m.spot, m.token]));
  const spotted = new Set(Object.values(bySpot));
  const pos = {};
  for (const [spot, t] of Object.entries(bySpot)) { const m = /^(Top|Bottom|Left|Right) (\d)$/.exec(spot); if (m) pos[t] = { edge: m[1], f: OSB[+m[2] - 1] }; }
  for (const k of Object.keys(bound).filter(k => k.startsWith(slot + '_button'))) {
    const n = +k.slice(slot.length + 7), t = 'button' + n, a = pos['button' + (n - 1)], b = pos['button' + (n + 1)];
    if (!pos[t] && !spotted.has(t) && a && b && a.edge === b.edge) pos[t] = { edge: a.edge, f: (a.f + b.f) / 2, between: true };
  }
  return { bySpot, pos };
}

// The labels look and sit like the ones on the ship pages (tools/ship/web/mfd.html, bezel() in tools/hauling/page.mjs).
function css(S) {
  const f = n => Math.round(S / n);
  return `*{box-sizing:border-box;margin:0}html,body{width:${S}px;height:${S}px;overflow:hidden;background:#000}
${MFD_FONT_FACE}body{position:relative;font-family:${MFD_FONT};color:#7dff8f;letter-spacing:.02em}
.l{position:absolute;font-size:${f(46)}px;font-weight:600;line-height:1.2}.l div+div{margin-top:${f(256)}px}.l i{font-style:normal;font-weight:400;font-size:${f(59)}px;color:#ffd166;margin-right:4px}
.top,.bot{text-align:center;transform:translateX(-50%);width:max-content}.top{top:${f(90)}px}.bot{bottom:${f(90)}px}
.lft,.rgt{max-width:${Math.round(S * .32)}px;transform:translateY(-50%)}.lft{left:${f(90)}px}.rgt{right:${rightInset(S)}px;text-align:right}
.ol{transform:none;text-align:left}.or{transform:none;text-align:right}
.cor{font-size:${f(54)}px;white-space:nowrap}.cor.r{text-align:right}
.mid{position:absolute;left:33%;right:33%;top:33%;bottom:33%;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;gap:6px;color:#3f7a49;font-size:${f(62)}px}
.mid h1{font-size:${f(26)}px;color:#2f9e4a;font-weight:600}.mid .o{color:#7dff8f;font-size:${f(52)}px}.mid .warn{color:#ffd166;font-size:${f(52)}px}`;
}

// One square page for one MFD. slot === null means the game has not reported this MFD.
// extra: { buttonN: text } labels for this app's own MFD buttons (hauling), drawn with an orange dot, and an APP tag when the game uses the button too.
export function buildPage({ title, slot, bound, markers, size = 768, note = '', spacing = DEFAULT_SPACING, extra = {} }) {
  const S = size, pad = Math.round(S / 90);
  const head = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css(S)}</style></head><body>`;
  if (!slot) return `${head}<div class="mid"><h1>${esc(title)}</h1><div class="warn">Not reported by the game log.</div>${note ? `<div>${esc(note)}</div>` : ''}</div></body></html>`;
  if (Object.keys(extra).length) {
    bound = { ...bound };
    for (const [t, text] of Object.entries(extra)) bound[`${slot}_${t}`] = [...(bound[`${slot}_${t}`] || []), { action: '', label: text, tags: bound[`${slot}_${t}`] ? ['app'] : [] }];
  }
  const mine = Object.keys(bound).filter(k => k.startsWith(slot + '_button'));
  const short = shortLabels(mine.flatMap(k => bound[k]).filter(x => !x.label).map(x => x.action));
  // One button's labels, functions that need the button held last.
  const labels = token => (bound[`${slot}_${token}`] || []).map(x => {
    const c = x.label ? { text: x.label, hold: false } : short[x.action];
    return { text: c.text, hold: c.hold, more: [c.hold ? 'HOLD' : '', ...x.tags.map(t => t.toUpperCase())].filter(Boolean).join(' ') };
  }).sort((a, b) => +a.hold - +b.hold);
  const lines = (list, arrow = '') => list.map(x => `<div>${x.more ? `<i>${esc(x.more)}</i>` : ''}${arrow}${esc(x.text)}</div>`).join('');
  const widest = (list, font) => Math.max(0, ...list.map(x => (x.text.length + (x.more ? x.more.length + 1 : 0)) * font * 0.62));
  const { bySpot, pos } = layoutButtons(slot, bound, markers, spacing);
  const placed = new Set();
  let h = '';
  // The rockers' labels stand in the corners; an up arrow or down arrow tells which end, unless the text has an arrow of its own.
  const cornerWidth = {};
  for (const [name, v, hz] of [['Day/night', 'top', 'left'], ['Symbology', 'top', 'right'], ['Gain', 'bottom', 'left'], ['Contrast', 'bottom', 'right']]) {
    const ends = [['up', '▲ '], ['down', '▼ ']].map(([end, arrow]) => { const t = bySpot[`${name} ${end}`]; if (t) placed.add(t); return { arrow, list: t ? labels(t) : [] }; }).filter(e => e.list.length);
    if (!ends.length) continue;
    cornerWidth[v + hz] = Math.max(...ends.map(e => widest(e.list, S / 54) + S / 45));
    h += `<div class="l cor${hz === 'right' ? ' r' : ''}" style="${v}:${pad}px;${hz}:${hz === 'right' ? rightInset(S) : pad}px">${ends.map(e => lines(e.list, e.list.some(x => /[▲▼]/.test(x.text)) ? '' : e.arrow)).join('')}</div>`;
  }
  for (const [t, p] of Object.entries(pos)) {
    placed.add(t);
    const list = labels(t); if (!list.length) continue;
    const [cls, prop] = EDGES[p.edge];
    let style = `${prop}:${(p.f * 100).toFixed(2)}%`, side = '';
    if (cls === 'top' || cls === 'bot') {
      // Centred on the button and no wider than the space to its neighbours; an outer label gives way to the corner's.
      const room = Math.round(clampSpacing(spacing) * S) - 6, half = Math.min(room, widest(list, S / 46)) / 2, start = p.f < 0.5;
      const corner = cornerWidth[(cls === 'top' ? 'top' : 'bottom') + (start ? 'left' : 'right')] || 0, edge = Math.round((start ? pad : rightInset(S)) + corner + (corner ? 8 : 0));
      if ((start ? p.f : 1 - p.f) * S - half < edge) { side = start ? ' ol' : ' or'; style = `${start ? 'left' : 'right'}:${edge}px`; }
      style += `;max-width:${room}px`;
    }
    h += `<div class="l ${cls}${side}" style="${style}">${lines(list)}</div>`;
  }
  const other = mine.filter(k => !placed.has(k.slice(slot.length + 1))).sort((a, b) => +a.replace(/\D+/g, '') - +b.replace(/\D+/g, ''))
    .map(k => { const t = k.slice(slot.length + 1); return `<div class="o">${t.replace('button', 'b')}: ${labels(t).map(x => esc(x.text)).join(' / ')}</div>`; }).join('');
  const axes = Object.keys(bound).filter(k => k.startsWith(slot + '_') && !k.startsWith(slot + '_button')).length;
  return `${head}${h}<div class="mid"><h1>${esc(title)}</h1><div>${slot}${note ? ' · ' + esc(note) : ''}</div>${other}${axes ? `<div>${axes} non-button input(s) not shown</div>` : ''}</div></body></html>`;
}

const AXIS_TOKENS = ['x', 'y', 'z', 'rotx', 'roty', 'rotz', 'slider1', 'slider2'];
// Saved press-to-show markers of one device -> { token: { view, x, y (fractions of the picture), name } } for all input kinds.
// Buttons use the same 4X32 conversion as parseMarkers (inferred); hats and axes are only taken from the first interface (#0).
// The last-saved marker of a token wins, so re-marking a control (e.g. after the device's USB ID or interface layout
// changed) replaces older markers. Names come from the marker's anchor; position-only markers stay unnamed.
export function deviceMarkers(prefs, anchors, dev) {
  const anchorName = Object.fromEntries(anchors.map(a => [a.id, a.name]));
  const out = {};
  for (const [key, mk] of Object.entries(prefs?.markers || {})) {
    if (mk.device !== dev) continue;
    const [, b, , iface, kind, index, dir] = key.split('|');
    const t = kind === 'button' ? `button${(b === 'b32' ? 32 * +iface.slice(1) : 0) + +index + 1}`
      : iface !== '#0' ? null : kind === 'hat' ? `hat1_${dir}` : kind === 'axis' ? AXIS_TOKENS[+index] : null;
    if (t) out[t] = { view: mk.view || 0, x: mk.x / 100, y: mk.y / 100, name: anchorName[mk.spot] || '' };
  }
  return out;
}

// The part of each picture around its markers (fractions plus a margin), so small grip controls stay readable.
export function markerCrops(markers, viewCount, margin = 0.08) {
  return Array.from({ length: viewCount }, (_, v) => {
    const ms = Object.values(markers).filter(m => m.view === v);
    if (!ms.length) return null;
    const lo = a => Math.max(0, Math.min(...a) - margin), hi = a => Math.min(1, Math.max(...a) + margin);
    return { x0: lo(ms.map(m => m.x)), y0: lo(ms.map(m => m.y)), x1: hi(ms.map(m => m.x)), y1: hi(ms.map(m => m.y)) };
  });
}

// Device chart: one or more pictures (views, optionally cropped) in the middle, every bound input's actions in two label
// columns with leader lines to its spot. `anchors`: { token: { view, x, y (fractions of the whole picture), name } }.
// Inputs without an anchor are listed below the pictures instead of being placed.
export function buildDevicePage({ heading, slot, device, bound, views, anchors = {}, names = {}, note = '', width = 1400, height = 960,
  looseNote = 'no calibrated spot' }) {
  const groups = slot ? Object.keys(bound).filter(k => k.startsWith(slot + '_')).map(k => {
    const t = k.slice(slot.length + 1), a = anchors[t];
    return { t, name: a?.name || names[t] || '', a: a && views[a.view] ? a : null, at: /** @type {number[]} */ (null), items: bound[k].map(x => { const c = caption(x.action);
      return { text: c.text, extra: [c.hold ? 'HOLD' : '', ...x.tags].filter(Boolean).join(', '), colour: x.colour }; }) };
  }) : [];
  const placed = groups.filter(g => g.a), loose = groups.filter(g => !g.a).sort((a, b) => a.t.localeCompare(b.t, 'en', { numeric: true }));
  const PAD = 16, TOP = 50, VG = 16, FOOT = loose.length ? 30 + Math.ceil(loose.reduce((n, g) => n + g.items.length, 0) / 3) * 20 : 0;
  const availW = width * 0.55, availH = height - TOP - FOOT - PAD;
  const vs = views.map(v => { const c = v.crop || { x0: 0, y0: 0, x1: 1, y1: 1 };
    return { ...v, c, cw: (c.x1 - c.x0) * v.width, ch: (c.y1 - c.y0) * v.height }; });
  const gaps = VG * (vs.length - 1), sumA = vs.reduce((n, v) => n + v.cw / v.ch, 0), sumInvA = vs.reduce((n, v) => n + v.ch / v.cw, 0);
  const rowH = Math.min(availH, (availW - gaps) / sumA), colW1 = Math.min(availW, (availH - gaps) / sumInvA);
  // Stacking keeps leader lines from crossing another picture, so side by side is only used when it is clearly larger.
  const sideScale = Math.min(...vs.map(v => rowH / v.ch)), stackScale = Math.min(...vs.map(v => colW1 / v.cw));
  let R;
  if (vs.length === 1 || sideScale > 1.3 * stackScale) { // side by side
    let x = (width - (rowH * sumA + gaps)) / 2;
    R = vs.map(v => { const s = rowH / v.ch, r = { x, y: TOP, w: v.cw * s, h: rowH, s }; x += r.w + VG; return r; });
  } else { // stacked
    let y = TOP;
    R = vs.map(v => { const s = colW1 / v.cw, r = { x: (width - colW1) / 2, y, w: colW1, h: v.ch * s, s }; y += r.h + VG; return r; });
  }
  const px = Math.min(...R.map(r => r.x)), pr = Math.max(...R.map(r => r.x + r.w));
  const at = a => { const v = vs[a.view], r = R[a.view]; return [r.x + (a.x - v.c.x0) * v.width * r.s, r.y + (a.y - v.c.y0) * v.height * r.s]; };
  for (const g of placed) g.at = at(g.a);
  const colW = px - PAD - 28, bottom = height - FOOT - PAD;
  // Split by x so each column gets about half the label lines.
  const rows = g => g.items.length + 0.8;
  const byX = [...placed].sort((a, b) => a.at[0] - b.at[0]), total = byX.reduce((n, g) => n + rows(g), 0);
  let best = 0, bestCost = Infinity;
  for (let i = 0, acc = 0; i <= byX.length; acc += i < byX.length ? rows(byX[i]) : 0, i++) {
    const cost = Math.max(acc, total - acc); if (cost < bestCost) { bestCost = cost; best = i; }
  }
  const cols = [byX.slice(0, best), byX.slice(best)].map(c => c.sort((a, b) => a.at[1] - b.at[1] || a.at[0] - b.at[0]));
  const GAP = 7, need = Math.max(1, ...cols.map(c => c.reduce((n, g) => n + rows(g), 0) * 19 + c.length * GAP));
  const k = Math.min(1.15, (bottom - TOP) / need), LH = 19 * k, fs = 14 * k;
  const blocks = [], lines = [];
  cols.forEach((col, side) => {
    const hs = col.map(g => rows(g) * LH);
    const tops = col.map((g, i) => g.at[1] - hs[i] / 2);
    for (let i = 0; i < tops.length; i++) tops[i] = Math.max(tops[i], i ? tops[i - 1] + hs[i - 1] + GAP : TOP);
    for (let i = tops.length - 1; i >= 0; i--) tops[i] = Math.min(tops[i], i < tops.length - 1 ? tops[i + 1] - hs[i] - GAP : bottom - hs[i]);
    col.forEach((g, i) => {
      const left = side ? pr + 28 : PAD, [ax, ay] = g.at, ly = tops[i] + 0.4 * LH;
      const colour = g.items[0].colour, ex = side ? left - 6 : left + colW + 6;
      lines.push(`<line x1="${ax.toFixed(1)}" y1="${ay.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${ly.toFixed(1)}" stroke="${colour}"/>` +
        `<circle cx="${ax.toFixed(1)}" cy="${ay.toFixed(1)}" r="5" fill="${colour}"/>`);
      blocks.push(`<div class="b ${side ? 'r' : 'l'}" style="left:${left.toFixed(1)}px;top:${tops[i].toFixed(1)}px;width:${colW.toFixed(1)}px">` +
        `<div class="h">${esc(g.name)} <span>${esc(inputLabel(g.t))}</span></div>` +
        g.items.map(it => `<div class="i"><i style="background:${it.colour}"></i>${esc(it.text)}${it.extra ? ` <em>${esc(it.extra)}</em>` : ''}</div>`).join('') + '</div>');
    });
  });
  const looseItems = loose.flatMap(g => g.items.map(it => `<div class="i"><span>${esc(inputLabel(g.t))}${g.name ? ' ' + esc(g.name) : ''}</span>` +
    `<i style="background:${it.colour}"></i>${esc(it.text)}${it.extra ? ` <em>${esc(it.extra)}</em>` : ''}</div>`));
  const pics = vs.map((v, i) => { const r = R[i];
    return `<div class="v${v.invert ? ' inv' : ''}" style="left:${r.x.toFixed(1)}px;top:${r.y.toFixed(1)}px;width:${r.w.toFixed(1)}px;height:${r.h.toFixed(1)}px">` +
      `<img src="${v.src}" alt="" style="left:${(-v.c.x0 * v.width * r.s).toFixed(1)}px;top:${(-v.c.y0 * v.height * r.s).toFixed(1)}px;` +
      `width:${(v.width * r.s).toFixed(1)}px;height:${(v.height * r.s).toFixed(1)}px"></div>`; });
  const title = slot ? `${esc(heading)} · ${esc(slot)}${device ? ` (${esc(device)})` : ''} · ${groups.reduce((n, g) => n + g.items.length, 0)} bindings`
    : `${esc(heading)} · not reported by the game log`;
  return `<!doctype html><meta charset="utf-8"><style>
*{margin:0;box-sizing:border-box}html,body{width:${width}px;height:${height}px;overflow:hidden;background:#0d1117}
body{position:relative;font-family:"Segoe UI",Arial,sans-serif;color:#e6edf3}
.t{position:absolute;left:${PAD}px;top:12px;font-size:20px;font-weight:600}.t span{font-size:14px;font-weight:400;color:#8b949e;margin-left:12px}
.v{position:absolute;overflow:hidden;border-radius:8px;background:#fff}.v img{position:absolute}
.v.inv{overflow:visible;background:none}.v.inv img{filter:invert(1);opacity:.8;mix-blend-mode:screen}
svg{position:absolute;left:0;top:0}line{stroke-width:2;opacity:.75}circle{stroke:#0d1117;stroke-width:1.5}
.b{position:absolute}.b.l{text-align:right}.h{font-size:${(fs * 0.85).toFixed(1)}px;line-height:${(LH * 0.8).toFixed(1)}px;color:#8b949e;font-weight:600}
.h span{font-weight:400;font-family:Consolas,monospace}
.i{font-size:${fs.toFixed(1)}px;line-height:${LH.toFixed(1)}px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600}
.i i{display:inline-block;width:9px;height:9px;border-radius:50%;margin:0 6px 1px 0;vertical-align:middle}.l .i i{margin:0 6px 1px 6px}
em{font-style:normal;font-weight:400;font-size:.8em;color:#f0c674}
.f{position:absolute;left:${PAD}px;right:${PAD}px;top:${height - FOOT - 4}px;display:grid;grid-template-columns:repeat(3,1fr);column-gap:24px}
.f .c{grid-column:1/-1;font-size:13px;color:#8b949e;line-height:26px}.f .i{font-size:13px;line-height:20px}.f .i span{font-family:Consolas,monospace;color:#8b949e;margin-right:8px}
</style>
<div class="t">${title}<span>${esc(note)}</span></div>
${pics.join('\n')}
<svg width="${width}" height="${height}">${lines.join('')}</svg>
${blocks.join('\n')}
${loose.length ? `<div class="f"><div class="c">Bound but not on the picture (${esc(looseNote)}):</div>${looseItems.join('')}</div>` : ''}`;
}

// ICP chart: the labelled ICP drawing (inverted onto the dark page) with the measured ICP_ANCHORS.
export function buildIcpPage({ slot, device, bound, image, note = '', width = 1400, height = 960 }) {
  const anchors = Object.fromEntries(Object.entries(ICP_ANCHORS).map(([t, [x, y]]) =>
    [t, { view: 0, x: x / ICP_IMAGE.width, y: y / ICP_IMAGE.height, name: ICP_CONTROLS[t] || '' }]));
  return buildDevicePage({ heading: ICP?.heading || 'ICP', slot, device, bound, anchors, names: ICP_CONTROLS, note, width, height,
    views: [{ src: image, width: ICP_IMAGE.width, height: ICP_IMAGE.height, invert: true }], looseNote: 'no verified spot' });
}