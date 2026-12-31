// The ship pages of the MFDs. pageHtml() makes one page from a telemetry frame; below it, the browser part that keeps
// the page at /mfd live. The MFD charts watcher sets page, bezel labels and shield order with window.mfdView({...}).
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const has = v => v !== null && v !== undefined && v !== '' && !(typeof v === 'number' && (!Number.isFinite(v) || Math.abs(v) > 1e30));
const none = '<span class="m">–</span>';
const num = (v, d = 0, unit = '') => !has(v) ? none : (Math.abs(v) < 0.5 / 10 ** d ? 0 : v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) + (unit ? ` <small>${unit}</small>` : '');
const pct = v => has(v) ? Math.round(v * 100) + '%' : none;
const yn = v => has(v) ? (v ? 'Yes' : 'No') : none;
const word = (v, prefix) => { if (!has(v) || /UNSPECIFIED$/.test(v)) return none; const s = v.replace(prefix, '').replace(/_/g, ' ').toLowerCase(); return esc(s[0].toUpperCase() + s.slice(1)); };
const dist = m => !has(m) ? none : m >= 1e9 ? num(m / 1e9, 1, 'Gm') : m >= 1e6 ? num(m / 1e6, 1, 'Mm') : m >= 1e4 ? num(m / 1e3, 0, 'km') : num(m, 0, 'm');
const time = s => { if (!has(s)) return none; const t = Math.max(0, Math.round(s)), p = n => String(n).padStart(2, '0'); return t >= 3600 ? `${Math.floor(t / 3600)}:${p(Math.floor(t / 60) % 60)}:${p(t % 60)}` : `${Math.floor(t / 60)}:${p(t % 60)}`; };
const level = (v, warn = 0.5, bad = 0.25) => !has(v) ? '' : v < bad ? 'x' : v < warn ? 'w' : '';
const big = (k, v, cls = '', bar = null) => `<div><div class="k">${k}</div><div class="v ${cls}">${v}</div>${has(bar) ? `<div class="bar ${cls}"><i style="width:${Math.max(0, Math.min(100, bar * 100)).toFixed(0)}%"></i></div>` : ''}</div>`;
const gauge = (k, v, warn, bad) => big(k, pct(v), level(v, warn, bad), v);
const grid = items => `<div class="big">${items.join('')}</div>`;
const rows = (list, one = false) => `<div class="rows${one ? ' one' : ''}">${list.map(([k, v, c = '']) => `<div class="r"><span>${k}</span><span class="${c}">${v}</span></div>`).join('')}</div>`;
const sec = (title, html) => `<div class="sec"><div class="k">${title}</div>${html}</div>`;
const chips = list => `<div class="cs">${list.map(([t, c]) => `<span class="c ${c}">${esc(t)}</span>`).join('')}</div>`;
const empty = (title, text = '') => `<div class="empty"><h1>${esc(title)}</h1>${esc(text)}</div>`;

const LIGHTS = { pwr: 'POWER', wpn: 'WEAPONS', thr: 'THRUSTERS', shld: 'SHIELDS', cool: 'COOLERS', qdrv: 'QUANTUM DRIVE', radr: 'RADAR', prox: 'PROXIMITY', hit: 'HIT', misl: 'MISSILE' };
const lightClass = s => /MAJOR/.test(s) ? 'x' : /MINOR/.test(s) ? 'w' : /NOMINAL/.test(s) ? '' : 'o';
const lights = v => Object.entries(LIGHTS).map(([k, t]) => [t, lightClass(v.annunciators?.[k] || '')]);
const isOn = v => (v !== null && typeof v === 'object' ? v.enabled : v) === true;
const switches = o => Object.entries(o || {}).map(([k, v]) => [k.replace(/^ifcs_/, '').replace(/_/g, ' ').toUpperCase(), isOn(v) ? '' : 'o']);
const deployed = v => /DEPLOYED$|DEPLOYING$/.test(v || '');
export const shieldLevel = s => has(s?.level) ? s.level : s?.faces?.length ? s.faces.reduce((a, b) => a + b, 0) / s.faces.length : null;
const amount = (w, type) => { const list = (w?.countermeasures || []).filter(c => c.type.endsWith(type)); return w ? list.reduce((n, c) => n + c.amount, 0) : null; };

// Shield faces as a square around the hull. The game sends the faces without names, so which number is which side is a
// setting: order lists the sides of face 1, 2, 3, 4.
export const FACE_ORDER = ['front', 'rear', 'left', 'right'];
export function shieldSquare(faces, hull, order = FACE_ORDER, off = false) {
  const cls = { front: 'fr', rear: 're', left: 'le', right: 'ri' }, list = faces || [];
  const face = (v, i, c) => `<div class="f ${c} ${off ? 'm' : level(v)}">${list.length > 1 ? `<small>${i + 1}</small>` : ''}${pct(v)}</div>`;
  const around = list.length === 1 ? face(list[0], 0, 'all') : list.slice(0, 4).map((v, i) => face(v, i, cls[order[i]])).join('');
  return `<div><div class="sq">${around}<div class="hull"><span class="k">HULL</span><b class="${level(hull, 0.75, 0.5)}">${pct(hull)}</b></div></div>` +
    (list.length > 4 ? `<div class="m">${list.slice(4).map((v, i) => `Face ${i + 5}: ${pct(v)}`).join(' · ')}</div>` : '') + '</div>';
}

const TITLES = { ship: 'SHIP', nav: 'NAVIGATION', combat: 'COMBAT', systems: 'SYSTEMS', pilot: 'PILOT', mission: 'MISSION', server: 'GAME AND SERVER' };
/** The page's HTML. frame: a telemetry frame or null; log: what gamelog.mjs found, or null. */
export function pageHtml(page, frame, log = null, { status = '', shieldOrder = FACE_ORDER, now = Date.now() } = {}) {
  const v = frame?.vehicle?.state, w = frame?.weapons, a = frame?.actor, s = a?.state, vt = a?.vitals, env = a?.environment, d = frame?.game?.debug;
  const fl = v?.flight, i = fl?.instruments, q = v?.quantum_travel, gunner = /GUNNER$/.test(s?.crew_role || '');
  const inTurret = x => gunner && x === 0 ? null : x; // the game sends 0 for fuel and countermeasures to a gunner
  const fuel = x => x === 0 && v?.power?.engines === false ? null : inTurret(x); // and 0 for fuel while the engines are off
  const mode = { NAVIGATION: 'NAV', SCM: 'SCM', STEALTH: 'STEALTH' }[(v?.master_mode?.mode || '').replace('VEHICLE_MASTER_MODE_', '')] || none;
  // NAV mode drains the shields to 0 by itself: grey, so that red always means trouble.
  const nav = /NAVIGATION$/.test(v?.master_mode?.mode || ''), shieldGauge = () => (nav ? big('SHIELDS', pct(shields), 'm', shields) : gauge('SHIELDS', shields));
  const head = `<div class="hd"><b>${TITLES[page] || esc(page)}</b><span>${v ? esc(v.name || v.class_name) : ''}</span></div>`;
  const shields = shieldLevel(v?.shields), h2 = fuel(i?.hydrogen_fuel), qf = fuel(i?.quantum_fuel), boost = i?.boost?.reserves;
  const place = s?.location?.hierarchy?.at(-1), hot = has(env?.external_temperature) ? num(env.external_temperature, 0, '°C') : none;
  if (!frame && page !== 'mission') return head + empty('No ship data', status || 'Waiting for the game.');
  const noShip = () => head + empty('Not in a ship', 'Get into a ship to see its readings.');
  const BODY = {
    ship() {
      if (!v) return noShip();
      const warn = lights(v).filter(([, c]) => c === 'w' || c === 'x');
      return head + grid([big('SPEED', num(i?.speed, 0, 'm/s')), big('MODE', mode), big('ALTITUDE', dist(i?.altitude)),
        gauge('HULL', v.health, 0.75, 0.5), shieldGauge(), gauge('BOOST', boost),
        gauge('HYDROGEN FUEL', h2, 0.25, 0.1), gauge('QUANTUM FUEL', qf, 0.25, 0.1), big('DECOYS / NOISE', `${num(inTurret(amount(w, 'DECOY')))} / ${num(inTurret(amount(w, 'NOISE')))}`)]) +
        sec('WARNINGS', warn.length ? chips(warn) : '<span class="m">None</span>') +
        sec('SHIP', chips([[deployed(fl?.state?.gear) ? 'GEAR DOWN' : 'GEAR UP', deployed(fl?.state?.gear) ? '' : 'o'], ...(has(fl?.state?.vtol) ? [['VTOL', deployed(fl.state.vtol) ? '' : 'o']] : []),
          ...(v.doors?.open_state && !/UNSPECIFIED/.test(v.doors.open_state) ? [[/OPENED$/.test(v.doors.open_state) ? 'DOORS OPEN' : 'DOORS CLOSED', /OPENED$/.test(v.doors.open_state) ? 'w' : 'o'], [/UNLOCKED$/.test(v.doors.lock_state) ? 'UNLOCKED' : 'LOCKED', 'o']] : []),
          ['LIGHTS', v.lights_enabled ? '' : 'o'], ['LANDED', fl?.state?.is_landed ? '' : 'o']]));
    },
    nav() {
      if (!v) return noShip();
      const going = q?.destination;
      return head + grid([big('DESTINATION', going ? esc(going.display_name || going.id) : none, 't'), big('TIME LEFT', time(q?.eta_seconds)), big('DISTANCE', dist(q?.remaining_distance_m)),
        big('SPOOL', pct(q?.spool_ratio), '', q?.spool_ratio), big('CALIBRATION', pct(q?.calibration_ratio), '', q?.calibration_ratio), gauge('QUANTUM FUEL', qf, 0.25, 0.1),
        big('SPEED', num(i?.speed, 0, 'm/s')), big('MODE', mode), gauge('HYDROGEN FUEL', h2, 0.25, 0.1)]) +
        rows([['Quantum drive', word(q?.state, 'QUANTUM_TRAVEL_STATE_')], ['Heading', has(i?.heading) ? Math.round(i.heading) % 360 + '°' : none], ['Altitude', dist(i?.altitude)], ['Radar altitude', dist(i?.radar_altitude)],
          ['Vertical speed', num(i?.vertical_speed_indicator, 1, 'm/s')], ['Air density', num(i?.atmospheric_density, 3)], ['Place', place ? esc(place.display_name || place.id) : none], ['Jurisdiction', s?.location?.jurisdiction ? esc(s.location.jurisdiction.display_name) : none],
          ['Armistice zone', yn(s?.location?.armistice_zone)], ['Outside', hot]]);
    },
    combat() {
      if (!v) return noShip();
      const guns = w?.weapons || [], hits = lights(v).filter(([, c]) => c === 'w' || c === 'x');
      const aim = [['STAGGERED FIRE', w?.settings?.staggered_fire], ['GIMBALS LOCKED', w?.settings?.gimbals_locked]].filter(([, on]) => has(on)).map(([t, on]) => [t, on ? '' : 'o']);
      return head + grid([shieldGauge(), gauge('BOOST', boost), big('SPEED', num(i?.speed, 0, 'm/s')),
        big('DECOYS', num(inTurret(amount(w, 'DECOY')))), big('NOISE', num(inTurret(amount(w, 'NOISE')))), big('G-FORCE', num(i?.g_meter?.current, 1, 'g'))]) +
        `<div class="mid">${shieldSquare(v.shields?.faces?.length ? v.shields.faces : has(shields) ? [shields] : [], v.health, shieldOrder, nav)}</div>` +
        `<div class="warn">${sec('WARNINGS', hits.length ? chips(hits) : '<span class="m">None</span>')}</div>` +
        sec('WEAPONS', (aim.length ? `<div class="aim">${chips(aim)}</div>` : '') + (guns.length ? rows([...guns.slice(0, guns.length > 10 ? 9 : 10).map(g => [esc(g.name.replace(/_\d{6,}$/, '').replace(/_/g, ' ')), g.ready_to_fire ? 'Ready' : g.is_powered ? 'Not ready' : 'No power', g.ready_to_fire ? '' : 'w']), ...(guns.length > 10 ? [['More weapons', guns.length - 9]] : [])], guns.length < 4) : '<span class="m">None sent</span>'));
    },
    systems() {
      if (!v) return noShip();
      return head + sec('WARNING LIGHTS', chips(lights(v))) + sec('POWER', chips(switches(v.power))) + sec('FLIGHT SETTINGS', chips(switches(fl?.settings))) + sec('WEAPON SETTINGS', chips(switches(w?.settings)));
    },
    pilot() {
      const of = g => (g && g.max ? g.current / g.max : null), helmet = log?.helmet ? (log.helmet.on ? 'On' : 'Off') : none, air = env?.breathable_atmosphere;
      return head + grid([gauge('HEALTH', of(vt?.health), 0.75, 0.4), gauge('HUNGER', of(vt?.hunger), 0.35, 0.2), gauge('THIRST', of(vt?.thirst), 0.35, 0.2),
        gauge('OXYGEN', of(vt?.oxygen), 0.5, 0.25), big('HELMET', helmet, helmet === 'Off' ? (air === false ? 'x' : 'w') : ''), big('AIR', has(air) ? (air ? 'Breathable' : 'Not breathable') : none, 't' + (air === false ? ' w' : ''))]) +
        rows([['aUEC balance', num(s?.uec_balance)], ['CrimeStat', num(s?.crime_stat), s?.crime_stat > 0 ? 'x' : ''], ['Heart rate', num(vt?.heart_rate, 0, 'bpm')], ['Body temperature', num(vt?.body_temperature?.current, 1, '°C')],
          ['Outside', hot], ['Radiation', num(env?.ambient_radiation_rate, 2)], ['Gravity', num(vt?.gravity, 2, 'g')], ['Pressure', num(vt?.pressure, 2, 'atm')],
          ['Role', word(s?.crew_role, 'ACTOR_CREW_ROLE_')], ['Doing', word(s?.locomotion, 'ACTOR_LOCOMOTION_STATE_')], ['Place', place ? esc(place.display_name || place.id) : none], ['Intoxication', num(vt?.intoxication_level)]]);
    },
    mission() {
      const c = s?.tracked_contract?.details, e = log?.elevator, items = Object.values(log?.items || {});
      const item = n => esc(n.split('_').filter(x => !/^\d+$/.test(x)).join(' '));
      return head + sec('TRACKED CONTRACT', c ? rows([['Title', esc(c.title)], ['From', esc(c.giver_name)], ['Now', esc(c.current_objective?.text) || none], ['Done', `${num(c.objectives_completed)} of ${num(c.objectives_total)}`], ['Time left', c.ends_at_unix_ms ? time((c.ends_at_unix_ms - now) / 1000) : none]], true) : '<span class="m">None sent</span>') +
        sec('FREIGHT ELEVATOR', rows([['State', e ? esc(e.text) : '<span class="m">Not used yet</span>'], ['Last request', log?.request ? (log.request.count ? `${log.request.count} items` : 'Empty elevator') : none], ['Storage here', log?.storage ? `${log.storage.more ? 'At least ' : ''}${log.storage.count} items` : none]], true)) +
        sec('ITEMS', items.length ? rows(items.slice(0, 7).map(x => [esc(x.spot), item(x.name)]), true) : '<span class="m">None seen yet</span>');
    },
    server() {
      if (!d) return head + empty('No debug data', 'Turn on the debug information of Game Telemetry in the game options.');
      const n = d.network, sv = d.server, loss = n?.packet_loss_percent;
      return head + grid([big('GAME FPS', num(d.fps)), big('SERVER FPS', num(sv?.fps, 1), has(sv?.fps) && sv.fps < 10 ? 'w' : ''), big('PING', num(n?.ping_ms, 0, 'ms'), n?.ping_ms > 150 ? 'w' : ''),
        big('PACKET LOSS', has(loss) ? loss.toFixed(1) + '%' : none, loss >= 5 ? 'x' : loss >= 1 ? 'w' : ''), big('VIDEO MEMORY', num(d.vram ? d.vram.used_mb / 1024 : null, 1, 'GB'), d.vram?.used_mb > d.vram?.budget_mb * 0.95 ? 'w' : '', d.vram?.budget_mb ? d.vram.used_mb / d.vram.budget_mb : null), big('HITCHES', num(sv?.hitch_count))]) +
        rows([['Whole frame', num(d.frame_time_ms, 1, 'ms')], ['Graphics card', num(d.gpu_ms, 1, 'ms')], ['Main thread', num(d.main_thread_ms, 1, 'ms')], ['Render thread', num(d.render_thread_ms, 1, 'ms')], ['Fastest server frame', num(sv?.min_frame_time_ms, 0, 'ms')], ['Slowest server frame', num(sv?.max_frame_time_ms, 0, 'ms')],
          ['Receiving', num(has(n?.bits_per_second_in) ? n.bits_per_second_in / 1000 : null, 0, 'kbit/s')], ['Sending', num(has(n?.bits_per_second_out) ? n.bits_per_second_out / 1000 : null, 0, 'kbit/s')], ['Shard', esc(d.shard_name || d.shard_id) || none], ['Game mode', esc(frame.game.game_mode) || none]]);
    },
  };
  return BODY[page] ? BODY[page]() : head + empty('Unknown page');
}

if (typeof document !== 'undefined') {
  const page_ = /** @type {any} */ (window), main = document.getElementById('main'), bezel = document.getElementById('bezel'), ask = new URLSearchParams(location.search);
  let view = { page: ask.get('page') || 'ship', bezel: '', sides: false, shieldOrder: FACE_ORDER }, frame = null, log = null, status = '', at = 0, shown = '';
  const full = new Set();
  const draw = () => {
    const html = pageHtml(view.page, frame, log, { status, shieldOrder: view.shieldOrder }), key = view.bezel + view.sides + html;
    if (key === shown) return;
    shown = key; document.body.classList.toggle('sides', !!view.sides); bezel.innerHTML = view.bezel; main.innerHTML = html;
    // Large text where it fits; a page that once needed the smaller size keeps it, so it does not jump.
    const large = !view.sides && !full.has(view.page);
    document.body.classList.toggle('roomy', large);
    if (large && main.scrollHeight > main.clientHeight) { full.add(view.page); document.body.classList.remove('roomy'); }
    page_.mfdChanged?.('');
  };
  page_.mfdView = v => { view = { ...view, ...v }; draw(); };
  let due = null;
  const soon = () => { due ||= setTimeout(() => { due = null; draw(); }, 200); }; // the numbers change ten times a second; five redraws are enough
  const stream = new EventSource(ask.has('test') ? '/test-stream?scene=' + (Number(ask.get('test')) || 0) : '/stream');
  stream.addEventListener('frame', e => { frame = JSON.parse(e.data).frame; at = Date.now(); soon(); });
  stream.addEventListener('log', e => { log = JSON.parse(e.data); soon(); });
  stream.addEventListener('status', e => { const s = JSON.parse(e.data); status = s.text; if (!s.ok) frame = null; soon(); });
  stream.onerror = () => { frame = null; status = 'The ship data service is not running.'; soon(); };
  setInterval(() => { if (frame && Date.now() - at > 3000) { frame = null; status = 'No new data from the game.'; draw(); } }, 1000);
  draw();
}
