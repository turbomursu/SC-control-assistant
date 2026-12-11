// Loading suggestion: splits each job into standard cargo boxes and places them in the ship's cargo grids, stop by stop.
// The split is the freight elevator's: each delivery on its own (contracts and deliveries are never combined), biggest
// boxes first up to the contract's container limit: 8 SCU at max 4 is 2×4, 7 SCU is 4 + 2 + 1. The boxes are what the
// elevator hands out, so a box with no room (or no grid that takes its size) is left over, never split to fit.
// Grids and boxes are in 1.25 m cells: grid { w, h, l, maxBox, access }, box sizes { scu: [w, h, l] }.
// access lists the grid's open faces: 'front' (l = 0), 'rear' (high l), 'left' (x = 0), 'right' (high x) and 'top'.
// Doors at both ends are ['front', 'rear']; an external grid is open on every face. Cargo that leaves later goes
// furthest from every open face, so it never blocks cargo that leaves earlier. Boxes already on board are never moved.
// ship.offGrid { spots: [SCU] } allows overloading: box spots outside the grids (in the cabin, on the ramp) used once the
// grids are full. A spot takes one box of its size or smaller boxes adding up to it (a 32 SCU spot holds 2×16 or 4×8).
// Off-grid boxes have grid -1, spot = index in spots, and no position.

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
// Cells between a box and the nearest open face (how many boxes could be in its way).
function depth(G, x, y, z, w, h, l) {
  const open = G.access?.length ? G.access : ['rear'];
  let d = Infinity;
  for (const f of open) {
    const v = f === 'front' ? z : f === 'rear' ? G.l - (z + l) : f === 'left' ? x : f === 'right' ? G.w - (x + w) : f === 'top' ? G.h - (y + h) : Infinity;
    d = Math.min(d, v);
  }
  return d;
}

const less = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };

// Boxes are placed in order of leaving (last to leave first), so cargo fills from deep inside towards the openings.
// A spot not touching an opening is preferred; among those the first grid is filled before the next (so a light load
// stays together), deepest spot first, then lowest. Spots at an opening come last.
// Only grids that take the box size are used; rotation about the vertical axis is allowed.
function place(grids, dims, scu) {
  let best = null;
  grids.forEach((G, gi) => {
    if ((G.maxBox || 32) < scu) return;
    for (const [w, h, l] of [dims, [dims[2], dims[1], dims[0]]]) {
      for (let y = 0; y + h <= G.h; y++) for (let z = 0; z + l <= G.l; z++) for (let x = 0; x + w <= G.w; x++) {
        if (!fitsAt(G, x, y, z, w, h, l)) continue;
        const d = depth(G, x, y, z, w, h, l);
        const key = [d > 0 ? 0 : 1, gi, -d, y, z, x];
        if (!best || less(key, best.key)) best = { key, grid: gi, x, y, z, w, h, l };
      }
    }
  });
  return best;
}

// route: output of planRoute; jobs: { [id]: { scu, cargo, maxBox (contract container limit, null if unknown) } }; ship: { grids }.
// Returns per stop index: { boxes: [{ id, job, scu, grid, x, y, z, w, h, l, dropStop }], loaded: [boxId], fits: bool }.
export function planLoading(route, jobs, ship, { boxes = BOX_FALLBACK } = {}) {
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
  const result = [];
  route.stops.forEach((stop, i) => {
    for (const [id, b] of [...onBoard]) if (stop.unload.includes(b.job)) {
      unplace(b);
      onBoard.delete(id);
    }
    // Later drop-offs first, so they take the deep spots; big boxes before small ones. If that leaves no room for
    // everything, try again biggest box first (denser, but the unloading order is no longer kept).
    const wanted = stop.load.map(job => ({ job, drop: dropAt[job] ?? Infinity })).sort((a, b) => b.drop - a.drop).flatMap(({ job, drop }) => {
      const j = jobs[job] || {};
      return splitBoxes(j.scu || 0, j.maxBox || shipBox, sizes).map(scu => ({ job, drop, scu }));
    });
    let left = [];
    const attempt = list => {
      const placed = [], queue = [...list];
      left = [];
      while (queue.length) {
        const w = queue.shift();
        const spot = place(grids, boxes[w.scu] || BOX_FALLBACK[w.scu], w.scu);
        const os = spot ? -1 : offSpot(w.scu);
        if (os >= 0) {
          spots[os].used += w.scu;
          placed.push({ id: nextId++, job: w.job, scu: w.scu, dropStop: w.drop, grid: -1, spot: os, x: 0, y: 0, z: 0, w: 0, h: 0, l: 0, offGrid: true });
          continue;
        }
        if (!spot) { left.push({ job: w.job, scu: w.scu, dropStop: w.drop }); continue; }
        const box = { id: nextId++, job: w.job, scu: w.scu, dropStop: w.drop, grid: spot.grid, x: spot.x, y: spot.y, z: spot.z, w: spot.w, h: spot.h, l: spot.l };
        fill(grids[box.grid], box, box.id);
        placed.push(box);
      }
      return placed;
    };
    const scuOf = list => list.reduce((t, b) => t + b.scu, 0);
    const need = scuOf(wanted);
    let placed = attempt(wanted), reordered = false;
    const undo = list => { for (const b of list) unplace(b); };
    if (scuOf(placed) < need) {
      undo(placed);
      const dense = attempt([...wanted].sort((a, b) => b.scu - a.scu || b.drop - a.drop));
      if (scuOf(dense) > scuOf(placed)) { placed = dense; reordered = true; }
      else { undo(dense); placed = attempt(wanted); }
    }
    for (const b of placed) onBoard.set(b.id, b);
    result.push({ boxes: [...onBoard.values()].map(b => ({ ...b })), loaded: placed.map(b => b.id), fits: scuOf(placed) === need, reordered, missingScu: need - scuOf(placed), leftOver: left, offGridScu: offUsed() });
  });
  return result;
}
