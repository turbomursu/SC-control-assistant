// Loading suggestion: splits each job into standard cargo boxes and places them in the ship's cargo grids, stop by stop.
// The split is the freight elevator's: each delivery on its own (contracts and deliveries are never combined), biggest
// boxes first up to the contract's container limit: 8 SCU at max 4 is 2×4, 7 SCU is 4 + 2 + 1. The boxes are what the
// elevator hands out, so a box with no room (or no grid that takes its size) is left over, never split to fit.
// Grids and boxes are in 1.25 m cells: grid { w, h, l, maxBox, access }, box sizes { scu: [w, h, l] }.
// access lists the grid's open faces: 'front' (l = 0), 'rear' (high l), 'left' (x = 0), 'right' (high x) and 'top'.
// Doors at both ends are ['front', 'rear']; an external grid is open on every face. Filling starts with the cargo that
// leaves last: at the side opposite the door when a grid has only one (an open top is not a door), otherwise at the
// front of the ship. Boxes already on board are never moved.
// ship.offGrid { spots: [SCU] } allows overloading: box spots outside the grids (in the cabin, on the ramp) used once the
// grids are full. A spot takes one box of its size or smaller boxes adding up to it (a 32 SCU spot holds 2×16 or 4×8).
// Off-grid boxes have grid -1, spot = index in spots, and no position.
// Cargo already on board when the route starts (picked up earlier) is in the hold from the start: where the previous
// plan had it (aboard: { [job]: [box] }), else placed like new cargo.

import { BOX_FALLBACK } from './wiki.mjs';

// Fewest boxes for an amount, no box bigger than maxBox: 21 SCU, max 16 -> [16, 4, 1].
export const OFF_GRID_SIZES = [1, 2, 4, 8, 16, 24, 32];
// Saved off-grid spots { "32": 2, "4": 3 } -> [32, 32, 4, 4, 4]. The older form { scu, maxBox } reads as that many
// SCU in boxes up to maxBox.
export function offGridSpots(saved) {
  if (!saved || typeof saved !== 'object') return [];
  if ('scu' in saved) return splitBoxes(+saved.scu || 0, OFF_GRID_SIZES.includes(+saved.maxBox) ? +saved.maxBox : 4);
  return OFF_GRID_SIZES.flatMap(s => Array(Math.max(0, Math.min(99, Math.floor(+saved[s] || 0)))).fill(s)).sort((a, b) => b - a);
}

export function splitBoxes(scu, maxBox = 32, sizes = Object.keys(BOX_FALLBACK).map(Number)) {
  const usable = sizes.filter(s => s <= maxBox).sort((a, b) => b - a);
  const out = [];
  let left = Math.max(0, Math.round(scu));
  for (const s of usable) while (left >= s) { out.push(s); left -= s; }
  return out;
}

function makeGrid(g) {
  return { ...g, cells: new Int32Array(g.w * g.h * g.l).fill(-1) };
}
const at = (G, x, y, z) => G.cells[(y * G.l + z) * G.w + x];

function fitsAt(G, x, y, z, w, h, l) {
  if (x + w > G.w || y + h > G.h || z + l > G.l) return false;
  for (let yy = y; yy < y + h; yy++) for (let zz = z; zz < z + l; zz++) for (let xx = x; xx < x + w; xx++) if (at(G, xx, yy, zz) !== -1) return false;
  if (y === 0) return true;
  for (let zz = z; zz < z + l; zz++) for (let xx = x; xx < x + w; xx++) if (at(G, xx, y - 1, zz) === -1) return false; // fully supported
  return true;
}
function fill(G, b, value) {
  for (let yy = b.y; yy < b.y + b.h; yy++) for (let zz = b.z; zz < b.z + b.l; zz++) for (let xx = b.x; xx < b.x + b.w; xx++) G.cells[(yy * G.l + zz) * G.w + xx] = value;
}

export const FACES = ['front', 'rear', 'left', 'right', 'top'];
// How far a box reaches from the side where a grid's filling starts: the side opposite its only door, else the front.
function reach(G, x, z, w, l) {
  const doors = (G.access?.length ? G.access : ['rear']).filter(f => f !== 'top');
  const door = doors.length === 1 ? doors[0] : 'rear';
  return door === 'front' ? G.l - z : door === 'left' ? G.w - x : door === 'right' ? x + w : z + l;
}

const less = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };

// Boxes that share a face with the box at (x, y, z, w, h, l): their ids, each once.
function neighbours(G, x, y, z, w, h, l) {
  const ids = new Set();
  const look = (xx, yy, zz) => { if (xx >= 0 && yy >= 0 && zz >= 0 && xx < G.w && yy < G.h && zz < G.l) { const v = at(G, xx, yy, zz); if (v !== -1) ids.add(v); } };
  for (let yy = y; yy < y + h; yy++) for (let zz = z; zz < z + l; zz++) { look(x - 1, yy, zz); look(x + w, yy, zz); }
  for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) { look(xx, yy, z - 1); look(xx, yy, z + l); }
  for (let zz = z; zz < z + l; zz++) for (let xx = x; xx < x + w; xx++) { look(xx, y - 1, zz); look(xx, y + h, zz); }
  return ids;
}

// Boxes are placed in order of leaving (last to leave first), each in the free spot reaching least far from where the
// grid's filling starts (see reach), so the hold fills from there towards the door. Only grids that take the box size
// are used, those for the smallest boxes first (so small boxes do not take the room bigger ones need), then the first
// grid before the next (so a light load stays together). Among spots reaching equally far, one not touching the same cargo for another stop comes first (so
// lots that look alike but leave at different stops stay apart), then the next spot up in the same stack (a stack is
// built up before the next is started, so a stop's boxes stand together rather than spread over a layer).
// Rotation about the vertical axis is allowed.
// clashes(ids): how many of the neighbouring boxes hold the same cargo for another stop.
function place(grids, dims, scu, clashes = _ids => 0) {
  let best = null;
  grids.forEach((G, gi) => {
    if ((G.maxBox || 32) < scu) return;
    for (const [w, h, l] of [dims, [dims[2], dims[1], dims[0]]]) {
      for (let y = 0; y + h <= G.h; y++) for (let z = 0; z + l <= G.l; z++) for (let x = 0; x + w <= G.w; x++) {
        if (!fitsAt(G, x, y, z, w, h, l)) continue;
        const head = [G.maxBox || 32, gi, reach(G, x, z, w, l)];
        if (best && less(best.key.slice(0, 3), head)) continue; // worse whatever its neighbours
        const key = [...head, clashes(neighbours(G, x, y, z, w, h, l)), x, z, y];
        if (!best || less(key, best.key)) best = { key, grid: gi, x, y, z, w, h, l };
      }
    }
  });
  return best;
}

// route: output of planRoute; jobs: { [id]: { scu, cargo, maxBox (contract container limit, null if unknown) } }; ship: { grids }.
// Returns per stop index: { boxes: [{ id, job, scu, grid, x, y, z, w, h, l, dropStop }], loaded: [boxId],
// unloaded: [box], fits: bool }: boxes is the hold after the stop, unloaded what came off there.
export function planLoading(route, jobs, ship, { boxes = BOX_FALLBACK, aboard = {} } = {}) {
  if (!ship?.grids?.length) return null;
  const grids = ship.grids.map(makeGrid);
  const sizes = Object.keys(boxes).map(Number);
  const dropAt = {};
  route.stops.forEach((s, i) => s.unload.forEach(id => (dropAt[id] = i)));
  const onBoard = new Map(); // box id -> box
  const spots = (ship.offGrid?.spots || []).map(size => ({ size, used: 0 }));
  const offUsed = () => spots.reduce((t, s) => t + s.used, 0);
  // The fullest spot that still takes the box, so big spots stay free for big boxes.
  const offSpot = scu => spots.map((s, i) => ({ i, left: s.size - s.used - scu })).filter(c => c.left >= 0 && spots[c.i].size >= scu)
    .sort((a, b) => a.left - b.left || spots[a.i].size - spots[b.i].size)[0]?.i ?? -1;
  const unplace = b => { if (b.grid < 0) spots[b.spot].used -= b.scu; else fill(grids[b.grid], b, -1); };
  // A contract's container limit comes from the mobiGlas scan; without one, assume the biggest box the ship takes.
  const shipBox = Math.max(1, ...ship.grids.map(g => g.maxBox || 32), ...spots.map(s => s.size));
  let nextId = 0;
  // What each placed box holds, to keep the same cargo for different stops apart (ids of unplaced boxes are never
  // in a grid cell, so stale entries do no harm).
  const lotOf = new Map(), cargoOf = job => jobs[job]?.cargo || null;
  const clashesOf = w => ids => {
    const cargo = cargoOf(w.job);
    let n = 0;
    if (cargo) for (const id of ids) { const o = lotOf.get(id); if (o && o.cargo === cargo && o.drop !== w.drop) n++; }
    return n;
  };
  // Puts one box in the grids, else in an off-grid spot; null if there is no room. apart: keep the same cargo for
  // other stops from touching it where an equally good spot allows.
  const put = (w, apart = true) => {
    const spot = place(grids, boxes[w.scu] || BOX_FALLBACK[w.scu], w.scu, apart ? clashesOf(w) : undefined);
    const os = spot ? -1 : offSpot(w.scu);
    if (os >= 0) {
      spots[os].used += w.scu;
      return { id: nextId++, job: w.job, scu: w.scu, dropStop: w.drop, grid: -1, spot: os, x: 0, y: 0, z: 0, w: 0, h: 0, l: 0, offGrid: true };
    }
    if (!spot) return null;
    const box = { id: nextId++, job: w.job, scu: w.scu, dropStop: w.drop, grid: spot.grid, x: spot.x, y: spot.y, z: spot.z, w: spot.w, h: spot.h, l: spot.l };
    fill(grids[box.grid], box, box.id);
    lotOf.set(box.id, { cargo: cargoOf(w.job), drop: w.drop });
    return box;
  };

  // On board from the start: unloaded on the route but loaded nowhere. Latest drop-off first, so it goes deepest.
  const loadedOnRoute = new Set(route.stops.flatMap(s => s.load));
  const already = Object.keys(dropAt).filter(id => !loadedOnRoute.has(id)).sort((a, b) => dropAt[b] - dropAt[a]);
  for (const job of already) {
    const j = jobs[job] || {}, drop = dropAt[job];
    let want = splitBoxes(j.scu || 0, j.maxBox || shipBox, sizes);
    // The previous plan's boxes, if they are the same amount: kept where they were if still free (lowest first, so
    // they stand on something); one that no longer fits is placed anew.
    const old = (aboard[job] || []).filter(b => b.grid >= 0 && grids[b.grid]).sort((a, b) => a.y - b.y);
    if (old.length && old.reduce((t, b) => t + b.scu, 0) === want.reduce((t, s) => t + s, 0)) {
      want = [];
      for (const b of old) {
        if (!fitsAt(grids[b.grid], b.x, b.y, b.z, b.w, b.h, b.l)) { want.push(b.scu); continue; }
        const box = { id: nextId++, job, scu: b.scu, dropStop: drop, grid: b.grid, x: b.x, y: b.y, z: b.z, w: b.w, h: b.h, l: b.l };
        fill(grids[box.grid], box, box.id);
        lotOf.set(box.id, { cargo: cargoOf(job), drop });
        onBoard.set(box.id, box);
      }
    }
    for (const scu of want) { const box = put({ job, scu, drop }); if (box) onBoard.set(box.id, box); }
  }

  const result = [];
  route.stops.forEach((stop, i) => {
    const unloaded = [];
    for (const [id, b] of [...onBoard]) if (stop.unload.includes(b.job)) {
      unplace(b);
      onBoard.delete(id);
      unloaded.push({ ...b });
    }
    // Later drop-offs first, so they take the deep spots; big boxes before small ones; the same cargo for different
    // stops kept apart. If that leaves no room for everything, try again without keeping them apart, then biggest box
    // first (denser, but the unloading order is no longer kept); the try that loads the most is used.
    const wanted = stop.load.map(job => ({ job, drop: dropAt[job] ?? Infinity })).sort((a, b) => b.drop - a.drop).flatMap(({ job, drop }) => {
      const j = jobs[job] || {};
      return splitBoxes(j.scu || 0, j.maxBox || shipBox, sizes).map(scu => ({ job, drop, scu }));
    });
    let left = [];
    const attempt = (list, apart) => {
      const placed = [], queue = [...list];
      left = [];
      while (queue.length) {
        const w = queue.shift(), box = put(w, apart);
        if (box) placed.push(box);
        else left.push({ job: w.job, scu: w.scu, dropStop: w.drop });
      }
      return placed;
    };
    const scuOf = list => list.reduce((t, b) => t + b.scu, 0);
    const need = scuOf(wanted);
    const undo = list => { for (const b of list) unplace(b); };
    const tries = [[wanted, true], [wanted, false], [[...wanted].sort((a, b) => b.scu - a.scu || b.drop - a.drop), false]];
    let placed = attempt(...tries[0]), pick = 0;
    if (scuOf(placed) < need) {
      let most = scuOf(placed);
      undo(placed);
      for (let t = 1; t < tries.length && most < need; t++) {
        const got = attempt(...tries[t]), n = scuOf(got);
        undo(got);
        if (n > most) { most = n; pick = t; }
      }
      placed = attempt(...tries[pick]);
    }
    const reordered = pick === 2;
    for (const b of placed) onBoard.set(b.id, b);
    result.push({ boxes: [...onBoard.values()].map(b => ({ ...b })), loaded: placed.map(b => b.id), unloaded, fits: scuOf(placed) === need, reordered, missingScu: need - scuOf(placed), leftOver: left, offGridScu: offUsed() });
  });
  return result;
}
