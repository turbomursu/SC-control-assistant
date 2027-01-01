// MFD pages of the hauling planner (768×768, the button charts' look): STOPS (ordered stops) and CARGO (loading plan).
// Bezel labels name the MFD buttons assigned in the MFD charts window; their positions come from the viewer's markers.
import { layoutButtons, rightInset, clampSpacing, DEFAULT_SPACING, MFD_FONT, MFD_FONT_FACE } from '../mfd-charts/model.mjs';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
export const fmtDist = km => km == null ? 'jump' : km >= 1e6 ? `${(km / 1e6).toFixed(km >= 1e7 ? 0 : 1)} Gm` : km >= 1000 ? `${(km / 1000).toFixed(km >= 1e4 ? 0 : 1)} Mm` : `${Math.round(km)} km`;
const PALETTE = ['#7dff8f', '#ffd166', '#6ec6ff', '#ff8fab', '#c39bff', '#ffa94d', '#63e6be', '#f783ac', '#a9e34b', '#74c0fc'];
export const stopColour = i => PALETTE[i % PALETTE.length];
// The actions that work while an MFD shows its button chart, labelled there.
export const CHART_ACTIONS = { toggle: 'HAULING', scan: 'SCAN' };
export const ACTIONS = { toggle: 'CHART', next: 'NEXT ▸', prev: '◂ PREV', page: 'CARGO/STOPS', contracts: 'CONTRACTS', layerUp: 'LAYER ▲', layerDown: 'LAYER ▼', done: 'DONE', scan: 'SCAN' };

// H: page height (the MFD is square); frame false: no room kept for the bezel labels (the desktop planner window).
function css(S, H = S, frame = true) {
  const f = n => Math.round(S / n);
  return `*{box-sizing:border-box;margin:0}html,body{width:${S}px;height:${H}px;overflow:hidden;background:#000}
${MFD_FONT_FACE}body{position:relative;font-family:${MFD_FONT};color:#7dff8f;letter-spacing:.02em}
.bz{position:absolute;font-size:${f(46)}px;font-weight:600;color:#7dff8f;white-space:nowrap}
.bz.top{top:${f(90)}px;transform:translateX(-50%)}.bz.bot{bottom:${f(90)}px;transform:translateX(-50%)}
.bz.lft{left:${f(90)}px;transform:translateY(-50%)}.bz.rgt{right:${rightInset(S)}px;transform:translateY(-50%)}
.main{position:absolute;${frame ? `left:${f(7.5)}px;right:${f(7.5) + rightInset(S) - f(90)}px;top:${f(13)}px;bottom:${f(13)}px` : `left:${f(50)}px;right:${f(50)}px;top:${f(60)}px;bottom:${f(60)}px`};display:flex;flex-direction:column;gap:${f(160)}px}
.hd{display:flex;justify-content:space-between;font-size:${f(42)}px;color:#2f9e4a;border-bottom:1px solid #1d5a2a;padding-bottom:${f(200)}px}
.hd b{color:#7dff8f;font-weight:600}
.st[data-stop]{cursor:pointer}.st{border:1px solid transparent;border-radius:4px;padding:${f(256)}px ${f(150)}px;display:flex;flex-direction:column;gap:2px}
.st.sel{border-color:#7dff8f;background:#06200c}
.st .nm{display:flex;justify-content:space-between;align-items:baseline;font-size:${f(34)}px;font-weight:600}
.st .nm small{font-size:${f(52)}px;color:#3f7a49;font-weight:400}
.st .no{display:inline-block;min-width:${f(30)}px;color:#000;border-radius:3px;text-align:center;margin-right:${f(110)}px;font-size:${f(44)}px}
.it{font-size:${f(50)}px;color:#b7f5c0;padding-left:${f(22)}px}.it .dn{color:#ff8fab}.it .up{color:#ffd166}
.ft{margin-top:auto;font-size:${f(52)}px;color:#3f7a49;display:flex;flex-direction:column;gap:2px}.ft .w{color:#ffd166}
.more{font-size:${f(54)}px;color:#3f7a49;text-align:center}
.empty{margin:auto;text-align:center;color:#3f7a49;font-size:${f(40)}px}.empty h1{color:#2f9e4a;font-size:${f(24)}px;margin-bottom:8px}
.grids{display:flex;gap:${f(60)}px;flex-wrap:wrap;justify-content:center;align-items:flex-start;flex:1;min-height:0}
.gr{display:flex;flex-direction:column;align-items:center;gap:3px;font-size:${f(54)}px;color:#3f7a49}
.cells{position:relative;box-sizing:content-box;border:2px solid #2f9e4a;background:#031006}
.bx{position:absolute;border:1px solid #000;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#000;font-weight:700;line-height:1;overflow:hidden}.bx i{font-style:normal;font-weight:600}
.bx.old{opacity:.45}.bx.out{background:transparent!important;border:2px dashed;box-shadow:inset 0 0 0 1px #000;z-index:1;overflow:visible}.bx.out span{position:absolute;top:-.6em;left:1px;white-space:nowrap;background:#000;color:#ff8fab;padding:0 2px;line-height:1.1;border-radius:2px}.arm{display:flex;flex-direction:column;align-items:flex-start}.arm .an{font-size:${f(60)}px;color:#2f9e4a;letter-spacing:.06em;white-space:nowrap}.door{color:#ffd166;font-size:${f(56)}px}
.tg{display:inline-block;min-width:1.3em;text-align:center;border:1px solid #2f9e4a;border-radius:3px;color:#7dff8f;font-size:.85em;margin-right:.35em;padding:0 .15em}
.req{font-size:${f(50)}px;color:#b7f5c0}
.cg{display:flex;gap:${f(40)}px;flex:1;min-height:0}.cg .grids{flex:0 0 auto;justify-content:flex-start}
.reqs{flex:1;display:flex;flex-direction:column;gap:${f(160)}px;min-width:0}.rh{font-size:${f(52)}px;color:#2f9e4a}`;
}

// Bezel labels for the assigned buttons: { token: text }. Edge spots come from the viewer markers; rockers in corners.
// current: the token of the page shown now, drawn highlighted.
export function bezel(S, labels, markers, spacing = DEFAULT_SPACING, current = null) {
  const { bySpot, pos } = layoutButtons('js0', {}, markers, spacing);
  const spotOf = Object.fromEntries(Object.entries(bySpot).map(([spot, t]) => [t, spot]));
  let h = '';
  const loose = [];
  // How far each corner's rocker labels reach in from the side, so the outer top and bottom labels can give way.
  const reach = {}, wide = (text, font) => text.length * font * 0.62;
  for (const [token, text] of Object.entries(labels)) {
    const c = /^(Day\/night|Symbology|Gain|Contrast) /.exec(spotOf[token] || ''); if (!c) continue;
    const k = { 'Day/night': 'topleft', Symbology: 'topright', Gain: 'botleft', Contrast: 'botright' }[c[1]];
    reach[k] = Math.max(reach[k] || 0, (k.endsWith('right') ? rightInset(S) : Math.round(S / 90)) + wide(text, S / 54) + S / 45 + 8);
  }
  for (const [token, text] of Object.entries(labels)) {
    const p = pos[token];
    if (p) {
      const cls = { Top: 'top', Bottom: 'bot', Left: 'lft', Right: 'rgt' }[p.edge], on = token === current ? ' on' : '';
      const prop = cls === 'top' || cls === 'bot' ? 'left' : 'top';
      // Side labels have little room beside the page: long ones are drawn smaller.
      const small = (cls === 'lft' || cls === 'rgt') && text.length > 7 ? `;font-size:${Math.round(S / 64)}px` : '';
      const start = p.f < 0.5, edge = prop === 'left' ? Math.round(reach[cls + (start ? 'left' : 'right')] || 0) : 0;
      const place = edge && (start ? p.f : 1 - p.f) * S - wide(text, S / 46) / 2 - (on ? 5 : 0) < edge ? `${start ? 'left' : 'right'}:${edge}px;transform:none` : `${prop}:${(p.f * 100).toFixed(2)}%`;
      h += `<div class="bz ${cls}${on}" style="${place}${small}">${esc(text)}</div>`;
      continue;
    }
    const spot = spotOf[token] || '';
    const corner = /^(Day\/night|Symbology|Gain|Contrast) (up|down)$/.exec(spot);
    if (corner) {
      const [v, hz] = { 'Day/night': ['top', 'left'], Symbology: ['top', 'right'], Gain: ['bottom', 'left'], Contrast: ['bottom', 'right'] }[corner[1]];
      // The rocker's up end is the upper label: further from the edge in the bottom corners, nearer in the top ones.
      const inner = v === 'top' ? corner[2] === 'down' : corner[2] === 'up';
      const off = Math.round(S / 90) + (inner ? Math.round(S / 34) : 0);
      h += `<div class="bz${token === current ? ' on' : ''}" style="${v}:${off}px;${hz}:${hz === 'right' ? rightInset(S) : Math.round(S / 90)}px;font-size:${Math.round(S / 54)}px">${/[▲▼]/.test(text) ? '' : corner[2] === 'up' ? '▲ ' : '▼ '}${esc(text)}</div>`;
      continue;
    }
    loose.push(`${token.replace('button', 'b')}: ${text}`);
  }
  return { html: h, loose };
}

function page(S, title, body, H = S, frame = true) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css(S, H, frame)}</style></head><body>${body}</body></html>`;
}

// Lots with the same cargo are summed into one line: when loading ('up') per destination, when unloading ('dn') per pickup
// place, or all together ('all').
function lots(plan, ids, dir) {
  const rows = new Map();
  for (const id of ids) {
    const j = plan.jobs[id] || {};
    const key = `${j.tag}|${j.cargo}|${dir === 'up' ? j.to : dir === 'dn' ? j.origin || '' : ''}|${j.unit}`;
    const r = rows.get(key) || { tag: j.tag, cargo: j.cargo, to: j.to, origin: j.origin, unit: j.unit, scu: 0, unknown: false, estimated: false };
    if (j.scu == null) r.unknown = true; else r.scu += j.scu;
    if (j.estimated) r.estimated = true;
    rows.set(key, r);
  }
  return [...rows.values()];
}
const items = (plan, ids, dir) => lots(plan, ids, dir).map(r => {
  const amount = r.unknown ? (r.scu ? `${r.scu}+? SCU` : '? SCU') : `${r.estimated ? '~' : ''}${r.scu} ${r.unit === 'boxes' ? 'boxes' : 'SCU'}`;
  return `<div class="it">${r.tag ? `<span class="tg">${esc(r.tag)}</span>` : ''}<span class="${dir}">${dir === 'dn' ? '▼' : '▲'} ${esc(amount)}</span> ${esc(r.cargo || 'cargo')}${dir === 'up' ? ` → ${esc(r.to)}` : r.origin ? ` ← ${esc(r.origin)}` : ''}</div>`;
}).join('');
const stopLines = (plan, s) => 1.6 + lots(plan, s.unload, 'dn').length + lots(plan, s.load, 'up').length;

// Each contract's stops in route order, e.g. "A 1→3 · B 2→4→5" (contracts with a single lot from one stop to the next too).
export function contractStops(plan) {
  const byTag = new Map();
  plan.stops.forEach((s, i) => { for (const id of s.unload.concat(s.load)) { const t = plan.jobs[id]?.tag; if (t) (byTag.get(t) || byTag.set(t, new Set()).get(t)).add(i + 1); } });
  if (byTag.size < 2 && ![...byTag.values()].some(v => v.size > 2)) return '';
  return [...byTag].sort((a, b) => a[0].length - b[0].length || a[0].localeCompare(b[0])).map(([t, v]) => `${t} ${[...v].sort((a, b) => a - b).join('→')}`).join(' · ');
}

// view: { page: 'stops'|'cargo', stop, layer }. labels: { buttonN: text }.
/** @param {{ plan: any, view?: { page: string, stop?: number, layer?: number, row?: number }, labels?: any, markers?: any[], spacing?: number, size?: number, height?: number, frame?: boolean, title?: string, note?: string }} o */
export function buildHaulingPage({ plan, view = { page: 'stops', stop: 0, layer: 0 }, labels = {}, markers = [], spacing = DEFAULT_SPACING, size = 768, height = size, frame = true, title = 'HAULING', note = '' }) {
  const S = size, H = height;
  const page_ = (t, body) => page(S, t, body, H, frame);
  const bz = bezel(S, labels, markers, clampSpacing(spacing));
  const ship = plan?.ship ? plan.ship.name + (plan.ship.offGrid ? ` +${plan.ship.offGrid.scu} off grid` : '') : plan?.capacity ? `${plan.capacity} SCU hold` : 'no ship chosen';
  if (!plan || !plan.stops.length) {
    return page_(title, `${bz.html}<div class="main"><div class="hd"><span><b>${esc(title)}</b> · ${esc(ship)}</span><span>${esc(note)}</span></div>
      <div class="empty"><h1>No active hauling contracts</h1>Accept a hauling contract in game; it appears here automatically.${plan?.errors?.length ? `<br><br>${esc(plan.errors[0])}` : ''}</div>
      ${bz.loose.length ? `<div class="ft">${bz.loose.map(esc).join(' · ')}</div>` : ''}</div>`);
  }
  const sel = Math.min(Math.max(0, view.stop || 0), plan.stops.length - 1);
  // Game.log contracts plus ones added by hand (each manual entry is its own contract).
  const nContracts = plan.contracts.length + new Set(Object.values(plan.jobs || {}).filter(j => j.manual && !j.done).map(j => j.tag || j.manual)).size;
  const head = `<div class="hd"><span><b>${esc(title)}</b> · ${esc(ship)}</span><span>${nContracts} contract${nContracts === 1 ? '' : 's'} · ${esc(fmtDist(plan.totalKm))}</span></div>`;
  const warn = [];
  const unknownScu = plan.flags.filter(f => f.kind === 'unknown-scu').length;
  if (unknownScu) warn.push(`${unknownScu} lot${unknownScu === 1 ? '' : 's'} without SCU — scan the contract in mobiGlas or fix it in the window`);
  const unknownPlace = plan.flags.filter(f => f.kind === 'unknown-place').length;
  if (unknownPlace) warn.push(`${unknownPlace} place${unknownPlace === 1 ? '' : 's'} not on the starmap — fix in the window`);
  for (const f of plan.flags.filter(f => f.kind === 'over-capacity')) warn.push(`${plan.jobs[f.job]?.cargo || 'A lot'} needs ${f.trips} trips`);
  if (plan.stops.some(s => s.load.concat(s.unload).some(id => plan.jobs[id]?.estimated))) warn.push('~ SCU: split between pickups by guess — fix a lot in the window');
  const seq = contractStops(plan);
  const foot = `<div class="ft">${seq ? `<div>${esc(seq)}</div>` : ''}${warn.map(w => `<div class="w">${esc(w)}</div>`).join('')}${bz.loose.length ? `<div>${bz.loose.map(esc).join(' · ')}</div>` : ''}${note ? `<div>${esc(note)}</div>` : ''}</div>`;

  if (view.page === 'cargo') return page_(title, bz.html + `<div class="main">${head}${cargoBody(S, plan, sel, view.layer || 0, H, frame)}${foot}</div>`);
  if (view.page === 'contracts') {
    const budget = Math.floor((frame ? 25 : 30) * H / S) - warn.length - (bz.loose.length ? 1 : 0);
    const foot2 = `<div class="ft">${warn.map(w => `<div class="w">${esc(w)}</div>`).join('')}${bz.loose.length ? `<div>${bz.loose.map(esc).join(' · ')}</div>` : ''}${note ? `<div>${esc(note)}</div>` : ''}</div>`;
    return page_(title, bz.html + `<div class="main">${head}${contractsBody(plan, view.row || 0, budget)}${foot2}</div>`);
  }

  // STOPS: as many stops as fit (about 20 text lines), starting one before the selected stop.
  const budget = Math.floor((frame ? 25 : 30) * H / S) - warn.length - (bz.loose.length ? 1 : 0) - (seq ? 1 : 0);
  let first = Math.max(0, sel - 1), last = first, used = 0;
  while (last < plan.stops.length && (last === first || used + stopLines(plan, plan.stops[last]) <= budget)) used += stopLines(plan, plan.stops[last++]);
  while (first > 0 && used + stopLines(plan, plan.stops[first - 1]) <= budget) used += stopLines(plan, plan.stops[--first]);
  const shown = plan.stops.slice(first, last).map((s, k) => {
    const i = first + k;
    const gridCap = plan.ship ? plan.ship.capacity : plan.capacity;
    const over = plan.loading?.[i]?.offGridScu ?? Math.max(0, s.onBoard - (gridCap || Infinity));
    const cap = gridCap ? ` · hold ${s.onBoard}/${gridCap}${over > 0 ? ` <span style="color:#ffa94d">(${over} off grid)</span>` : ''}` : '';
    const leg = i === 0 ? 'start' : s.legKnown === false ? '? km' : fmtDist(s.legKm);
    return `<div class="st${i === sel ? ' sel' : ''}" data-stop="${i}"><div class="nm"><span><span class="no" style="background:${stopColour(i)}">${i + 1}</span>${esc(s.place.name)}${s.place.known ? '' : ' ?'}</span><small>${esc(leg)}${cap}</small></div>${items(plan, s.unload, 'dn')}${items(plan, s.load, 'up')}</div>`;
  }).join('');
  const more = (first > 0 ? `▲ ${first} more · ` : '') + (last < plan.stops.length ? `▼ ${plan.stops.length - last} more` : '');
  return page_(title, bz.html + `<div class="main">${head}${shown}${more ? `<div class="more">${more.replace(/ · $/, '')}</div>` : ''}${foot}</div>`);
}

// CONTRACTS: every contract (by letter) with its lots: the stops they go between, and to pick up / on board / done.
// row: the first contract shown (Prev / Next scroll); as many as fit in `budget` text lines.
export function contractList(plan) {
  const stopOf = (id, dir) => plan.stops.findIndex(s => s[dir].includes(id));
  const byTag = new Map();
  for (const [id, j] of Object.entries(plan.jobs || {})) {
    const key = j.tag || j.title || id;
    const c = byTag.get(key) || byTag.set(key, { tag: j.tag || '', title: j.title || 'Contract', lots: [] }).get(key);
    const from = stopOf(id, 'load'), to = stopOf(id, 'unload');
    c.lots.push({ ...j, fromStop: from < 0 ? null : from + 1, toStop: to < 0 ? null : to + 1 });
  }
  return [...byTag.values()].sort((a, b) => a.tag.length - b.tag.length || a.tag.localeCompare(b.tag));
}
function contractsBody(plan, row, budget) {
  const list = contractList(plan);
  if (!list.length) return '<div class="empty"><h1>No contracts</h1></div>';
  const first = Math.min(Math.max(0, row), list.length - 1);
  let last = first, used = 0;
  const lines = c => 1.6 + c.lots.length;
  while (last < list.length && (last === first || used + lines(list[last]) <= budget)) used += lines(list[last++]);
  const html = list.slice(first, last).map(c => {
    const open = c.lots.filter(l => !l.done), scu = open.reduce((t, l) => t + (l.scu || 0), 0), unknown = open.some(l => l.scu == null);
    const stops = [...new Set(c.lots.flatMap(l => [l.fromStop, l.toStop]).filter(n => n))].sort((a, b) => a - b);
    const lots = c.lots.map(l => {
      const state = l.done ? '<span style="color:#3f7a49">✓ done</span>' : l.pickedUp ? '<span class="dn">on board</span>' : '<span class="up">to pick up</span>';
      const amount = l.scu == null ? '? SCU' : `${l.estimated ? '~' : ''}${l.scu} ${l.unit === 'boxes' ? 'boxes' : 'SCU'}`;
      const where = `${l.pickedUp || l.done ? '' : `${esc(l.from || '?')}${l.fromStop ? ` (${l.fromStop})` : ''} → `}${esc(l.to)}${l.toStop ? ` (${l.toStop})` : ''}`;
      return `<div class="it"${l.done ? ' style="opacity:.55"' : ''}>${esc(amount)} ${esc(l.cargo || 'cargo')} · ${where} · ${state}</div>`;
    }).join('');
    return `<div class="st"><div class="nm"><span>${c.tag ? `<span class="tg">${esc(c.tag)}</span>` : ''}${esc(c.title)}</span><small>${open.length ? `${scu}${unknown ? '+?' : ''} SCU left` : 'all done'}${stops.length ? ` · stops ${stops.join('→')}` : ''}</small></div>${lots}</div>`;
  }).join('');
  const more = (first > 0 ? `▲ ${first} more · ` : '') + (last < list.length ? `▼ ${list.length - last} more` : '');
  return html + (more ? `<div class="more">${more.replace(/ · $/, '')}</div>` : '');
}

// Short cargo names for the boxes: one word "Silicon" → SIL; more words "Processed Food" → PFO (initials, then the
// last word's letters). In one plan two cargos never share a code: the second "Silicon …" would be SI2.
export function cargoCode(name) {
  const words = String(name || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  if (!words.length) return '?';
  if (words.length === 1) return words[0].slice(0, 3);
  return (words.map(w => w[0]).join('').slice(0, 3) + words[words.length - 1].slice(1)).slice(0, 3);
}
export function cargoCodes(plan) {
  const codes = {}, used = new Set();
  for (const name of [...new Set(Object.values(plan.jobs || {}).map(j => j.cargo || ''))].sort()) {
    let c = cargoCode(name);
    for (let n = 2; used.has(c); n++) c = cargoCode(name).slice(0, 2) + n;
    used.add(c); codes[name] = c;
  }
  return codes;
}
// Ships whose cargo grids sit on arms around a spine (the Hull series): the arms as on the ship, each seen from
// outside with the front at the top, its grids in segments along the spine. Arm names and which grid is on which arm
// are this planner's own (the ship data only lists the grids); the cargo page draws them that way, so it is the map to
// load by. cols: arms per row on the page.
const HULL_ARMS = {
  'misc-hull-a': { cols: 4, arms: ['TOP', 'BOTTOM', 'LEFT', 'RIGHT'].map((name, k) => [name, [[k]]]) },
  'misc-hull-b': { cols: 4, arms: ['UPPER L', 'UPPER R', 'LOWER L', 'LOWER R'].map((name, k) => [name, [[4 * k, 4 * k + 1], [4 * k + 2, 4 * k + 3]]]) },
  'misc-hull-c': { cols: 2, arms: ['TOP', 'BOTTOM', 'LEFT', 'RIGHT'].map((name, k) => [name, [[2 * k, 8 + 2 * k], [2 * k + 1, 9 + 2 * k]]]) },
};
// The arms of a ship's cargo grids, or null (also when the grids are not the ones the arms were made for).
export function gridArms(ship) {
  const lay = HULL_ARMS[ship?.slug];
  if (!lay) return null;
  const used = lay.arms.flatMap(([, rows]) => rows.flat());
  return used.length === ship.grids.length && used.every(gi => ship.grids[gi]) && new Set(used).size === used.length ? lay : null;
}
// CARGO: the hold after loading at the selected stop (or the next stop that loads), top-down, one layer at a time.
function cargoBody(S, plan, sel, layer, H = S, frame = true) {
  if (!plan.loading) return `<div class="empty"><h1>No cargo grid</h1>Choose your ship in the MFD charts window (Hauling tab).</div>`;
  // The selected stop: what comes off here (dashed, where it was), then the hold after loading.
  const at = sel, L = plan.loading[at], stop = plan.stops[at];
  const out = L.unloaded || (at > 0 ? plan.loading[at - 1].boxes.filter(b => b.dropStop === at) : []);
  const grids = plan.ship.grids, maxH = Math.max(...grids.map(g => g.h)), y = Math.min(Math.max(0, layer), maxH - 1);
  const area = frame ? { w: S * 0.42, h: H * 0.52 } : { w: S * 0.5, h: H * 0.7 };
  const lay = gridArms(plan.ship), GAP = 4, PG = Math.round(S / 60), NUM = Math.round(S / 54) + 3, TITLE = Math.round(S / 60) + 4;
  let scale, arms = [];
  if (lay) { // as big as the arms allow: their widths (cells) side by side, their lengths one row of arms below the other
    arms = lay.arms.map(([name, rows]) => ({ name, rows, n: Math.max(...rows.map(r => r.length)),
      w: Math.max(...rows.map(r => r.reduce((t, gi) => t + grids[gi].w, 0))), l: rows.reduce((t, r) => t + Math.max(...r.map(gi => grids[gi].l)), 0) }));
    const nr = Math.ceil(arms.length / lay.cols), at = (r, c) => arms.filter((_, i) => i % lay.cols === c && Math.floor(i / lay.cols) === r);
    const sumW = Array.from({ length: lay.cols }, (_, c) => Math.max(...arms.filter((_, i) => i % lay.cols === c).map(a => a.w))).reduce((t, v) => t + v, 0);
    const sumL = Array.from({ length: nr }, (_, r) => Math.max(...arms.filter((_, i) => Math.floor(i / lay.cols) === r).map(a => a.l))).reduce((t, v) => t + v, 0);
    const n = Math.max(...arms.map(a => a.n)); // grids side by side in an arm, each with its 4 px edges
    const fixedW = lay.cols * ((n - 1) * GAP + n * 8) + (lay.cols - 1) * PG + 8;
    const fixedL = Array.from({ length: nr }, (_, r) => TITLE + Math.max(...Array.from({ length: lay.cols }, (_, c) => at(r, c)).flat().map(a => a.rows.length * NUM))).reduce((t, v) => t + v, 0) + (nr - 1) * PG;
    // Narrow arms side by side leave the height unused: the grids then take more of the width (up to 55 %).
    const byLength = Math.min((area.h - fixedL) / sumL, S / 14);
    area.w = Math.min(Math.max(area.w, sumW * byLength + fixedW), S * (frame ? 0.55 : 0.6));
    scale = Math.min((area.w - fixedW) / sumW, byLength);
  } else {
    const cols = Math.ceil(Math.sqrt(grids.length)), rows = Math.ceil(grids.length / cols);
    scale = Math.min(...grids.map(g => Math.min((area.w - cols * 12) / cols / g.w, (area.h - rows * 30) / rows / g.l)), S / 14);
  }
  const OPEN = '4px solid #ffd166', SHUT = '2px solid #2f9e4a';
  const fresh = new Set(L.loaded);
  // Each box shows its drop-off stop and contract letter (3A), so deliveries to the same stop can be told apart, and
  // its cargo's short name (SIL), to match the boxes to the cargo.
  const tagOf = b => plan.jobs[b.job]?.tag || '', codes = cargoCodes(plan), codeOf = b => codes[plan.jobs[b.job]?.cargo || ''] || '?';
  // Two lines (3A / SIL) as big as the box allows.
  const fontOf = b => Math.max(8, Math.round(Math.min(scale * 0.55, b.w * scale / 2, b.l * scale / 2.3)));
  const gridHtml = grids.map((g, gi) => {
    const box = (b, cls) => `<div class="bx${cls}" style="left:${b.x * scale}px;top:${b.z * scale}px;width:${b.w * scale}px;height:${b.l * scale}px;background:${stopColour(b.dropStop)};${cls === ' out' ? `border-color:${stopColour(b.dropStop)};` : ''}font-size:${cls === ' out' ? Math.max(9, Math.round(scale * 0.34)) : fontOf(b)}px">${cls === ' out' ? `<span>▼${esc(tagOf(b))} ${esc(codeOf(b))}</span>` : `${b.dropStop + 1}${esc(tagOf(b))}<i>${esc(codeOf(b))}</i>`}</div>`;
    const onLayer = b => b.grid === gi && b.y <= y && b.y + b.h > y;
    // Boxes coming off are dashed outlines on top, so cargo loaded into their spot does not hide them.
    const boxes = L.boxes.filter(onLayer).map(b => box(b, fresh.has(b.id) ? '' : ' old')).join('') + out.filter(onLayer).map(b => box(b, ' out')).join('');
    const a = g.access || ['rear'], side = f => (a.includes(f) ? OPEN : SHUT);
    const border = `border-top:${side('front')};border-bottom:${side('rear')};border-left:${side('left')};border-right:${side('right')}`;
    const top = a.includes('top') ? ' · open top' : '';
    const label = lay ? `${gi + 1}` : grids.length > 4 ? `${gi + 1}${top ? ' ↑' : ''}` : `${grids.length > 1 ? `grid ${gi + 1} · ` : ''}${g.w}×${g.h}×${g.l} · max ${g.maxBox}${top}`;
    return `<div class="gr">${label}<div class="cells" style="width:${g.w * scale}px;height:${g.l * scale}px;${border}${y >= g.h ? ';opacity:.3' : ''}">${boxes}</div></div>`;
  });
  const html = lay
    ? `<div style="display:grid;grid-template-columns:repeat(${lay.cols},auto);gap:${PG}px;justify-content:start;align-items:start">${arms.map(a =>
      `<div class="arm"><div class="an">${esc(a.name)}</div>${a.rows.map(r => `<div style="display:flex;gap:${GAP}px">${r.map(gi => gridHtml[gi]).join('')}</div>`).join('')}</div>`).join('')}</div>`
    : gridHtml.join('');
  const offBoxes = L.boxes.filter(b => b.grid < 0).sort((a, b) => a.dropStop - b.dropStop || b.scu - a.scu);
  const offHtml = offBoxes.length ? `<div class="gr" style="align-items:flex-start;width:100%">Off grid (cabin, ramp): ${offBoxes.reduce((t, b) => t + b.scu, 0)}/${plan.ship.offGrid?.scu || 0} SCU · boxes as stop, contract, cargo·SCU<div style="display:flex;flex-wrap:wrap;gap:3px">${offBoxes.map(b =>
    `<div class="bx${fresh.has(b.id) ? '' : ' old'}" style="position:static;flex-direction:row;width:${Math.round(S / 11 + b.scu * 4)}px;height:${Math.round(S / 30)}px;background:${stopColour(b.dropStop)};font-size:${Math.round(S / 60)}px">${b.dropStop + 1}${esc(tagOf(b))} ${esc(codeOf(b))}·${b.scu}</div>`).join('')}</div></div>` : '';
  // Everything the elevator hands out here; boxes with no room are listed too, in red.
  const req = {};
  const add = (b, left) => { const r = (req[`${plan.jobs[b.job]?.cargo || 'cargo'} (${codeOf(b)}) → stop ${b.dropStop + 1}`] ||= { sizes: [], left: [], drop: b.dropStop }); (left ? r.left : r.sizes).push(b.scu); };
  for (const b of L.boxes.filter(b => fresh.has(b.id))) add(b, false);
  for (const b of L.leftOver || []) add(b, true);
  const counts = sizes => Object.entries(sizes.reduce((m, s) => ((m[s] = (m[s] || 0) + 1), m), {})).sort((a, b) => +b[0] - +a[0]).map(([s, n]) => `${n}×${s}`).join(', ');
  // Unloading here: each lot with its boxes and where they are.
  const unloadRows = lots(plan, stop.unload, 'all').map(r => {
    const mine = out.filter(b => plan.jobs[b.job]?.tag === r.tag && plan.jobs[b.job]?.cargo === r.cargo);
    const where = [...new Set(mine.map(b => (b.grid < 0 ? 'off grid' : plan.ship.grids.length > 1 ? `grid ${b.grid + 1}` : '')).filter(Boolean))].join(', ');
    const amount = r.unknown ? '? SCU' : `${r.estimated ? '~' : ''}${r.scu} SCU`;
    return `<div class="req">${r.tag ? `<span class="tg">${esc(r.tag)}</span>` : ''}<span class="dn">▼ ${esc(amount)}</span> ${esc(r.cargo || 'cargo')} (${esc(codes[r.cargo || ''] || '?')})${mine.length ? `: ${counts(mine.map(b => b.scu))}` : ''}${where ? ` · ${esc(where)}` : ''}</div>`;
  });
  const unloadHtml = unloadRows.length ? `<div class="rh">Unload first</div>${unloadRows.join('')}` : '';
  const entries = Object.entries(req).sort((a, b) => a[1].drop - b[1].drop), MAX = Math.max(3, 11 - unloadRows.length - (unloadRows.length ? 1 : 0));
  const reqHtml = entries.slice(0, entries.length > MAX ? MAX - 1 : MAX).map(([k, r]) =>
    `<div class="req">${esc(k)}: ${counts(r.sizes)}${r.left.length ? `${r.sizes.length ? ', ' : ''}<span style="color:#ff8fab">${counts(r.left)} no room</span>` : ''}</div>`).join('') + (entries.length > MAX ? `<div class="req" style="color:#3f7a49">+ ${entries.length - MAX + 1} more lots (box sizes in SCU)</div>` : '');
  return `<div class="nm" style="font-size:${Math.round(S / 38)}px;font-weight:600"><span class="no" style="background:${stopColour(at)};color:#000;padding:0 6px;border-radius:3px">${at + 1}</span> ${stop.unload.length && stop.load.length ? 'Unload, then load at' : stop.unload.length ? 'Unload at' : 'Load at'} ${esc(stop.place.name)} · layer ${y + 1}/${maxH}${L.fits ? '' : ` · <span style="color:#ff8fab">${L.missingScu ? `${L.missingScu} SCU ` : ''}DOES NOT FIT</span>`}${L.reordered ? ' · <span style="color:#ffd166">packed by size</span>' : ''}</div>
    <div class="cg"><div class="grids" style="max-width:${Math.round(area.w + 8)}px">${html}${offHtml}</div><div class="reqs"><div class="rh">Front at the top · <span style="color:#ffd166">yellow edge</span> = open side${out.length ? ' · dashed = unload' : ''}</div>${unloadHtml}${stop.load.length || !unloadHtml ? `<div class="rh">Request at the freight elevator</div>${reqHtml || '<div class="req">Nothing to load here.</div>'}` : ''}</div></div>`;
}

