// Orders the pickups and drop-offs of the active hauling jobs into stops.
// A job is one cargo lot: picked up at one place, delivered to another. Stops of different contracts mix freely;
// the only order rule is a job's own pickup before its drop-off. At every stop the hold is unloaded before it is
// loaded, and the hold never holds more than the ship's capacity (unknown SCU counts as 0 and is flagged).

const JUMP = 1e13; // metres charged between systems (positions of different systems are not comparable)

const metres = (p, q) => (p && q ? Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) : 0);

// gates: { [system]: { [other system]: position of the jump gate to it } }, so a leg between systems counts the way to the
// gate and on from it. A place known only by its system ("Pyro System") still costs the jump.
export function legMetres(a, b, gates = {}) {
  if (!a || !b || a.key === b.key) return 0;
  if (a.system && b.system && a.system !== b.system) return JUMP + metres(a.pos, gates[a.system]?.[b.system]) + metres(gates[b.system]?.[a.system], b.pos);
  return metres(a.pos, b.pos);
}

// jobs: [{ id, scu (number|null), from: place|null (null = already on board), to: place }]
// place: { key, name, system, pos: {x,y,z}|null }
// Returns { stops: [{ place, unload: [jobId], load: [jobId], onBoard, legKm }], totalKm, flags, exact }.
export function planRoute(jobs, { capacity = null, maxNodes = 200000, gates = {} } = {}) {
  const leg = (a, b) => legMetres(a, b, gates);
  const flags = [];
  const cap = capacity > 0 ? capacity : Infinity;
  const size = j => (j.scu > 0 ? j.scu : 0);
  for (const j of jobs) {
    if (j.scu == null) flags.push({ job: j.id, kind: 'unknown-scu' });
    else if (j.scu > cap) flags.push({ job: j.id, kind: 'over-capacity', trips: Math.ceil(j.scu / cap) });
  }
  // Jobs bigger than the hold can't be planned whole; route them as if they fit and leave the flag.
  const fits = j => Math.min(size(j), cap);
  const places = new Map();
  for (const j of jobs) for (const p of [j.from, j.to]) if (p) places.set(p.key, p);
  const start = { onBoard: new Set(jobs.filter(j => !j.from).map(j => j.id)), delivered: new Set() };

  // Arrive at a place: unload what goes here, then load what starts here and fits (largest first).
  function visit(state, key) {
    const onBoard = new Set(state.onBoard), delivered = new Set(state.delivered), unload = [], load = [];
    for (const id of state.onBoard) if (byId[id].to.key === key) { onBoard.delete(id); delivered.add(id); unload.push(id); }
    let used = [...onBoard].reduce((s, id) => s + fits(byId[id]), 0);
    const here = jobs.filter(j => j.from && j.from.key === key && !state.onBoard.has(j.id) && !state.delivered.has(j.id))
      .sort((a, b) => fits(b) - fits(a));
    for (const j of here) if (used + fits(j) <= cap) { onBoard.add(j.id); load.push(j.id); used += fits(j); }
    return { onBoard, delivered, unload, load, used };
  }
  const byId = Object.fromEntries(jobs.map(j => [j.id, j]));
  const candidates = state => {
    const keys = new Set();
    for (const id of state.onBoard) keys.add(byId[id].to.key);
    const used = [...state.onBoard].reduce((s, id) => s + fits(byId[id]), 0);
    for (const j of jobs) if (j.from && !state.onBoard.has(j.id) && !state.delivered.has(j.id) && used + fits(j) <= cap) keys.add(j.from.key);
    // An empty hold that can't fit anything: allow the pickup anyway (oversize jobs are flagged above).
    if (!keys.size) for (const j of jobs) if (j.from && !state.onBoard.has(j.id) && !state.delivered.has(j.id)) keys.add(j.from.key);
    return [...keys];
  };
  const done = state => state.delivered.size === jobs.length;
  // Lower bound of what is left: the farthest place still to be visited must be reached from here.
  const remaining = (state, at) => {
    let far = 0;
    for (const j of jobs) {
      if (state.delivered.has(j.id)) continue;
      far = Math.max(far, leg(at, j.to));
      if (j.from && !state.onBoard.has(j.id)) far = Math.max(far, leg(at, j.from));
    }
    return far;
  };

  // Depth-first branch and bound over the next place to visit; greedy order first so a good bound comes early.
  /** @type {any} */
  let best = null, nodes = 0, exact = true;
  const path = [];
  function dfs(state, at, cost) {
    if (done(state)) { if (!best || cost < best.cost) best = { cost, path: path.slice() }; return; }
    if (best && cost + (at ? remaining(state, at) : 0) >= best.cost) return;
    if (++nodes > maxNodes) { exact = false; return; }
    const next = candidates(state).map(key => ({ key, d: leg(at, places.get(key)) })).sort((a, b) => a.d - b.d);
    for (const { key, d } of next) {
      const v = visit(state, key);
      if (!v.unload.length && !v.load.length) continue;
      path.push({ key, unload: v.unload, load: v.load, d });
      dfs(v, places.get(key), cost + d);
      path.pop();
      if (!exact && best) return;
    }
  }
  if (jobs.length) dfs(start, null, 0);
  if (!best && jobs.length) flags.push({ kind: 'no-route' });

  // Too many stops to try every order: improve the best order found by moving single stops elsewhere (or-opt).
  // An order is replayed from the start; it must still deliver everything with every stop doing something.
  const replay = keys => {
    let state = start, at = null, cost = 0;
    const steps = [];
    for (const key of keys) {
      const v = visit(state, key);
      if (!v.unload.length && !v.load.length) return null;
      const d = leg(at, places.get(key));
      steps.push({ key, unload: v.unload, load: v.load, d });
      cost += d; state = v; at = places.get(key);
    }
    return done(state) ? { cost, path: steps } : null;
  };
  if (best && !exact) {
    for (let round = 0, better = true; better && round < 50; round++) {
      better = false;
      const keys = best.path.map(s => s.key);
      for (let i = 0; i < keys.length && !better; i++) for (let k = 0; k < keys.length && !better; k++) {
        if (k === i) continue;
        const moved = keys.slice(); const [x] = moved.splice(i, 1); moved.splice(k, 0, x);
        const r = replay(moved);
        if (r && r.cost < best.cost - 1) { best = r; better = true; }
      }
    }
  }

  const stops = [];
  const path_ = (best?.path || []).map(s => s.key);
  let state = start;
  for (const step of best?.path || []) {
    const v = visit(state, step.key);
    const prev = stops.length ? places.get(path_[stops.length - 1]) : null, here = places.get(step.key);
    const unknownLeg = prev && prev.key !== here.key && (!prev.pos || !here.pos);
    stops.push({ place: here, unload: v.unload, load: v.load, onBoard: v.used, legKm: step.d >= JUMP ? null : step.d / 1000, legKnown: !unknownLeg });
    state = v;
  }
  const totalKm = stops.reduce((s, x) => s + (x.legKm || 0), 0);
  return { stops, totalKm, flags, exact };
}
