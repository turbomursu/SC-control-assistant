import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { packLibrary, prepare, unpackLibrary } from '../tools/foxvox/foxvox.mjs';
import { values } from '../tools/ship/values.mjs';

test('the FoxVox folder: library, plugins and the files the user may change', ({}, info) => {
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
