import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { packLibrary, prepare, unpackLibrary } from '../tools/foxvox/foxvox.mjs';
import { values } from '../tools/ship/values.mjs';
import { createCollision } from '../tools/ship/collision.mjs';

test('the FoxVox folder: library, plugins and the files the user may change', ({}, info) => {
  test.skip(process.platform !== 'win32', 'FoxVox runs on Windows');
  const out = info.outputPath('foxvox');
  const first = prepare(out, false);
  expect(first.waiting).toEqual([]);
  const library = unpackLibrary(fs.readFileSync(first.library, 'utf8'));
  expect(library).toMatchObject({ Name: 'Star Citizen', UseMSSpeech: false, StartVoiceEnabled: true, StartKeyEnabled: true });
  expect(library.Plugins.length).toBe(3);
  for (const p of library.Plugins) expect(fs.existsSync(path.join(out, p.FileName)), p.FileName).toBe(true);
  expect(unpackLibrary(packLibrary({ a: 'ä' }))).toEqual({ a: 'ä' });

  // The user's own changes stay; an old plugin is replaced.
  for (const f of ['ptt.txt', 'alert-levels.txt', 'Star Citizen.fvx']) fs.writeFileSync(path.join(out, f), 'mine');
  fs.writeFileSync(path.join(out, 'ScShipVoice6.dll'), 'old');
  expect(prepare(out, true).updated).toEqual(['ScShipVoice6.dll']);
  for (const f of ['ptt.txt', 'alert-levels.txt', 'Star Citizen.fvx']) expect(fs.readFileSync(path.join(out, f), 'utf8')).toBe('mine');
  expect(prepare(out, true).updated).toEqual([]);
});

test('every value the FoxVox plugins read is sent', () => {
  const sent = new Set(values(null, null).split('\n').map(l => l.split('=')[0]));
  const src = ['ShipVoice.cs', 'Damage.cs'].map(f => fs.readFileSync('tools/foxvox/src/ShipVoice/' + f, 'utf8')).join('\n');
  const read = new Set([...src.matchAll(/"(SC_\w+)"/g)].map(m => m[1]).filter(n => n !== 'SC_'));
  expect(read.size).toBeGreaterThan(8);
  expect([...read]).toEqual(expect.arrayContaining(['SC_Health', 'SC_Oxygen', 'SC_Boost']));
  const vitals = (health, current) => values({ actor: { vitals: { health: { current: health, max: 100 }, oxygen: { current, max: 1 } } } }, null);
  expect(vitals(57.2, 0.078)).toMatch(/SC_Health=57\nSC_Oxygen=8\n/);
  expect(values(null, null)).toContain('SC_Oxygen=-1\n');
  expect([...read].filter(n => !sent.has(n))).toEqual([]);
});

test('collision warning: seconds to the ground', () => {
  // fly(seconds, t => [height above sea, climb, speed, ground height, sensed?]) at 10 readings a second; returns [t, seconds to the ground]
  const fly = (secs, at, change = {}) => {
    const feed = createCollision(), out = [];
    for (let n = 0; n <= secs * 10; n++) {
      const t = n / 10, [altitude, climb, speed, ground = 0, sensed = true] = at(t);
      const state = { type: 'VEHICLE_TYPE_SPACESHIP', quantum_travel: null, ...change, flight: { state: { is_landed: false }, instruments: { altitude, radar_altitude: altitude == null ? 0 : sensed ? altitude - ground : altitude, vertical_speed_indicator: climb, speed } } };
      const s = feed({ vehicle: { state } }, 1000 + n * 100);
      if (s != null && s <= 10) out.push([t, s]);
    }
    return out;
  };
  const dive = t => [2000 - 100 * t, -100, 120];
  const warned = fly(15, dive);
  expect(warned[0][0]).toBeCloseTo(10, 1); expect(warned[0][1]).toBeCloseTo(10, 1); expect(warned).toHaveLength(51);
  // Slow, climbing, in space, landed in a ground vehicle or in quantum travel: nothing
  expect(fly(15, t => [300 - 20 * t, -20, 49])).toEqual([]);
  expect(fly(15, t => [100 + 30 * t, 30, 300])).toEqual([]);
  expect(fly(15, () => [null, -100, 300])).toEqual([]);
  expect(fly(15, dive, { type: 'VEHICLE_TYPE_GROUND' })).toEqual([]);
  expect(fly(15, dive, { quantum_travel: { state: 'QUANTUM_TRAVEL_STATE_TRAVELING' } })).toEqual([]);
  // Braking in time is quiet (stops after 250 m of 600), braking too late is not (needs 1000 m)
  const brake = (h, a) => t => [h - 100 * t + a * t * t / 2, -100 + a * t, 120];
  expect(fly(4, brake(600, 20))).toEqual([]);
  expect(fly(4, brake(600, 5)).length).toBeGreaterThan(20);
  // A hill rising under a level ship counts; a sudden cliff edge or building does not
  expect(fly(8, t => [1000, 0, 200, 50 * t])).toEqual([]);
  expect(fly(8, t => [500, 0, 200, 50 * t]).length).toBeGreaterThan(20);
  expect(fly(8, t => [1000, 0, 200, t < 4 ? 20 : 700])).toEqual([]);
  // The ground reading flickers to sea level: the last sensed ground (760 m) still counts, and the jump is no slope
  const flicker = fly(6, t => [1560 - 100 * t, -100, 120, 760, Math.round(t * 10) % 3 === 0]);
  expect(flicker[0][0]).toBeLessThan(0.8); expect(flicker[0][1]).toBeLessThan(8);
  expect(fly(6, t => [1160, 1, 120, 760, Math.round(t * 10) % 3 === 0])).toEqual([]);
  // What FoxVox gets
  expect(values({ vehicle: { state: {} } }, null, 7.2)).toContain('SC_Impact=8\n');
  expect(values({ vehicle: { state: {} } }, null)).toContain('SC_Impact=-1\n');
  expect(values(null, null, 5)).toContain('SC_Impact=-1\n');
});
