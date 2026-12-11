// Builds the hauling plan shown on the MFDs: active Game.log contracts + mobiGlas scans + manual fixes from the
// MFD charts window -> jobs -> ordered stops (route.mjs) -> loading suggestion (packing.mjs).
import { activeHauls } from './missions.mjs';
import { matchName, norm } from './wiki.mjs';
import { planRoute } from './route.mjs';
import { planLoading, offGridSpots } from './packing.mjs';

// overrides (data/hauling/overrides.json, written by the window):
//   { ship: slug, capacity: number, access: { [shipSlug]: ['rear', 'front,rear', ...] } (open faces per grid),
//     offGrid: { [shipSlug]: { "32": 2, "4": 3 } } (overloading: box spots per size outside the grids),
//     (access and offGrid come from data/hauling/ship-settings.json, merged in by hauling.mjs)
//     hidden: [missionId], done: [objectiveId],
//     places: { objectiveId: placeName }, amounts: { objectiveId: { scu, cargo } },
//     manual: [{ id, title, cargo, scu, from, to }] }
// scans (data/hauling/scans.json, from the mobiGlas scan): { missionId: { title, objectives: [{ cargo, scu, from, to }] } }
export const EMPTY_OVERRIDES = { ship: null, capacity: null, access: {}, offGrid: {}, hidden: [], done: [], places: {}, amounts: {}, manual: [] };
const FACE_NAMES = ['front', 'rear', 'left', 'right', 'top'];
// Open faces of a grid: the user's choice, else every face for an external grid and the rear for an enclosed one.
export const isExternalGrid = g => FACE_NAMES.every(f => g.access?.includes(f));
export function gridAccess(grid, chosen) {
  const list = String(chosen || '').split(',').map(f => f.trim()).filter(f => FACE_NAMES.includes(f));
  return list.length ? list : grid.external ? [...FACE_NAMES] : ['rear'];
}

const isSystemName = s => /^\s*\w+ System\s*$/i.test(s || '');

export function buildHaulPlan({ missions, wiki, resolveAll, overrides = {}, scans = {} }) {
  const o = { ...EMPTY_OVERRIDES, ...overrides };
  const found = o.ship ? wiki.ships.find(s => s.slug === o.ship) || null : null;
  const grids = found ? found.grids.map((g, i) => ({ ...g, access: gridAccess(g, o.access?.[found.slug]?.[i]) })) : [];
  // A ship with an external grid (open on every side) cannot be overloaded.
  const overloadable = !grids.some(isExternalGrid);
  const extra = found && overloadable ? o.offGrid?.[found.slug] : null;
  const spots = offGridSpots(extra);
  const offGrid = spots.length ? { spots, scu: spots.reduce((t, s) => t + s, 0) } : null;
  const ship = found && { ...found, offGrid, overloadable, grids };
  const capacity = ship ? ship.capacity + (offGrid?.scu || 0) : o.capacity > 0 ? +o.capacity : null;
  const hidden = new Set(o.hidden), done = new Set(o.done);
  const contracts = activeHauls(missions).filter(m => !hidden.has(m.id));

  // Objective ids repeat across contracts made from the same template, so jobs and fixes use "<missionId>/<objectiveId>".
  const key = (m, x) => `${m.id}/${x.id}`;
  // Resolve all marker positions in one go (the resolver learns each zone's rotation from the clear ones).
  const objs = contracts.flatMap(m => Object.values(m.objectives).map(x => ({ m, x })));
  const resolved = new Map();
  if (resolveAll) resolveAll(objs.map(({ x }) => x.pos)).forEach((r, i) => resolved.set(key(objs[i].m, objs[i].x), r));
  const byName = name => {
    if (!name || isSystemName(name)) return null;
    const hit = matchName(name, wiki.places.filter(p => p.type !== 'Star'), { min: 0.8 });
    return hit ? hit.item : null;
  };
  const makePlace = (name, wikiPlace, unknownKey = null) => {
    const p = wikiPlace;
    const label = name && !isSystemName(name) ? name : p?.name || name || (unknownKey ? 'Unknown place' : '?');
    const placeKey = p ? p.id : name && !isSystemName(name) ? 'name:' + norm(label) : 'unknown:' + unknownKey;
    return { key: placeKey, name: label, system: p?.system || null, body: p?.frame || null, pos: p ? { x: p.x, y: p.y, z: p.z } : null, known: !!p };
  };
  // Pickups of one contract phase share a place; only one of them may carry a marker.
  const markedPickup = (m, objective) => !objective.pos && objective.kind === 'pickup'
    ? Object.values(m.objectives).find(x => x.kind === 'pickup' && x.phase === objective.phase && x.pos) || objective : objective;
  const placeFor = (m, objective, text) => {
    const k = key(m, objective), forced = o.places[k];
    if (forced) return makePlace(forced, byName(forced));
    const r = resolved.get(key(m, markedPickup(m, objective)));
    if (r) return makePlace(text && !isSystemName(text) ? text : r.name, r);
    return makePlace(text, byName(text), k);
  };

  const jobs = [], info = {};
  for (const m of contracts) {
    const scan = scans[m.id];
    const all = Object.values(m.objectives);
    const pickups = all.filter(x => x.kind === 'pickup');
    const drops = all.filter(x => x.kind === 'dropoff').sort((a, b) => a.id.localeCompare(b.id));
    // Scanned deliveries are matched to drop-offs by place name (then in order); each is used once.
    const pool = [...(scan?.deliveries || [])];
    const takeScan = d => {
      if (!pool.length) return null;
      const name = d.place && !isSystemName(d.place) ? d.place : resolved.get(key(m, d))?.name;
      let at = -1;
      if (name) {
        const hit = matchName(name, pool.map((x, i) => ({ name: x.to || '', i })), { min: 0.75 });
        if (hit) at = hit.item.i;
      }
      if (at < 0) at = 0;
      return pool.splice(at, 1)[0];
    };
    drops.forEach(d => {
      if (d.state === 'complete') return;
      // Pickup of the same group; groups without their own marker share the phase's marked pickup.
      const p = pickups.find(x => x.group === d.group) || pickups.find(x => x.phase === d.phase && x.pos) || null;
      const s = takeScan(d);
      const id = key(m, d), pickupId = p ? key(m, p) : null;
      const amount = o.amounts[id] || {};
      const total = d.total ?? s?.total ?? null, delivered = d.total != null ? d.done || 0 : s?.done || 0;
      const scu = amount.scu ?? (total != null ? total - delivered : null);
      const cargo = amount.cargo || d.cargo || s?.cargo || null;
      const onBoard = !p || p.state === 'complete' || done.has(pickupId) || delivered > 0;
      const to = placeFor(m, d, d.place || s?.to);
      const from = onBoard ? null : placeFor(m, p, s?.from);
      if (!done.has(id)) jobs.push({ id, scu, from, to });
      info[id] = { mission: m.id, title: m.title || scan?.title || m.contract, cargo, scu, unit: d.unit || s?.unit || 'SCU', pickup: pickupId, from: from?.name || null, to: to.name, maxBox: scan?.maxBox || null, scanned: !!s, done: done.has(id), pickedUp: onBoard };
    });
  }
  for (const x of o.manual || []) {
    const id = 'manual_' + x.id;
    if (done.has(id)) { info[id] = { mission: null, manual: x.id, title: x.title || 'Manual', cargo: x.cargo || null, scu: x.scu ?? null, unit: 'SCU', pickup: null, from: x.from || null, to: x.to, maxBox: x.maxBox || null, done: true }; continue; }
    jobs.push({ id, scu: x.scu ?? null, from: x.from ? makePlace(x.from, byName(x.from), id + '_from') : null, to: makePlace(x.to, byName(x.to), id + '_to') });
    info[id] = { mission: null, manual: x.id, title: x.title || 'Manual', cargo: x.cargo || null, scu: x.scu ?? null, unit: 'SCU', pickup: null, from: x.from || null, to: x.to, maxBox: x.maxBox || null, done: false, pickedUp: !x.from };
  }

  const route = planRoute(jobs, { capacity });
  const loading = ship ? planLoading(route, info, ship, { boxes: wiki.boxes }) : null;
  return {
    updated: new Date().toISOString(),
    ship: ship ? { name: ship.name, slug: ship.slug, capacity: ship.capacity, grids: ship.grids, offGrid: ship.offGrid, overloadable: ship.overloadable } : null,
    capacity,
    contracts: contracts.map(m => ({ id: m.id, title: m.title || scans[m.id]?.title || m.contract, contract: m.contract, accepted: m.acceptedAt })),
    jobs: info,
    stops: route.stops.map(s => ({ ...s, place: { name: s.place.name, key: s.place.key, known: s.place.known } })),
    totalKm: route.totalKm, exact: route.exact,
    flags: route.flags.concat(jobs.filter(j => j.from && !j.from.known || !j.to.known).map(j => ({ job: j.id, kind: 'unknown-place' }))),
    loading,
  };
}
