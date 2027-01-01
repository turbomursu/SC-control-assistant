// Builds the hauling plan shown on the MFDs: active Game.log contracts + mobiGlas scans + manual fixes from the
// MFD charts window -> jobs -> ordered stops (route.mjs) -> loading suggestion (packing.mjs).
import { activeHauls } from './missions.mjs';
import { matchName, norm } from './wiki.mjs';

// A Lagrange station's designator ("HUR-L2 ").
const DESIGNATOR = /^[A-Z]{3,4}-L\d\s+/;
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
const systemOf = s => (isSystemName(s) ? s.trim().split(/\s+/)[0].toLowerCase() : null);
const lotNo = x => +x.id.split('_')[2];
// The game marks only the first lot of each place: lots 0* 1 2 3* 4 5 are three for the first place and three for the
// second. So a lot without a marker belongs with the nearest marked one before it.
export const markedLot = (lot, all) => lot.pos ? lot : all.filter(x => x.kind === lot.kind && x.phase === lot.phase && x.pos && lotNo(x) < lotNo(lot))
  .sort((a, b) => lotNo(b) - lotNo(a))[0] || null;

// Fills in what the game did not log, from the contract type (wiki.mjs contractLots). Lot n of the type is pickup n; with one
// pickup place it is drop-off n too, with several pickup places the drop-offs are one per cargo. Returns the mission with
// lots: [{ cargo, scu, maxBox, drop }], or as it was when the type does not fit it.
export function fillFromType(m, lots) {
  const all = Object.values(m.objectives), phases = new Set(all.map(x => x.phase));
  if (!lots?.length || phases.size !== 1) return m;
  const phase = [...phases][0], many = all.filter(x => x.kind === 'pickup' && x.pos).length > 1, cargos = [...new Set(lots.map(l => l.cargo))];
  const mine = lots.map((l, i) => ({ ...l, drop: many ? cargos.indexOf(l.cargo) : i })), count = many ? cargos.length : lots.length;
  const of = n => mine.filter(l => l.drop === n), drops = all.filter(x => x.kind === 'dropoff');
  if (drops.some(d => lotNo(d) >= count || (d.cargo && norm(d.cargo) !== norm(of(lotNo(d))[0].cargo))) || all.some(x => x.kind === 'pickup' && lotNo(x) >= lots.length)) return m;
  const objectives = { ...m.objectives };
  for (let n = 0; n < count; n++) {
    const id = `dropoff_${phase}_${n}`, old = objectives[id];
    // A lot the log does not have is added only for a contract accepted in this log: of an older one it may be delivered.
    if (!old && !m.acceptedAt) continue;
    const scu = of(n).every(l => l.scu != null) ? of(n).reduce((t, l) => t + l.scu, 0) : null;
    objectives[id] = { id, kind: 'dropoff', phase, group: `${phase}_${n}`, pos: null, state: 'pending', done: null, place: null, ...old,
      total: old?.total ?? scu, cargo: old?.cargo || of(n)[0].cargo, unit: old?.unit || 'SCU' };
  }
  return { ...m, objectives, lots: mine };
}

/** Jump gates from the map data: { stanton: { pyro: {x,y,z} }, … } */
export function jumpGates(places) {
  const gates = {};
  for (const p of places) { const to = /^(\w+) Gateway$/.exec(p.name || '')?.[1].toLowerCase(); if (to && p.system) (gates[p.system] ||= {})[to] = { x: p.x, y: p.y, z: p.z }; }
  return gates;
}

// previous: the last plan, for where cargo already on board was put.
export function buildHaulPlan({ missions, wiki, resolveAll, overrides = {}, scans = {}, previous = null, types = {} }) {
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
  const contracts = activeHauls(missions).filter(m => !hidden.has(m.id)).map(m => fillFromType(m, types[m.type]?.lots));

  // Objective ids repeat across contracts made from the same template, so jobs and fixes use "<missionId>/<objectiveId>".
  const key = (m, x) => `${m.id}/${x.id}`;
  // Resolve all marker positions in one go (the resolver learns each zone's rotation from the clear ones).
  const objs = contracts.flatMap(m => Object.values(m.objectives).map(x => ({ m, x })));
  const resolved = new Map();
  if (resolveAll) resolveAll(objs.map(({ x }) => x.pos)).forEach((r, i) => resolved.set(key(objs[i].m, objs[i].x), r));
  // Contracts and scans often leave out a station's Lagrange designator ("Faithful Dream Station" for
  // "HUR-L2 Faithful Dream Station"), so names are also matched without it.
  const places = wiki.places.filter(p => p.type !== 'Star');
  const bare = places.filter(p => DESIGNATOR.test(p.name)).map(p => ({ name: p.name.replace(DESIGNATOR, ''), p }));
  const byName = name => {
    if (!name || isSystemName(name)) return null;
    const hit = matchName(name, places, { min: 0.8 });
    const short = DESIGNATOR.test(name) ? null : matchName(name, bare, { min: 0.8 });
    return short && (!hit || short.score > hit.score) ? short.item.p : hit ? hit.item : null;
  };
  const makePlace = (name, wikiPlace, unknownKey = null) => {
    const p = wikiPlace;
    // The contract's own wording, unless it is the same station without its designator: then the full name.
    const full = p && DESIGNATOR.test(p.name) && name && !DESIGNATOR.test(name) && matchName(name, [p.name.replace(DESIGNATOR, '')], { min: 0.6 });
    const label = full ? p.name : name && !isSystemName(name) ? name : p?.name || name || (unknownKey ? 'Unknown place' : '?');
    const placeKey = p ? p.id : name && !isSystemName(name) ? 'name:' + norm(label) : 'unknown:' + unknownKey;
    return { key: placeKey, name: label, system: p?.system || systemOf(name), body: p?.frame || null, pos: p ? { x: p.x, y: p.y, z: p.z } : null, known: !!p };
  };
  // Pickups of one contract phase share a place; only one of them may carry a marker.
  const markedPickup = (m, objective) => !objective.pos && objective.kind === 'pickup'
    ? markedLot(objective, Object.values(m.objectives)) || Object.values(m.objectives).find(x => x.kind === 'pickup' && x.phase === objective.phase && x.pos) || objective : objective;
  // own = the pickup has several siblings at other places (multi-pickup contract): never borrow another pickup's marker.
  const placeFor = (m, objective, text, { fixKey = null, own = false } = {}) => {
    const k = key(m, objective), forced = (fixKey && o.places[fixKey]) || o.places[k];
    if (forced) return makePlace(forced, byName(forced));
    const marked = resolved.get(key(m, own && text ? objective : markedPickup(m, objective)));
    // No marker of its own: the place of the marked lot before it, unless the text names another place.
    const first = !marked && objective.kind === 'dropoff' ? markedLot(objective, Object.values(m.objectives)) : null;
    const said = first && !isSystemName(text) ? byName(text) : null, lead = first && resolved.get(key(m, first));
    const r = marked || (lead && (!text || isSystemName(text) || said?.id === lead.id || norm(text) === norm(first.place)) ? lead : null);
    if (r) return makePlace(text && !isSystemName(text) ? text : r.name, r);
    return makePlace(text, byName(text), k);
  };

  const jobs = [], info = {};
  // Contract letters (A, B, …) tie the lots of one contract together on the MFD.
  let tags = 0;
  const nextTag = () => { const n = tags++; return n < 26 ? String.fromCharCode(65 + n) : String.fromCharCode(65 + Math.floor(n / 26) - 1) + String.fromCharCode(65 + n % 26); };
  const contractTags = {};
  for (const m of contracts) {
    const tag = contractTags[m.id] = nextTag();
    const scan = scans[m.id];
    const all = Object.values(m.objectives);
    const pickups = all.filter(x => x.kind === 'pickup').sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
    const drops = all.filter(x => x.kind === 'dropoff').sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
    // Scanned deliveries are matched to drop-offs, completed ones too (so theirs is not handed to another): by place
    // name first, then by position (the mobiGlas lists them in objective order); each is used once.
    const deliveries = scan?.deliveries || [], free = new Set(deliveries.keys()), scanOf = new Map();
    drops.forEach(d => {
      const name = d.place && !isSystemName(d.place) ? d.place : resolved.get(key(m, d))?.name;
      const hit = name && free.size ? matchName(name, [...free].map(i => ({ name: deliveries[i].to || '', i })), { min: 0.75 }) : null;
      if (hit) { scanOf.set(d, deliveries[hit.item.i]); free.delete(hit.item.i); }
    });
    drops.forEach((d, n) => {
      if (scanOf.has(d) || !free.size) return;
      const i = free.has(n) ? n : [...free][0];
      scanOf.set(d, deliveries[i]); free.delete(i);
    });
    const takeScan = d => scanOf.get(d) || null;
    // Scanned "Collect … from <place>" lines name the pickups of a multi-pickup contract: by marker name, then in order.
    const collects = [...(scan?.collects || [])];
    const takeCollect = p => {
      if (!collects.length) return null;
      const name = resolved.get(key(m, p))?.name;
      const hit = name ? matchName(name, collects.map((x, i) => ({ name: x.from || '', i })), { min: 0.75 }) : null;
      return collects.splice(hit ? hit.item.i : 0, 1)[0];
    };
    drops.forEach(d => {
      if (d.state === 'complete') return;
      // Pickups feeding this drop-off: every pickup of the phase when the phase has one drop-off (several pickups → one
      // drop-off); otherwise the pickup of the same group, or the phase's marked pickup that groups without their own share.
      const phasePickups = pickups.filter(x => x.phase === d.phase);
      // More pickups than drop-offs: pickups 0 and 3 of six both feed drop-off 0 of three, and so on.
      const phaseDrops = drops.filter(x => x.phase === d.phase).length;
      // With the contract type known, its lots say which pickup place has what.
      const typed = m.lots && phasePickups.filter(x => x.pos).length > 1 ? m.lots.flatMap((l, i) => {
        const p = l.drop === lotNo(d) && (phasePickups.find(x => lotNo(x) === i) || markedLot({ id: `pickup_${d.phase}_${i}`, kind: 'pickup', phase: d.phase, pos: null }, pickups));
        return p ? [{ p, scu: l.scu }] : [];
      }) : null;
      const multi = typed ? typed.length > 1 : phasePickups.length > phaseDrops && phasePickups.length % phaseDrops === 0;
      const feeders = typed?.length ? typed.map(x => x.p) : multi ? phasePickups.filter((_, i) => i % phaseDrops === drops.filter(x => x.phase === d.phase).indexOf(d))
        : [pickups.find(x => x.group === d.group) || markedLot({ ...d, kind: 'pickup', pos: null }, pickups) || pickups.find(x => x.phase === d.phase && x.pos) || null];
      const s = takeScan(d);
      const dropKey = key(m, d);
      const total = d.total ?? s?.total ?? null, delivered = d.total != null ? d.done || 0 : s?.done || 0;
      const cargo0 = d.cargo || s?.cargo || null, lotBox = m.lots?.find(l => l.drop === lotNo(d))?.maxBox;
      // The game does not say how much each pickup hands out: share the total evenly (fixable per lot in the window),
      // and count what was already delivered against pickups that are done.
      const n = feeders.length;
      const exactShares = multi && typed?.every(x => x.scu != null) && typed.reduce((t, x) => t + x.scu, 0) === total;
      const shares = feeders.map((_, i) => exactShares ? typed[i].scu : total == null ? null : Math.floor(total / n) + (i < total % n ? 1 : 0));
      let credit = delivered;
      feeders.forEach((p, i) => {
        const id = multi ? `${dropKey}@${p.id}` : dropKey, pickupId = p ? key(m, p) : null;
        const amount = o.amounts[id] || {};
        const c = multi ? takeCollect(p) : null; // before any skip, so each pickup keeps its own scanned name
        const pickedUp = !p || p.state === 'complete' || done.has(pickupId) || (!multi && delivered > 0);
        let scu = amount.scu ?? shares[i];
        if (!multi && amount.scu == null && total != null) scu = total - delivered;
        else if (multi && pickedUp && scu != null && credit > 0) { const c = Math.min(credit, scu); credit -= c; scu -= c; if (!scu && amount.scu == null) return; }
        const cargo = amount.cargo || cargo0;
        const to = placeFor(m, d, d.place || s?.to, { fixKey: id });
        const source = p ? placeFor(m, p, c?.from || s?.from, { own: multi }) : s?.from ? makePlace(s.from, byName(s.from)) : null;
        const from = pickedUp ? null : source;
        // Where it came from, also once it is on board; null when not known.
        const origin = source && source.name !== 'Unknown place' ? source.name : null;
        if (!done.has(id)) jobs.push({ id, scu, from, to });
        info[id] = { mission: m.id, tag, title: m.title || scan?.title || m.contract, cargo, scu, unit: d.unit || s?.unit || 'SCU', pickup: pickupId, from: from?.name || (multi ? c?.from || null : null), origin, to: to.name, maxBox: scan?.maxBox || lotBox || null, scanned: !!s, estimated: multi && !exactShares && amount.scu == null && scu != null, pickups: n, done: done.has(id), pickedUp };
      });
    });
  }
  const manualTags = {};
  for (const x of o.manual || []) {
    const id = 'manual_' + x.id;
    const tag = (manualTags[x.title || x.id] ||= nextTag());
    const from = x.from ? makePlace(x.from, byName(x.from), id + '_from') : null, to = makePlace(x.to, byName(x.to), id + '_to');
    if (done.has(id)) { info[id] = { mission: null, manual: x.id, tag, title: x.title || 'Manual', cargo: x.cargo || null, scu: x.scu ?? null, unit: 'SCU', pickup: null, from: from?.name || null, origin: from?.name || null, to: to.name, maxBox: x.maxBox || null, done: true }; continue; }
    jobs.push({ id, scu: x.scu ?? null, from, to });
    info[id] = { mission: null, manual: x.id, tag, title: x.title || 'Manual', cargo: x.cargo || null, scu: x.scu ?? null, unit: 'SCU', pickup: null, from: from?.name || null, origin: from?.name || null, to: to.name, maxBox: x.maxBox || null, done: false, pickedUp: !x.from };
  }

  const route = planRoute(jobs, { capacity, gates: jumpGates(wiki.places) });
  // Each lot's boxes in the previous plan (the first stop that has them), for the same ship.
  const aboard = {};
  if (ship && previous?.ship?.slug === ship.slug) for (const L of previous.loading || []) {
    const here = {};
    for (const b of L.boxes || []) if (!aboard[b.job]) (here[b.job] ||= []).push(b);
    Object.assign(aboard, here);
  }
  const loading = ship ? planLoading(route, info, ship, { boxes: wiki.boxes, aboard }) : null;
  return {
    updated: new Date().toISOString(),
    ship: ship ? { name: ship.name, slug: ship.slug, capacity: ship.capacity, grids: ship.grids, offGrid: ship.offGrid, overloadable: ship.overloadable } : null,
    capacity,
    contracts: contracts.map(m => ({ id: m.id, tag: contractTags[m.id], title: m.title || scans[m.id]?.title || m.contract, contract: m.contract, accepted: m.acceptedAt })),
    jobs: info,
    stops: route.stops.map(s => ({ ...s, place: { name: s.place.name, key: s.place.key, known: s.place.known } })),
    totalKm: route.totalKm, exact: route.exact,
    flags: route.flags.concat(jobs.filter(j => j.from && !j.from.known || !j.to.known).map(j => ({ job: j.id, kind: 'unknown-place' }))),
    loading,
  };
}
