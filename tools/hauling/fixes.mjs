// Contract fixes and ship settings for the desktop hauling planner: the same edits the MFD charts window makes, on the
// same files (data/hauling/overrides.json and ship-settings.json), so both programs can run side by side.
import { randomUUID } from 'node:crypto';

export const FACES = ['front', 'rear', 'left', 'right', 'top'];
export const OFF_SIZES = [1, 2, 4, 8, 16, 24, 32];

export function normOverrides(o) {
  const x = { ...(o || {}) };
  for (const k of ['hidden', 'done', 'manual']) x[k] = Array.isArray(x[k]) ? [...x[k]] : [];
  for (const k of ['places', 'amounts', 'access', 'offGrid']) x[k] = x[k] && typeof x[k] === 'object' ? { ...x[k] } : {};
  return x;
}

const text = v => (v == null ? '' : String(v).trim());
// '' = no amount; otherwise a whole number of SCU.
export function parseScu(v) {
  const t = text(v);
  if (!t) return null;
  if (!/^\d+$/.test(t)) throw new Error('SCU must be a whole number.');
  return +t;
}

// One edit, by type. o = overrides, plan = the current plan (for the job being fixed). Returns the new overrides.
export function applyFix(o0, a, plan) {
  const o = normOverrides(o0);
  const job = a.id ? plan?.jobs?.[a.id] : null;
  switch (a.type) {
    case 'ship': o.ship = a.slug || null; return o;
    case 'edit': {
      if (!job) throw new Error('That lot is no longer in the plan.');
      const scu = parseScu(a.scu), cargo = text(a.cargo), from = text(a.from), to = text(a.to);
      if (job.manual) {
        o.manual = o.manual.map(m => (m.id === job.manual ? { ...m, title: text(a.title) || m.title || 'Manual', cargo, scu, from, to: to || m.to } : m));
        return o;
      }
      if (cargo !== text(job.cargo) || scu !== (job.scu ?? null)) {
        const amount = {};
        if (scu != null) amount.scu = scu;
        if (cargo) amount.cargo = cargo;
        if (Object.keys(amount).length) o.amounts[a.id] = amount; else delete o.amounts[a.id];
      }
      if (to !== text(job.to)) { if (to) o.places[a.id] = to; else delete o.places[a.id]; }
      if (!job.pickedUp && job.pickup && from !== text(job.from)) { if (from) o.places[job.pickup] = from; else delete o.places[job.pickup]; }
      return o;
    }
    case 'done': o.done = o.done.includes(a.id) ? o.done.filter(x => x !== a.id) : [...o.done, a.id]; return o;
    // Everything of one stop: its drop-offs and the pickups of what it loads (the MFD's DONE button).
    case 'stopDone': {
      const s = plan?.stops?.[a.stop];
      if (!s) throw new Error('No such stop.');
      const ids = [...s.unload, ...s.load.map(j => plan.jobs[j]?.pickup).filter(Boolean)];
      o.done = [...new Set([...o.done, ...ids])];
      return o;
    }
    case 'hide': if (job?.mission && !o.hidden.includes(job.mission)) o.hidden = [...o.hidden, job.mission]; return o;
    case 'showHidden': o.hidden = []; return o;
    case 'add': {
      const to = text(a.to);
      if (!to) throw new Error('A contract needs a drop-off.');
      o.manual = [...o.manual, { id: randomUUID().replace(/-/g, '').slice(0, 8), title: text(a.title) || 'Manual', cargo: text(a.cargo), scu: parseScu(a.scu), from: text(a.from), to }];
      return o;
    }
    case 'deleteManual': if (job?.manual) o.manual = o.manual.filter(m => m.id !== job.manual); return o;
    case 'clear': return { ...o, hidden: [], done: [], manual: [], places: {}, amounts: {} };
    default: throw new Error('Unknown change: ' + a.type);
  }
}

// Per-ship settings, with the older homes in overrides.json (access / offGrid, and offGrid as { scu, maxBox }) read too.
export function shipSettings(all, overrides, slug) {
  const s = { ...(all?.[slug] || {}) }, o = normOverrides(overrides);
  if (!s.access && o.access[slug]) s.access = [...o.access[slug]];
  if (!('offGrid' in s) && o.offGrid[slug]) {
    const old = o.offGrid[slug];
    if ('scu' in old) {
      let left = +old.scu || 0; const counts = {};
      for (const b of OFF_SIZES.filter(b => b <= (+old.maxBox || 0)).reverse()) { const n = Math.floor(left / b); if (n) { counts[b] = n; left -= n * b; } }
      s.offGrid = counts;
    } else s.offGrid = { ...old };
  }
  return { access: s.access || [], offGrid: s.offGrid || {} };
}

// Saves one ship's open sides (one "front,rear" list per grid) and off-grid box spots; drops the older copies.
export function saveShipSettings(all, overrides, slug, access, offGrid) {
  const clean = Object.fromEntries(OFF_SIZES.map(b => [b, Math.max(0, Math.min(99, Math.floor(+offGrid?.[b] || 0)))]).filter(([, n]) => n > 0));
  const faces = (access || []).map(list => String(list || '').split(',').map(f => f.trim()).filter(f => FACES.includes(f)).join(','));
  const o = normOverrides(overrides);
  delete o.access[slug]; delete o.offGrid[slug];
  return { ships: { ...(all || {}), [slug]: { access: faces, offGrid: clean } }, overrides: o };
}
