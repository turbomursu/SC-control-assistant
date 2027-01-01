// Star Citizen Wiki API data for the hauling planner (https://docs.star-citizen.wiki/): starmap positions, cargo ships
// with their cargo grids, commodity names and cargo box sizes. Cached in data/hauling/ and refreshed weekly; when the API
// cannot be reached the cache is used, however old.
import fs from 'node:fs';
import path from 'node:path';

const API = 'https://api.star-citizen.wiki/api';
const WEEK = 7 * 24 * 3600e3;
export const SYSTEMS = ['stanton', 'pyro', 'nyx'];
export const CELL = 1.25; // metres per SCU cell
// Box footprints [width, height, length] in 1.25 m cells, from the items' cargo_dimension. Used if the API has none.
export const BOX_FALLBACK = { 1: [1, 1, 1], 2: [1, 1, 2], 4: [2, 1, 2], 8: [2, 2, 2], 16: [2, 2, 4], 24: [2, 2, 6], 32: [2, 2, 8] };

async function getJson(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'SC-Control-Assistant hauling planner' }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}
const query = params => new URLSearchParams(params).toString();
async function allPages(endpoint, params = {}) {
  const out = [];
  for (let page = 1; ; page++) {
    const j = await getJson(`${API}/${endpoint}?${query({ ...params, 'page[size]': '100', 'page[number]': String(page) })}`);
    out.push(...j.data);
    if (!j.meta || page >= j.meta.last_page) return out;
  }
}

// Reads <dir>/<name>.json if younger than maxAge, else loads it fresh; a stale or missing cache is the fallback.
async function cached(dir, name, loader, { maxAge = WEEK, offline = false } = {}) {
  const file = path.join(dir, name + '.json');
  let old = null;
  try { old = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { }
  if (old && (offline || Date.now() - Date.parse(old.fetched) < maxAge)) return old.data;
  if (offline) return null;
  try {
    const data = await loader();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ fetched: new Date().toISOString(), data }));
    return data;
  } catch (e) {
    if (old) return old.data;
    throw e;
  }
}

const loadPlaces = async () => (await Promise.all(SYSTEMS.map(async system => {
  const j = await getJson(`${API}/locations/positions?${query({ 'filter[system]': system })}`);
  return j.data.map(e => ({ id: e.uuid, name: e.name, type: e.type, system, parent: e.parent_uuid, x: e.x, y: e.y, z: e.z }));
}))).flat();

// Cargo grids in whole 1.25 m cells: { w, h, l, scu, maxBox, external }. The API has no door or grid position data;
// external is true for open grids (Raft, Hull series) but also for some enclosed holds (Caterpillar, Ironclad).
export function shipGrids(vehicle) {
  return (vehicle.cargo_grids || []).filter(g => g.scu > 0 && g.width && g.height && g.length).map(g => ({
    w: Math.round(g.width / CELL), h: Math.round(g.height / CELL), l: Math.round(g.length / CELL), scu: g.scu,
    maxBox: g.max_scu_box || vehicle.cargo_limits?.max_scu_box || 32, external: !!g.external,
  }));
}
// Grids the API has wrong, as found in the game: { ship name: [the API's grids as 'w×h×l' (the fix applies only while
// the API still has these), the grids to use instead] }. New grids go after the API's, so grid numbers stay the same.
const SHIP_FIXES = {
  // One 5×3×8 grid for 16 SCU boxes in the API; in the game the hold takes 8 boxes of 8 SCU, and the space left over
  // (a layer on top and a strip at the side) only boxes up to 2 SCU.
  'Zeus Mk II CL': [['5×3×8', '2×2×1', '2×2×1'], g => [
    { ...g[0], w: 4, h: 2, l: 8, scu: 64, maxBox: 8 }, g[1], g[2],
    { ...g[0], w: 5, h: 1, l: 8, scu: 40, maxBox: 2 }, { ...g[0], w: 1, h: 2, l: 8, scu: 16, maxBox: 2 }]],
};
export function fixShips(ships) {
  return ships.map(ship => {
    const fix = SHIP_FIXES[ship.name];
    return fix && ship.grids.map(g => `${g.w}×${g.h}×${g.l}`).join() === fix[0].join() ? { ...ship, grids: fix[1](ship.grids) } : ship;
  });
}
// Other looks of the same ship, which the list may not have: computer-flown, event and reward versions.
const SAME_SHIP = /^-(pu|collector|exec|unmanned|gs|civilian|military|stealth|indust)/;
const shipWords = (name, maker = '') => { const n = String(name || '').toLowerCase().trim(), m = String(maker || '').toLowerCase(); return m && n.startsWith(m + ' ') ? n.slice(m.length + 1) : n; };
/** The cargo ship of the list that the game's vehicle is, or null (no cargo grid, or a ground vehicle). */
export function findShip(ships, v) {
  if (!v || (v.type && v.type !== 'VEHICLE_TYPE_SPACESHIP')) return null;
  const id = String(v.class_name || '').replace(/_\d{6,}$/, '').replaceAll('_', '-').toLowerCase(), name = shipWords(v.name, v.manufacturer);
  return ships.find(s => s.slug === id) || (name && ships.find(s => s.name.toLowerCase() === String(v.name).toLowerCase() || shipWords(s.name, v.manufacturer) === name)) ||
    ships.filter(s => id.startsWith(s.slug) && SAME_SHIP.test(id.slice(s.slug.length))).sort((a, b) => b.slug.length - a.slug.length)[0] || null;
}
const loadShips = async () => (await allPages('vehicles', { 'filter[cargo_capacity]': '>0' }))
  .map(v => ({ name: v.name, slug: v.slug, capacity: v.cargo_capacity, grids: shipGrids(v) }))
  .filter(v => v.grids.length)
  .sort((a, b) => a.name.localeCompare(b.name));

/** The lots of a contract type: [{ cargo, scu (null when the game picks it at random), maxBox }], in the game's lot order. */
export function contractLots(mission) {
  return (mission?.hauling_orders || []).filter(o => o.kind === 'Resource' && o.max_scu > 0 && o.max_container_size > 0) // size -1: a placeholder, not cargo
    .map(o => ({ cargo: o.name, scu: o.min_scu == null || o.min_scu === o.max_scu ? o.max_scu : null, maxBox: o.max_container_size }));
}
/** Contract types by the id in Game.log, kept in contract-types.json. Returns only the ones known; a failed one is asked again later. */
export async function loadContractTypes(dir, ids) {
  const file = path.join(dir, 'contract-types.json');
  let known = {};
  try { known = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none yet */ }
  const wanted = [...new Set(ids)].filter(id => !(Date.now() - Date.parse(known[id]?.fetched) < WEEK)).slice(0, 20);
  await Promise.all(wanted.map(async id => {
    try { const { data } = await getJson(`${API}/missions/${id}`); known[id] = { fetched: new Date().toISOString(), name: data.debug_name, lots: contractLots(data) }; } catch { /* offline or not listed */ }
  }));
  if (wanted.some(id => known[id])) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(known, null, 1)); }
  return known;
}

const loadCommodities = async () => [...new Set((await allPages('commodities')).map(c => c.name).filter(Boolean))].sort();

async function loadBoxes() {
  const boxes = {};
  for (const scu of Object.keys(BOX_FALLBACK)) {
    const j = await getJson(`${API}/items/Carryable_TBO_FL_${scu}SCU_Commodity_Metal_Agricium`);
    const d = j.data?.cargo_dimension;
    boxes[scu] = d ? [d.width, d.height, d.length].map(m => Math.round(m / CELL)) : BOX_FALLBACK[scu];
  }
  return boxes;
}

// Everything the planner needs. Missing parts are null when offline with no cache.
export async function loadWiki(dir, { offline = false } = {}) {
  const get = async (name, loader) => { try { return await cached(dir, name, loader, { offline }); } catch (e) { return { error: e.message }; } };
  const [places, ships, commodities, boxes] = await Promise.all([
    get('places', loadPlaces), get('cargo-ships', loadShips), get('commodities', loadCommodities), get('boxes', loadBoxes)]);
  const errors = [places, ships, commodities, boxes].filter(x => x?.error).map(x => x.error);
  const ok = x => (x && !x.error ? x : null);
  return { places: ok(places) || [], ships: fixShips(ok(ships) || []), commodities: ok(commodities) || [], boxes: ok(boxes) || BOX_FALLBACK, errors };
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const distance = dist;

// Zones that Game.log marker positions are relative to: planets, moons, Lagrange points ("MIC L4") and the star.
const isFrame = p => p.type === 'Planet' || p.type === 'Moon' || p.type === 'Star' || /^[A-Z]{3} L\d$/.test(p.name);

// Game.log mission markers are given in their zone's own frame, which is the API's frame turned about z by an unknown
// angle (e.g. 180° for microTech, 0° for Hurston). Distance from the z axis and height along it survive that turn, so
// places are matched on those; each frame's angle is then learned from clear matches and used to settle close calls.
// resolveAll(positions) -> one { ...place, km, frame } or null per position.
export function makeResolver(places, { maxKm = 15 } = {}) {
  const frames = places.filter(isFrame);
  const targets = places.filter(p => p.type !== 'Star' && p.name && !isFrame(p));
  const candidates = pos => {
    const rxy = Math.hypot(pos[0], pos[1]), out = [];
    for (const f of frames) {
      for (const t of targets) {
        if (t.system !== f.system) continue;
        const vx = t.x - f.x, vy = t.y - f.y, vz = t.z - f.z;
        const d = Math.hypot(Math.hypot(vx, vy) - rxy, vz - pos[2]);
        if (d <= maxKm * 1000) out.push({ d, t, f, angle: Math.atan2(pos[1], pos[0]) - Math.atan2(vy, vx) });
      }
    }
    return out.sort((a, b) => a.d - b.d);
  };
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  return function resolveAll(positions) {
    const all = positions.map(p => (p ? candidates(p) : []));
    const angles = {};
    for (const c of all) { // clear match: one place, or the next one is much further off
      if (c.length && (c.length === 1 || c[1].d > 3 * c[0].d + 2000)) (angles[c[0].f.id] ||= []).push(c[0].angle);
    }
    const angleOf = {};
    for (const [id, list] of Object.entries(angles)) angleOf[id] = Math.atan2(list.reduce((s, a) => s + Math.sin(a), 0), list.reduce((s, a) => s + Math.cos(a), 0));
    return all.map(c => {
      if (!c.length) return null;
      // Where the frame's angle is known, a candidate at the wrong longitude is penalised by its arc distance.
      // Clinics and medstations sit next to the station or city they belong to, so they lose close calls.
      const score = x => (x.f.id in angleOf ? Math.hypot(x.d, Math.abs(wrap(x.angle - angleOf[x.f.id])) * Math.hypot(x.t.x - x.f.x, x.t.y - x.f.y)) : x.d)
        + (/Clinic|Medstation/i.test(x.t.name) ? 8000 : 0);
      const best = c.reduce((b, x) => (score(x) < score(b) ? x : b));
      return { ...best.t, km: best.d / 1000, frame: best.f.name };
    });
  };
}

export const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();
// "Everus Harbor above Hurston" -> "Everus Harbor"; "HDPC-Farnesway on Hurston" -> "HDPC-Farnesway".
export const stripWhere = s => String(s || '').replace(/\s+(above|on|at|near|orbiting|in)\s+[A-Z][\w' -]*$/i, '').trim();

function similarity(a, b) {
  if (a === b) return 1;
  const m = a.length, n = b.length;
  if (!m || !n) return 0;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[n] / Math.max(m, n);
}

// Best match for a (possibly OCR-damaged) name among candidates (strings or { name } objects).
export function matchName(text, candidates, { min = 0.72 } = {}) {
  const want = norm(stripWhere(text));
  if (!want) return null;
  let best = null;
  for (const c of candidates) {
    const name = typeof c === 'string' ? c : c.name;
    const n = norm(name);
    const score = n === want ? 1 : n.startsWith(want) || want.startsWith(n) ? 0.95 * Math.min(n.length, want.length) / Math.max(n.length, want.length) + 0.05 : similarity(n, want);
    if (!best || score > best.score) best = { item: c, name, score };
  }
  return best && best.score >= min ? best : null;
}
