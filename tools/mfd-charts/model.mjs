// Pure helpers for the MFD screen charts: game slots from Game.log, bindings from actionmaps.xml,
// saved press-to-show markers, and the 1:1 HTML page that is rendered to a PNG for each MFD screen.

export const MFDS = [
  { dev: 'mfd-l', match: /MFD1-L/i, title: 'MFD LEFT', file: 'mfd-l' },
  { dev: 'mfd-r', match: /MFD1-R/i, title: 'MFD RIGHT', file: 'mfd-r' },
];

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const attrs = t => Object.fromEntries([...t.matchAll(/(\w+)="([^"]*)"/g)].map(m => [m[1], m[2]]));

// jsN = enumeration index + 1, unless the latest resort dump (pp_resortdevices) moved the device.
export function parseSlots(log) {
  const names = {};
  for (const m of log.matchAll(/Connected joystick(\d+): (.+?)\s+\{([0-9A-F-]+)\}/g)) names[+m[1]] = m[2].trim();
  const dumps = [...log.matchAll(/<([^>]+)> [^\r\n]*\tjoystick(\d+) \((\d+)\)\t[^\r\n]*/g)];
  const lastTs = dumps.length ? dumps[dumps.length - 1][1].slice(0, 19) : null;
  const slotOf = Object.fromEntries(Object.keys(names).map(k => [k, +k]));
  for (const d of dumps.filter(d => d[1].slice(0, 19) === lastTs)) if (d[2] in slotOf) slotOf[d[2]] = +d[3];
  const slots = {};
  for (const k of Object.keys(names)) slots['js' + (slotOf[k] + 1)] = names[k];
  return { slots, logStart: (/Log started on ([^\r\n]+)/.exec(log) || [])[1]?.trim() || null, resortedAt: lastTs };
}

export const slotFor = (slots, re) => Object.keys(slots).find(js => re.test(slots[js])) || null;

const THEMES = [
  [/movement|quantum|docking/, '#4f9cff'], [/weapons|missiles/, '#ff5a5a'], [/targeting|radar|hailing/, '#ffa330'],
  [/defensive/, '#2fd3bf'], [/power/, '#c77dff'], [/mfd|hud/, '#7f8cff'], [/view/, '#c9a27e'], [/salvage/, '#9ccc65'],
  [/mining/, '#d7b8a8'], [/scanning/, '#26c6da'], [/spaceship_general|seat_general|lights/, '#b0bec5'], [/turret|vehicle_driver/, '#bcaaa4'], [/./, '#bdbdbd'],
];

// Non-blank joystick bindings: { "js5_button1": [{ action, colour, tags }] }. Blank overrides (js5_ ) are unbinds and are skipped.
export function parseBindings(xml) {
  const bound = {};
  for (const map of xml.matchAll(/<actionmap\b[^>]*name="([^"]*)"[^>]*>([\s\S]*?)<\/actionmap>/g))
    for (const a of map[2].matchAll(/<action\b[^>]*name="([^"]*)"[^>]*>([\s\S]*?)<\/action>/g))
      for (const r of a[2].matchAll(/<rebind\b([^>]*)\/?>/g)) {
        const ra = attrs(r[1]); const m = /^(js\d+)_(.+)$/.exec(ra.input || '');
        if (!m || !m[2].trim()) continue;
        const tags = [ra.multiTap && ra.multiTap !== '1' ? `${ra.multiTap}× tap` : '', ra.activationMode ? ra.activationMode.replace(/_/g, ' ') : ''].filter(Boolean);
        (bound[`${m[1]}_${m[2]}`] ||= []).push({ action: a[1], colour: THEMES.find(t => t[0].test(map[1]))[1], tags });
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
    if (kind !== 'button' || !/^mfd-/.test(mk.device)) continue;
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

// Relative centres of the five bezel buttons along each screen edge: the middle one at 0.5, the others `spacing` apart.
// The spacing is user-adjusted on the real screens (MFD charts window); it is not a measured value.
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

function css(S) {
  const fs1 = Math.round(S / 40), fs2 = Math.round(S / 52), fs3 = Math.round(S / 62), pad = Math.round(S / 90);
  return `*{box-sizing:border-box;margin:0}html,body{width:${S}px;height:${S}px;overflow:hidden;background:#000}
body{position:relative;font-family:"Bahnschrift","Segoe UI",Arial,sans-serif;color:#7dff8f;letter-spacing:.02em}
.l{position:absolute;display:flex;flex-direction:column;gap:${Math.round(S / 260)}px;line-height:1.08}
.a{font-size:${fs1}px;font-weight:600}.a.h{font-size:${fs2}px;font-weight:400;opacity:.85}.a i{font-style:normal;font-size:${fs3}px;color:#ffd166;margin-right:4px}
.a b{display:inline-block;width:${Math.round(S / 110)}px;height:${Math.round(S / 110)}px;border-radius:2px;margin-right:5px;vertical-align:middle}
.a.r b{margin:0 0 0 5px}
.n{font-size:${fs3}px;color:#3f7a49;font-family:Consolas,monospace}
.w{white-space:nowrap}.top .a,.bot .a{font-size:${fs2 + 1}px}.top .a.h,.bot .a.h{font-size:${fs3 + 1}px}
.top,.bot{width:${Math.round(S * .136)}px;text-align:center;align-items:center;transform:translateX(-50%)}.top{top:${pad}px}.bot{bottom:${pad}px;flex-direction:column-reverse}
.ol,.or{transform:none}.ol{text-align:left;align-items:flex-start}.or{text-align:right;align-items:flex-end}
.lft,.rgt{max-width:${Math.round(S * .34)}px;transform:translateY(-50%)}.lft{left:${pad}px}.rgt{right:${pad}px;text-align:right;align-items:flex-end}
.cor{width:${Math.round(S * .145)}px;font-size:${fs3}px;gap:1px}.cor .a{font-size:${fs3 + 1}px}
.mid{position:absolute;left:31%;right:31%;top:33%;bottom:33%;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;gap:6px;color:#3f7a49;font-size:${fs3}px}
.mid h1{font-size:${Math.round(S / 26)}px;color:#2f9e4a;font-weight:600}.mid .o{color:#7dff8f;font-size:${fs2}px}.mid .warn{color:#ffd166;font-size:${fs2}px}`;
}

// One square page for one MFD. slot === null means the game has not reported this MFD.
export function buildPage({ title, slot, bound, markers, size = 768, note = '', spacing = DEFAULT_SPACING }) {
  const S = size, pad = Math.round(S / 90) + 'px';
  const head = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css(S)}</style></head><body>`;
  if (!slot) return `${head}<div class="mid"><h1>${esc(title)}</h1><div class="warn">Not reported by the game log.</div>${note ? `<div>${esc(note)}</div>` : ''}</div></body></html>`;
  // Right-side labels end with the colour dot (next to the bezel button); others start with it.
  const lines = (token, right = false) => (bound[`${slot}_${token}`] || []).map(x => {
    const c = caption(x.action), extra = [c.hold ? 'HOLD' : '', ...x.tags.map(t => t.toUpperCase())].filter(Boolean).join(' ');
    const tag = extra ? `<i>${esc(extra)}</i>` : '', dot = `<b style="background:${x.colour}"></b>`, words = c.text.split(' ');
    if (right) {
      const last = words.pop();
      return `<span class="a r${c.hold ? ' h' : ''}">${words.length ? `${tag}${esc(words.join(' '))} ` : ''}<span class="w">${words.length ? '' : tag}${esc(last)}${dot}</span></span>`;
    }
    const [first, ...rest] = words;
    return `<span class="a${c.hold ? ' h' : ''}"><span class="w">${tag}${dot}${esc(first)}</span> ${esc(rest.join(' '))}</span>`;
  }).join('');
  const { bySpot, pos } = layoutButtons(slot, bound, markers, spacing);
  const placed = new Set();
  let h = '';
  for (const [t, p] of Object.entries(pos)) {
    const [cls, prop] = EDGES[p.edge]; placed.add(t);
    // Outermost top/bottom labels start at their button and extend inwards, but not into a corner rocker's labels.
    const outer = (cls === 'top' || cls === 'bot') && Math.abs(p.f - 0.5) > 1.5 * clampSpacing(spacing) + 1e-9;
    const corner = { top: ['Day/night', 'Symbology'], bot: ['Gain', 'Contrast'] }[cls]?.[p.f < 0.5 ? 0 : 1];
    const clear = corner && (bySpot[`${corner} up`] || bySpot[`${corner} down`]) ? Math.round(S / 90 + S * 0.145 + 4) : 0;
    const inset = Math.max(clear, Math.round((p.f < 0.5 ? p.f : 1 - p.f) * S - S * 0.025));
    const style = !outer ? `${prop}:${p.f * 100}%` : `${p.f < 0.5 ? 'left' : 'right'}:${inset}px`;
    h += `<div class="l ${cls}${outer ? (p.f < 0.5 ? ' ol' : ' or') : ''}" style="${style}"><span class="n">${t.replace('button', 'b')}</span>${lines(t, p.edge === 'Right')}</div>`;
  }
  const corner = (style, name, right = false) => {
    const up = bySpot[`${name} up`], dn = bySpot[`${name} down`]; if (!up && !dn) return '';
    [up, dn].forEach(t => t && placed.add(t));
    const row = (t, arrow) => t ? `<span class="n">${name.toUpperCase()} ${arrow} ${t.replace('button', 'b')}</span>${lines(t, right)}` : '';
    return `<div class="l cor" style="${style}">${row(up, '▲')}${row(dn, '▼')}</div>`;
  };
  const right = 'text-align:right;align-items:flex-end';
  h += corner(`left:${pad};top:${pad}`, 'Day/night') + corner(`right:${pad};top:${pad};${right}`, 'Symbology', true);
  h += corner(`left:${pad};bottom:${pad};justify-content:flex-end`, 'Gain') + corner(`right:${pad};bottom:${pad};${right};justify-content:flex-end`, 'Contrast', true);
  const other = Object.keys(bound).filter(k => k.startsWith(slot + '_button') && !placed.has(k.slice(slot.length + 1)))
    .sort((a, b) => +a.replace(/\D+/g, '') - +b.replace(/\D+/g, '')).map(k => {
      const t = k.slice(slot.length + 1), marked = (markers || []).some(m => m.token === t);
      return `<div class="o">${t.replace('button', 'b')} ${marked ? '(marked, unnamed spot)' : '(position not recorded)'}: ${bound[k].map(x => esc(caption(x.action).text)).join(' / ')}</div>`;
    }).join('');
  const axes = Object.keys(bound).filter(k => k.startsWith(slot + '_') && !k.startsWith(slot + '_button')).length;
  return `${head}${h}<div class="mid"><h1>${esc(title)}</h1><div>${slot}${note ? ' · ' + esc(note) : ''}</div>${other}${axes ? `<div class="o">${axes} non-button input(s) not shown</div>` : ''}</div></body></html>`;
}
