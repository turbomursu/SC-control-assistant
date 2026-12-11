// Orders the pickups and drop-offs of the active hauling jobs into stops.
// A job is one cargo lot: picked up at one place, delivered to another. Stops of different contracts mix freely;
// the only order rule is a job's own pickup before its drop-off. At every stop the hold is unloaded before it is
// loaded, and the hold never holds more than the ship's capacity (unknown SCU counts as 0 and is flagged).

const JUMP = 1e13; // metres charged between systems (positions of different systems are not comparable)

export function legMetres(a, b) {
  if (!a || !b || a.key === b.key) return 0;
  if (!a.pos || !b.pos) return 0;
  if (a.system !== b.system) return JUMP;
  return Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y, a.pos.z - b.pos.z);
}

// jobs: [{ id, scu (number|null), from: place|null (null = already on board), to: place }]
// place: { key, name, system, pos: {x,y,z}|null }
// Returns { stops: [{ place, unload: [jobId], load: [jobId], onBoard, legKm }], totalKm, flags, exact }.
export function planRoute(jobs, { capacity = null, maxNodes = 200000 } = {}) {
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

  // Depth-first branch and bound over the next place to visit; greedy order first so a good bound comes early.
  /** @type {any} */
  let best = null, nodes = 0, exact = true;
  const path = [];
  function dfs(state, at, cost) {
    if (best && cost >= best.cost) return;
    if (done(state)) { best = { cost, path: path.slice() }; return; }
    if (++nodes > maxNodes) { exact = false; return; }
    const next = candidates(state).map(key => ({ key, d: legMetres(at, places.get(key)) })).sort((a, b) => a.d - b.d);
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
